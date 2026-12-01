import { Platform } from "react-native";
import {
  BleManager,
  Device,
  ScanCallbackType,
  ScanMode,
  State,
} from "react-native-ble-plx";
import {
  ANDROID_MTU,
  CHAR_NOTIFY,
  CHAR_WAKE,
  CHAR_WRITE,
  MANUFACTURER_ID,
  SERVICE_HW,
  SERVICE_MAIN,
} from "./constants";
import type { BleCommand, BleNotification, GreetPayload } from "./constants";
import {
  FrameBuffer,
  bytesToBase64,
  chunkByMtu,
  encodeFrame,
  fromBase64,
  isCmdReply,
  isGreet,
  redactSecrets,
} from "./protocol";
import { t } from "../i18n";

/** Per-attempt window to hear a greet; the wake loop re-arms it across a reboot. */
const GREET_TIMEOUT = 15000;
/** First connect to a sleeping frame measured 6–18s on real hardware. */
const CONNECT_TIMEOUT = 20000;
/** Post-wake reconnects cycle faster while the frame reboots and re-advertises. */
const RECONNECT_TIMEOUT = 12000;
const DISCOVER_TIMEOUT = 6000;
/** A BLE wake reboots the frame; ride through one full boot + Wi-Fi re-join. */
const WAKE_BUDGET = 90000;
const RETRY_GAP = 800;

export interface ScannedFrame {
  id: string;
  name: string;
  rssi: number;
}

export interface WakeFailure {
  msg: string;
  result: string;
}

export interface WakeOutcome {
  greet: GreetPayload | null;
  failure: WakeFailure | null;
}

/** Lets the caller stop a wake loop once the frame is reachable over HTTP. */
export interface CancelToken {
  cancelled: boolean;
}

/** User-visible stage of a wake, reported to the provider for the status line. */
export type WakePhase = "connecting" | "rebooting" | "waiting-network";

const WIFI_FAILURE_RESULTS = new Set(["wifi_timeout", "wifi_auth_failed"]);

/**
 * Android/iOS expose manufacturer data with different offsets for the
 * 2-byte little-endian company id, so probe both plausible positions.
 */
function matchesManufacturer(base64?: string | null): boolean {
  if (!base64) return false;
  try {
    const binary = atob(base64);
    for (const offset of [0, 2]) {
      if (binary.length < offset + 2) continue;
      const id = binary.charCodeAt(offset) | (binary.charCodeAt(offset + 1) << 8);
      if (id === MANUFACTURER_ID) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type BleAdapterStatus =
  | "unknown"
  | "on"
  | "off"
  | "unsupported"
  | "unauthorized";

function toAdapterStatus(state: State): BleAdapterStatus {
  switch (state) {
    case State.PoweredOn:
      return "on";
    case State.PoweredOff:
      return "off";
    case State.Unsupported:
      return "unsupported";
    case State.Unauthorized:
      return "unauthorized";
    default:
      return "unknown";
  }
}

/**
 * Stored records carry the firmware's colon-less MAC; ble-plx needs colons.
 * iOS hands out CoreBluetooth UUIDs instead, and chunking those corrupts the id.
 */
const UUID_PATTERN = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

/**
 * iOS only accepts the CoreBluetooth UUID it handed this phone for the peripheral; the
 * firmware MAC that Android uses (and that HTTP `deviceInfo` reports) can never connect
 * there. Legacy records carry only that MAC, so a wake built on it throws immediately.
 */
export function isConnectableBleId(id: string): boolean {
  if (Platform.OS !== "ios") return true;
  return UUID_PATTERN.test(id.toUpperCase());
}

function normalizeId(id: string): string {
  const upper = id.toUpperCase();
  if (UUID_PATTERN.test(upper)) return upper;
  return upper.includes(":") ? upper : (upper.match(/.{2}/g) ?? []).join(":");
}

/** GATT discovery can stall on a stale service cache; never let the UI wait on it. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(t("蓝牙操作超时（{n} 秒）", { n: ms / 1000 }))),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class FrameConnection {
  readonly device: Device;
  private manager: BleManager;
  private buffer = new FrameBuffer();
  private notifySub: { remove: () => void } | null = null;
  mtu = ANDROID_MTU;

  constructor(manager: BleManager, device: Device) {
    this.manager = manager;
    this.device = device;
  }

  get id() {
    return this.device.id;
  }

  get name() {
    return this.device.name ?? "";
  }

  async prepare() {
    const t0 = Date.now();
    await this.device.discoverAllServicesAndCharacteristics();
    if (Platform.OS === "android") {
      try {
        await this.device.requestMTU(ANDROID_MTU);
        this.mtu = ANDROID_MTU;
      } catch (e) {
        this.mtu = 23;
        console.warn(`[ble] MTU 协商失败，退回 23 字节: ${(e as Error).message}`);
      }
    } else {
      this.mtu = 500;
    }
    console.log(`[ble] 服务发现完成 ${Date.now() - t0}ms · mtu=${this.mtu}`);
  }

  monitor(onNotify: (n: BleNotification) => void) {
    this.notifySub = this.device.monitorCharacteristicForService(
      SERVICE_MAIN,
      CHAR_NOTIFY,
      (error, characteristic) => {
        if (error) {
          console.warn(`[ble] FFF1 通知中断: ${error.message}（code ${error.errorCode}）`);
          return;
        }
        if (!characteristic?.value) return;
        const frames = this.buffer.push(fromBase64(characteristic.value));
        if (!frames.length) {
          console.log(`[ble] 收到 ${characteristic.value.length} 字节，但未凑成完整帧`);
        }
        for (const frame of frames) onNotify(frame);
      },
    );
  }

  async wake() {
    const t0 = Date.now();
    await this.device.writeCharacteristicWithResponseForService(SERVICE_HW, CHAR_WAKE, "AQ==");
    await new Promise((r) => setTimeout(r, 1));
    await this.device.writeCharacteristicWithResponseForService(SERVICE_HW, CHAR_WAKE, "AA==");
    console.log(`[ble] 唤醒写特征（F001 1→0）完成 ${Date.now() - t0}ms`);
  }

  async send(command: BleCommand) {
    const frame = encodeFrame(command);
    const chunks = chunkByMtu(frame, this.mtu);
    const t0 = Date.now();
    console.log(
      `[ble] → ${redactSecrets(command.cmd)} 帧 ${frame.length} 字节 / ${chunks.length} 片（mtu ${this.mtu}）`,
    );
    for (const chunk of chunks) {
      await this.device.writeCharacteristicWithResponseForService(
        SERVICE_MAIN,
        CHAR_WRITE,
        bytesToBase64(chunk),
      );
    }
    console.log(`[ble] → 写入完成 ${Date.now() - t0}ms`);
  }

  disconnect() {
    console.log(`[ble] 断开 ${this.device.id}`);
    this.notifySub?.remove();
    this.notifySub = null;
    this.manager.cancelDeviceConnection(this.device.id).catch(() => undefined);
  }
}

class FrameBleClient {
  private manager = new BleManager();
  private scanning = false;
  private wakeTask: { id: string; task: Promise<WakeOutcome> } | null = null;

  async status(): Promise<BleAdapterStatus> {
    try {
      return toAdapterStatus(await this.manager.state());
    } catch {
      return "unknown";
    }
  }

  onStatusChange(listener: (status: BleAdapterStatus) => void): () => void {
    const sub = this.manager.onStateChange((state) => listener(toAdapterStatus(state)), true);
    return () => sub?.remove();
  }

  /** Raises the system "allow Bluetooth?" dialog on Android; resolves false when declined. */
  async enable(): Promise<boolean> {
    try {
      await this.manager.enable();
      return true;
    } catch {
      return false;
    }
  }

  async scan(
    onFound: (frame: ScannedFrame) => void,
    onAdvert?: () => void,
  ): Promise<void> {
    this.scanning = true;
    const seen = new Set<string>();
    let samples = 0;
    console.log("[ble] 开始扫描（scanMode=LowLatency · callbackType=AllMatches）");
    return new Promise<void>((resolve, reject) => {
      this.manager
        .startDeviceScan(
          null,
          {
            allowDuplicates: false,
            // Without this the native side scans in LowPower mode, which can take
            // 10-30s to report a frame that is advertising every second.
            scanMode: ScanMode.LowLatency,
            callbackType: ScanCallbackType.AllMatches,
          },
          (error, device) => {
            if (error) {
              this.scanning = false;
              console.warn(`[ble] 扫描出错: ${error.message}（code ${error.errorCode}）`);
              reject(error);
              return;
            }
            if (!device || !this.scanning) return;
            onAdvert?.();
            if (!matchesManufacturer(device.manufacturerData)) {
              const named = /设备|frame|warp/i.test(device.name ?? "");
              if (named || samples++ < 5) {
                console.log(
                  `[ble] 非相框广播 ${device.id} name="${device.name ?? ""}" rssi=${device.rssi} mfg=${(device.manufacturerData ?? "").slice(0, 24)}`,
                );
              }
              return;
            }
            if (seen.has(device.id)) return;
            seen.add(device.id);
            console.log(`[ble] 命中相框 ${device.id} name="${device.name ?? ""}" rssi=${device.rssi}`);
            onFound({ id: device.id, name: device.name ?? t("未知设备"), rssi: device.rssi ?? 0 });
          },
        )
        .catch(reject);
    });
  }

  stopScan() {
    this.scanning = false;
    this.manager.stopDeviceScan().catch(() => undefined);
  }

  /**
   * Targeted scan for the wake loop: confirm the frame is advertising again after
   * a reboot (and prime the Android BLE controller) before reconnecting. Resolves
   * true on the first sighting of the target MAC, false on timeout/error.
   */
  private scanForFrame(id: string, timeoutMs: number): Promise<boolean> {
    const target = normalizeId(id);
    this.stopScan();
    return new Promise((resolve) => {
      let done = false;
      const finish = (found: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.manager.stopDeviceScan().catch(() => undefined);
        resolve(found);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      this.manager
        .startDeviceScan(
          null,
          {
            allowDuplicates: true,
            scanMode: ScanMode.LowLatency,
            callbackType: ScanCallbackType.AllMatches,
          },
          (error, device) => {
            if (error) {
              finish(false);
              return;
            }
            if (device && normalizeId(device.id) === target) finish(true);
          },
        )
        .catch(() => finish(false));
    });
  }

  async connect(id: string): Promise<FrameConnection> {
    this.stopScan();
    return this.open(id);
  }

  /**
   * Cancel any half-open link first: Android happily reuses a broken GATT handle,
   * which makes the next attempt hang until it times out.
   */
  private async open(
    id: string,
    refreshGatt = false,
    timeout = CONNECT_TIMEOUT,
  ): Promise<FrameConnection> {
    const deviceId = normalizeId(id);
    const t0 = Date.now();
    console.log(`[ble] 连接 ${deviceId}（超时 ${timeout / 1000}s · refreshGatt=${refreshGatt}）`);
    await this.manager.cancelDeviceConnection(deviceId).catch(() => undefined);
    const device = await this.manager.connectToDevice(deviceId, {
      autoConnect: false,
      timeout,
      ...(refreshGatt ? { refreshGatt: "OnConnected" as const } : {}),
    });
    console.log(`[ble] GATT 已连接 ${Date.now() - t0}ms · 开始发现服务`);
    const conn = new FrameConnection(this.manager, device);
    try {
      await withTimeout(conn.prepare(), DISCOVER_TIMEOUT);
      console.log(`[ble] 数据通道就绪，共 ${Date.now() - t0}ms`);
      return conn;
    } catch (e) {
      console.warn(`[ble] 打开失败（${Date.now() - t0}ms）: ${(e as Error).message}`);
      conn.disconnect();
      // A stale service cache stalls discovery; one cache-bypassing retry settles it.
      if (!refreshGatt) {
        console.log("[ble] 疑似 GATT 服务缓存过期，清缓存重连一次");
        return this.open(id, true, timeout);
      }
      throw e;
    }
  }

  /**
   * Wake a sleeping frame and return the greet it reports. The greet carries the
   * frame's current IP, so this is also how a DHCP change is recovered.
   * Concurrent callers share one attempt per peripheral, never across two frames.
   */
  wakeAndReadInfo(
    mac: string,
    onAttempt?: (attempt: number) => void,
    token?: CancelToken,
    onPhase?: (phase: WakePhase) => void,
  ): Promise<WakeOutcome> {
    const id = normalizeId(mac);
    // Sharing one attempt across peripherals would make the frame just selected wait behind
    // the wake loop of the frame the user left.
    if (!this.wakeTask || this.wakeTask.id !== id) {
      const task = this.doWakeAndRead(id, onAttempt, token, onPhase).finally(() => {
        if (this.wakeTask?.task === task) this.wakeTask = null;
      });
      this.wakeTask = { id, task };
    }
    return this.wakeTask.task;
  }

  private async doWakeAndRead(
    mac: string,
    onAttempt?: (attempt: number) => void,
    token?: CancelToken,
    onPhase?: (phase: WakePhase) => void,
  ): Promise<WakeOutcome> {
    const id = normalizeId(mac);
    const deadline = Date.now() + WAKE_BUDGET;
    let lastError: unknown;
    let lastFailure: WakeFailure | null = null;
    // The wake write reboots the frame, so it is sent exactly once; every later
    // attempt only reconnects and listens for the greet the frame emits on boot.
    let wakeSent = false;
    let attempt = 0;
    let connectFailures = 0;

    while (Date.now() < deadline - 3000) {
      if (token?.cancelled) throw new Error("唤醒已取消");
      onPhase?.(wakeSent ? "rebooting" : "connecting");
      // A rebooting frame stops advertising for tens of seconds. Scan briefly
      // to confirm it is back (and prime the Android controller) instead of
      // burning connect timeouts blindly. The first attempt also gets a short
      // LowLatency prime: a cold direct connect to a deep-sleeping frame can
      // waste 2×20s before the controller ever sees its advertisement.
      const preScan = attempt === 0 && !wakeSent;
      if (preScan || connectFailures >= 2) {
        const scanWindow = Math.min(preScan ? 3000 : 6000, deadline - Date.now() - 3000);
        if (scanWindow > 1000) {
          const seen = await this.scanForFrame(id, scanWindow);
          console.log(
            `[ble] ${preScan ? "首连前短扫描" : `直连失败 ${connectFailures} 次，扫描确认广播`}：${
              seen ? "命中相框" : "未见相框广播（可能仍在重启）"
            }`,
          );
        }
      }
      attempt++;
      onAttempt?.(attempt);
      const remaining = deadline - Date.now();
      const connectTimeout = Math.min(wakeSent ? RECONNECT_TIMEOUT : CONNECT_TIMEOUT, remaining);
      console.log(
        `[ble] 唤醒尝试 ${attempt} → ${id}（剩余 ${Math.round(remaining / 1000)}s · ${
          wakeSent ? "已唤醒，等相框重启回连" : "首次唤醒"
        }）`,
      );
      let conn: FrameConnection | null = null;
      let opened = false;
      try {
        conn = await this.open(id, attempt > 1, connectTimeout);
        opened = true;
        connectFailures = 0;
        const channel = conn;
        const window = Math.max(3000, Math.min(GREET_TIMEOUT, deadline - Date.now()));
        const outcome = await readWakeSignal(
          channel,
          wakeSent
            ? null
            : async () => {
                if (token?.cancelled) throw new Error("唤醒已取消");
                await channel.wake();
                wakeSent = true;
                await channel.send({ cmd: "getInfo" });
              },
          window,
          token,
        );
        if (outcome.greet) return outcome;
        if (outcome.failure) lastFailure = outcome.failure;
        // No greet yet: the frame is mid-reboot. Reconnect and keep listening.
      } catch (e) {
        lastError = e;
        if (!opened) connectFailures++;
        console.warn(`[ble] 唤醒尝试 ${attempt} 失败: ${(e as Error).message}`);
      } finally {
        conn?.disconnect();
      }
      if (token?.cancelled) throw new Error("唤醒已取消");
      const gap = Math.min(RETRY_GAP, deadline - Date.now() - 3000);
      if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    }

    if (lastFailure) return { greet: null, failure: lastFailure };
    console.warn("[ble] 唤醒失败：预算内未收到 greet");
    throw lastError ?? new Error(t("蓝牙操作超时（{n} 秒）", { n: WAKE_BUDGET / 1000 }));
  }

  destroy() {
    this.stopScan();
    this.manager.destroy().catch(() => undefined);
  }
}

/**
 * Subscribes before triggering so the first greet is not missed. A BLE wake
 * reboots the frame: `System booted` re-arms the wait and a dropped link ends the
 * attempt early so the loop reconnects. A `wifi_timeout` here is the frame's own
 * boot auto-join result (we never send connWiFi on this path), so it is recorded
 * but does not abort the wait — the frame may still join and greet.
 */
function readWakeSignal(
  conn: FrameConnection,
  trigger: (() => Promise<void>) | null,
  timeoutMs: number,
  token?: CancelToken,
): Promise<WakeOutcome> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failure: WakeFailure | null = null;
    let discSub: { remove: () => void } | null = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      discSub?.remove();
    };
    const finish = (outcome: WakeOutcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const arm = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        console.warn(`[ble] ${ms / 1000}s 内未收到 greet，重连再等`);
        finish({ greet: null, failure });
      }, ms);
    };
    arm(timeoutMs);
    discSub = conn.device.onDisconnected(() => {
      // The frame rebooted and dropped the link; reconnect instead of idling.
      finish({ greet: null, failure });
    });
    conn.monitor((n) => {
      if (token?.cancelled) {
        finish({ greet: null, failure });
        return;
      }
      if (isGreet(n)) {
        console.log(`[ble] ← greet ${JSON.stringify(n.data)}`);
        finish({ greet: n, failure: null });
        return;
      }
      if (isCmdReply(n) && WIFI_FAILURE_RESULTS.has(n.result)) {
        console.warn(`[ble] ← ${n.msg} result=${n.result}（相框自连结果，继续等 greet）`);
        failure = { msg: n.msg, result: n.result };
        return;
      }
      if ((n as { msg?: string }).msg === "System booted") {
        console.log("[ble] ← System booted，相框重启中，重新计时等 greet");
        arm(timeoutMs);
        return;
      }
      console.log(`[ble] ← ${JSON.stringify(n)}`);
    });
    if (trigger) trigger().catch(fail);
  });
}

export const bleClient = new FrameBleClient();
