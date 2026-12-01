 import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import axios from "axios";
import { AppState } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { bleClient, isConnectableBleId } from "../ble/client";
import type { CancelToken, WakePhase } from "../ble/client";
import type { GreetPayload } from "../ble/constants";
import { DeviceApi, pickIp } from "../device/api";
import type { DeviceInfo } from "../device/types";
import { t } from "../i18n";
import {
  DeviceRecord,
  getCurrentSn,
  loadDevices,
  removeDevice,
  saveDevice,
  setCurrentSn,
} from "../store/devices";

export type DeviceConnection =
  | "unknown"
  | "probing"
  | "waking"
  | "online"
  | "reconnecting"
  | "offline"
  | "needs-pairing";

export type ConnectionIssue =
  | "bluetooth-off"
  | "bluetooth-unsupported"
  | "bluetooth-denied"
  | "frame-not-found"
  | "wifi-failed"
  | "no-ip"
  | "not-online"
  | "no-bt-mac"
  | null;

const PROBE_TIMEOUT = 5000;
/**
 * A BLE wake reboots the frame; Wi-Fi re-association takes 20–30s and a long
 * sleep may also hand it a new DHCP lease. Poll HTTP in parallel with the BLE
 * wake for one full recovery cycle (a touch longer than the BLE budget) instead
 * of giving up after a fixed wait.
 */
const RECOVERY_BUDGET = 95000;
/** A frame that cannot be woken is only worth a short wait: unless it is merely mid-blip,
 * nothing will bring it back, and the UI should say so instead of pretending to wake it. */
const BLELESS_RETRY_WINDOW = 15000;
const WAKE_POLL_INTERVAL = 1500;
/** A frame confirmed online this recently does not need another probe round trip. */
const ONLINE_GRACE = 20000;
/** Re-check a stale frame state when the app comes back to the foreground. */
const FOREGROUND_REFRESH_AFTER = 30000;
/** Default max_idle is 60s; 30s leaves margin for JS timer jitter. */
const FOREGROUND_WHISTLE_INTERVAL = 30000;
/** One failed deviceInfo may just be a busy serial server; two in a row is offline. */
const OFFLINE_FAIL_THRESHOLD = 2;
/** Frames hiccup for seconds after wake (busy HTTP, Wi-Fi blips). Keep the UI on
 * "reconnecting" through that window; only sustained failure shows "offline". */
const OFFLINE_UI_GRACE = 60000;
/** Online this recently → the frame is probably busy, not asleep: try HTTP before BLE. */
const RECENT_ONLINE_WINDOW = 120000;

function probe(ip: string): Promise<boolean> {
  if (!ip) return Promise.resolve(false);
  return axios
    .get(`http://${ip}/whistle`, { timeout: PROBE_TIMEOUT })
    .then(() => true)
    // Any HTTP answer proves the frame is up; a 502 only means its serial server is busy
    // serving an image. Waking over BLE reboots it (F001) and kills that transfer.
    .catch((e) => !!e?.response);
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function classifyWakeError(message: string): ConnectionIssue {
  const m = message.toLowerCase();
  if (m.includes("powered off") || m.includes("not powered")) return "bluetooth-off";
  if (m.includes("unauthorized") || m.includes("permission")) return "bluetooth-denied";
  if (m.includes("unsupported")) return "bluetooth-unsupported";
  return "frame-not-found";
}

interface DeviceContextValue {
  devices: DeviceRecord[];
  current: DeviceRecord | null;
  api: DeviceApi | null;
  ready: boolean;
  connection: DeviceConnection;
  connectionIssue: ConnectionIssue;
  lastSyncAt: number | null;
  /** BLE wake attempt currently in flight (1-based); 0 when not waking. */
  wakeAttempt: number;
  /** User-visible stage of the current wake, for the home status line. */
  wakePhase: WakePhase;
  setCurrent: (sn: string) => Promise<void>;
  upsert: (patch: Partial<DeviceRecord> & { sn: string }) => Promise<void>;
  remove: (sn: string) => Promise<void>;
  refreshConnection: (options?: { httpOnly?: boolean }) => Promise<void>;
  cancelWake: () => void;
  /** Passing `sn` lets a stale poll for another frame be ignored instead of acted on. */
  notifyDeviceOnline: (sn?: string) => void;
  notifyDeviceOffline: (sn?: string) => void;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

export function DeviceProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [currentSn, setCurrentSnState] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [connection, setConnection] = useState<DeviceConnection>("unknown");
  const [connectionIssue, setConnectionIssue] = useState<ConnectionIssue>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [wakeAttempt, setWakeAttempt] = useState(0);
  const [wakePhase, setWakePhase] = useState<WakePhase>("connecting");
  const [appActive, setAppActive] = useState(
    AppState.currentState !== "background" && AppState.currentState !== "inactive",
  );

  useEffect(() => {
    (async () => {
      const list = await loadDevices();
      const sn = await getCurrentSn();
      setDevices(list);
      setCurrentSnState(sn && list.some((d) => d.sn === sn) ? sn : list[0]?.sn ?? null);
      setReady(true);
    })();
  }, []);

  const current = useMemo(
    () => devices.find((d) => d.sn === currentSn) ?? null,
    [devices, currentSn],
  );

  const api = useMemo(
    () => (current ? new DeviceApi(current.ip, current.token) : null),
    [current?.ip, current?.sn, current?.token],
  );

  const currentRef = useRef<DeviceRecord | null>(null);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  const connRef = useRef<DeviceConnection>("unknown");
  const applyConnection = useCallback((next: DeviceConnection, why: string) => {
    if (connRef.current !== next) console.log(`[conn] ${connRef.current} → ${next} · ${why}`);
    connRef.current = next;
    setConnection(next);
  }, []);

  const setCurrent = useCallback(async (sn: string) => {
    // Written before the await so a recovery loop still running for the previous frame
    // cannot describe this one while the state settles.
    activeSnRef.current = sn;
    await setCurrentSn(sn);
    setCurrentSnState(sn);
  }, []);

  const upsert = useCallback(async (patch: Partial<DeviceRecord> & { sn: string }) => {
    await saveDevice(patch);
    setDevices((prev) => {
      const idx = prev.findIndex((d) => d.sn === patch.sn);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...patch };
        return next;
      }
      return [
        ...prev,
        {
          name: t("未命名设备"),
          ip: "",
          version: "",
          battery: 0,
          lastSeen: Date.now(),
          ...patch,
        },
      ];
    });
    setCurrentSnState((prev) => prev ?? patch.sn);
  }, []);

  const remove = useCallback(async (sn: string) => {
    await removeDevice(sn);
    setDevices((prev) => prev.filter((d) => d.sn !== sn));
    setCurrentSnState((prev) => (prev === sn ? null : prev));
  }, []);

  const markOnline = useCallback(
    async (record: DeviceRecord, ip: string, info: DeviceInfo) => {
      await upsert({
        sn: record.sn,
        name: info.name,
        ip,
        version: info.version,
        battery: info.battery,
        btMac: info.bt_mac || record.btMac,
        lastSsid: info.sta_ssid || record.lastSsid,
        lastSeen: Date.now(),
      });
      queryClient.setQueryData(["deviceInfo", record.sn], info);
      queryClient.invalidateQueries({ queryKey: ["albums", record.sn] });
      queryClient.invalidateQueries({ queryKey: ["gallery", record.sn] });
      queryClient.invalidateQueries({ queryKey: ["playlist", record.sn] });
      // A recovery loop that outlived its device may still reach its frame; refreshing that
      // record is useful, flipping this screen to online is not.
      if (record.sn !== activeSnRef.current) return;
      applyConnection("online", `deviceInfo @ ${ip}`);
      setConnectionIssue(null);
      setLastSyncAt(Date.now());
      lastSyncRef.current = Date.now();
      setWakeAttempt(0);
      offlineFailsRef.current = 0;
      reconnectingSinceRef.current = null;
    },
    [queryClient, upsert, applyConnection],
  );

  const connectViaIp = useCallback(
    async (record: DeviceRecord, ip: string): Promise<boolean> => {
      const info = await new DeviceApi(ip, record.token).deviceInfo().catch(() => null);
      if (!info) return false;
      // DHCP hands this LAN's frames each other's old addresses, so an answer here
      // may come from a different frame. Adopting it would rebind the record, and
      // every image URL built from it, to that other device.
      if (info.sn && info.sn !== record.sn) {
        console.warn(`[conn] ${ip} 上回答的是另一台相框 ${info.sn}，不采用`);
        return false;
      }
      await markOnline(record, pickIp(info.sta_ip, ip), info);
      return true;
    },
    [markOnline],
  );

  const refreshRef = useRef<{
    sn: string;
    task: Promise<void>;
    token: CancelToken;
  } | null>(null);
  const lastSyncRef = useRef<number | null>(null);
  /**
   * The device the connection state describes. Every verdict (online, offline, the
   * recently-online shortcuts) is only meaningful for this sn, so a switch invalidates it.
   */
  const activeSnRef = useRef<string | null>(null);
  const switchSnRef = useRef<string | null>(null);
  const refreshStartedRef = useRef<number>(0);
  const offlineFailsRef = useRef(0);
  const reconnectingSinceRef = useRef<number | null>(null);
  const appActiveRef = useRef(
    AppState.currentState !== "background" && AppState.currentState !== "inactive",
  );

  /**
   * Recover the frame's HTTP channel: probe the stored address, otherwise wake
   * over BLE and take the address from the greet — the frame may have been
   * re-leased a new IP while it slept.
   */
  const refreshConnection = useCallback((options?: { httpOnly?: boolean }): Promise<void> => {
    const httpOnly = options?.httpOnly ?? false;
    const record = currentRef.current;
    if (!record?.ip) return Promise.resolve();
    const running = refreshRef.current;
    if (running) {
      if (running.sn === record.sn) return running.task;
      // Left over from the previous frame: stop it from describing this screen, then recover
      // the device the user actually switched to.
      running.token.cancelled = true;
      refreshRef.current = null;
    }
    if (
      connRef.current === "online" &&
      Date.now() - (lastSyncRef.current ?? 0) < ONLINE_GRACE
    ) {
      return Promise.resolve();
    }

    refreshStartedRef.current = Date.now();
    const token: CancelToken = { cancelled: false };
    const task = (async () => {
      setConnectionIssue(null);
      applyConnection("probing", `探测 ${record.ip}`);
      setWakeAttempt(0);
      setWakePhase("connecting");
      if ((await probe(record.ip)) && (await connectViaIp(record, record.ip))) return;
      if (token.cancelled) return;

      // The serial HTTP server can miss a probe while busy (e.g. serving a
      // 648KB cover). If it was online recently, retry deviceInfo directly
      // before the BLE wake — F001 reboots the frame and must stay last resort.
      if (Date.now() - (lastSyncRef.current ?? 0) < RECENT_ONLINE_WINDOW) {
        for (let i = 0; i < 2 && !token.cancelled; i++) {
          if (await connectViaIp(record, record.ip)) return;
        }
      }
      if (token.cancelled) return;
      if (httpOnly) {
        const since = reconnectingSinceRef.current;
        if (since !== null && Date.now() - since < OFFLINE_UI_GRACE) {
          console.log("[conn] HTTP 恢复失败，缓冲期内保持重连中");
          applyConnection("reconnecting", "缓冲期未结束");
          return;
        }
        reconnectingSinceRef.current = null;
        applyConnection("offline", "HTTP 恢复失败（未重启相框）");
        return;
      }

      const adapter = await bleClient.status();
      if (token.cancelled) return;
      if (adapter === "off") {
        setConnectionIssue("bluetooth-off");
        applyConnection("offline", "蓝牙未开启");
        return;
      }
      if (adapter === "unsupported" || adapter === "unauthorized") {
        setConnectionIssue(
          adapter === "unsupported" ? "bluetooth-unsupported" : "bluetooth-denied",
        );
        applyConnection("offline", `蓝牙状态 ${adapter}`);
        return;
      }

      const wakeId = record.bleId || record.btMac;
      const canWake = !!wakeId && isConnectableBleId(wakeId);
      if (!canWake) {
        // An id this phone cannot connect to (a firmware MAC left by an Android-era record, or
        // none at all) would fail every attempt in ~70ms until the budget ran out.
        setConnectionIssue("no-bt-mac");
        console.warn(
          wakeId
            ? `[conn] 记录的蓝牙地址 ${wakeId} 本机不可用，跳过唤醒（需重新搜索配对）`
            : "[conn] 本地没有该设备的蓝牙地址，跳过唤醒（需重新搜索配对）",
        );
      } else {
        applyConnection("waking", `${record.ip} 不通，走蓝牙唤醒 ${wakeId}`);
      }

      // BLE wake and HTTP polling run in parallel: the wake reboots the frame,
      // and polling the stored IP recovers it as soon as Wi-Fi is back even if
      // the greet (the only carrier of a new DHCP address) is still on its way.
      let targetIp = record.ip;
      let lastGreet: GreetPayload | null = null;
      let wakeFailure: string | null = null;
      let wakeError: string | null = null;

      if (canWake) {
        void bleClient
          .wakeAndReadInfo(
            wakeId,
            (attempt) => setWakeAttempt(attempt),
            token,
            (phase) => setWakePhase(phase),
          )
          .then((outcome) => {
            if (outcome.greet) {
              lastGreet = outcome.greet;
              setWakePhase("waiting-network");
              const sip = outcome.greet.data.sip;
              if (sip && sip !== "0.0.0.0" && sip !== targetIp) {
                console.log(`[conn] 蓝牙 greet 报告新 IP ${targetIp} → ${sip}`);
                targetIp = sip;
                void upsert({
                  sn: record.sn,
                  ip: sip,
                  battery: outcome.greet.data.batt,
                  version: outcome.greet.data.ver,
                });
              }
            }
            if (outcome.failure) wakeFailure = outcome.failure.result;
          })
          .catch((e) => {
            wakeError = (e as Error).message;
            console.warn(`[conn] 蓝牙唤醒失败: ${wakeError}`);
          })
          .finally(() => setWakeAttempt(0));
      }

      const recoveryWindow = canWake ? RECOVERY_BUDGET : BLELESS_RETRY_WINDOW;
      const deadline = Date.now() + recoveryWindow;
      while (Date.now() < deadline && !token.cancelled) {
        if ((await probe(targetIp)) && (await connectViaIp(record, targetIp))) {
          // Online: stop the BLE loop before it can wake (reboot) the frame again.
          token.cancelled = true;
          return;
        }
        await delay(WAKE_POLL_INTERVAL);
      }
      if (token.cancelled) return;
      setWakeAttempt(0);

      // Only now, after a full recovery cycle, turn a persistent failure into a
      // verdict — a spontaneous wifi_timeout may still resolve into a greet.
      if (wakeFailure) {
        setConnectionIssue("wifi-failed");
        applyConnection("needs-pairing", `相框 Wi-Fi 连接失败: ${wakeFailure}`);
        return;
      }
      const finalGreet = lastGreet as GreetPayload | null;
      if (finalGreet && (!finalGreet.data.sip || finalGreet.data.sip === "0.0.0.0")) {
        setConnectionIssue("no-ip");
        applyConnection("needs-pairing", `greet 无 IP（sta=${finalGreet.data.sta}）`);
        return;
      }
      if (wakeError) {
        setConnectionIssue(classifyWakeError(wakeError));
        applyConnection("offline", `蓝牙唤醒失败: ${wakeError}`);
        return;
      }
      setConnectionIssue((prev) => prev ?? "not-online");
      applyConnection("offline", `${recoveryWindow / 1000}s 内 ${targetIp} 没有响应`);
    })().finally(() => {
      if (refreshRef.current?.task === task) refreshRef.current = null;
    });
    refreshRef.current = { sn: record.sn, task, token };
    return task;
  }, [connectViaIp, upsert, applyConnection]);

  const cancelWake = useCallback(() => {
    const running = refreshRef.current;
    if (running) running.token.cancelled = true;
    refreshRef.current = null;
    setWakeAttempt(0);
    setConnectionIssue(null);
    applyConnection("offline", "用户取消唤醒");
  }, [applyConnection]);

  const notifyDeviceOnline = useCallback((sn?: string) => {
    // A poll for the frame the user switched away from must not vouch for this one.
    if (sn && sn !== activeSnRef.current) return;
    applyConnection("online", "deviceInfo 轮询成功");
    setConnectionIssue(null);
    setLastSyncAt(Date.now());
    lastSyncRef.current = Date.now();
    offlineFailsRef.current = 0;
    reconnectingSinceRef.current = null;
  }, [applyConnection]);

  const notifyDeviceOffline = useCallback((sn?: string) => {
    if (sn && sn !== activeSnRef.current) return;
    // Probing/waking/unknown mean a recovery cycle owns the verdict; and right after a switch
    // the only failures in flight belong to the frame the user just left.
    if (
      connRef.current === "probing" ||
      connRef.current === "waking" ||
      connRef.current === "unknown"
    ) {
      return;
    }
    offlineFailsRef.current += 1;
    if (
      connRef.current !== "offline" &&
      connRef.current !== "reconnecting" &&
      offlineFailsRef.current < OFFLINE_FAIL_THRESHOLD
    ) {
      console.log(
        `[conn] deviceInfo 失败 ${offlineFailsRef.current}/${OFFLINE_FAIL_THRESHOLD}，暂不判离线`,
      );
      return;
    }
    const now = Date.now();
    if (connRef.current === "online") {
      reconnectingSinceRef.current = now;
      applyConnection("reconnecting", "连续失败，进入 60s 缓冲期");
      if (appActiveRef.current) {
        void refreshConnection({ httpOnly: true });
      }
      return;
    }
    if (connRef.current === "reconnecting") {
      const since = reconnectingSinceRef.current ?? now;
      if (now - since < OFFLINE_UI_GRACE) {
        console.log(
          `[conn] 缓冲期 ${Math.round((now - since) / 1000)}s/${OFFLINE_UI_GRACE / 1000}s，暂不判离线`,
        );
        return;
      }
    }
    const wasOffline = connRef.current === "offline";
    reconnectingSinceRef.current = null;
    applyConnection("offline", "deviceInfo 请求失败");
    // Foreground just lost the frame: try a light HTTP-only recovery once, no
    // BLE reboot. The 15s offline polling keeps retrying afterwards.
    if (!wasOffline && appActiveRef.current) {
      void refreshConnection({ httpOnly: true });
    }
  }, [applyConnection, refreshConnection]);

  /**
   * Switching frames used to inherit the previous device's verdict: the recovery task still
   * running answered for the frame the user left, `lastSyncRef` made the new one look "online
   * this recently" so it was never probed, and the failure counters were already warm. Discard
   * that state and recover the frame actually selected.
   */
  useEffect(() => {
    activeSnRef.current = current?.sn ?? null;
    const sn = current?.sn ?? null;
    if (switchSnRef.current === sn) return;
    switchSnRef.current = sn;
    if (!sn) return;
    const running = refreshRef.current;
    if (running) running.token.cancelled = true;
    refreshRef.current = null;
    lastSyncRef.current = null;
    offlineFailsRef.current = 0;
    reconnectingSinceRef.current = null;
    setLastSyncAt(null);
    setWakeAttempt(0);
    setConnectionIssue(null);
    const record = currentRef.current;
    if (!record?.ip) {
      applyConnection("needs-pairing", "本地没有该设备的 IP");
      return;
    }
    void refreshConnection();
  }, [current?.sn, refreshConnection, applyConnection]);

  useEffect(() => {
    if (!ready || connection !== "unknown") return;
    const record = currentRef.current;
    if (!record) return;
    if (!record.ip) {
      applyConnection("needs-pairing", "本地没有该设备的 IP");
      return;
    }
    void refreshConnection();
  }, [ready, connection, current?.sn, current?.ip, refreshConnection, applyConnection]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
      appActiveRef.current = next === "active";
      if (next !== "active") return;
      const state = connRef.current;
      // A wake frozen by the OS while backgrounded resumes past its budget and
      // would otherwise leave the UI stuck on "waking"; clear it and restart.
      const stuck =
        (state === "waking" || state === "probing") &&
        Date.now() - refreshStartedRef.current > RECOVERY_BUDGET + 10000;
      if (stuck) {
        if (refreshRef.current) refreshRef.current.token.cancelled = true;
        refreshRef.current = null;
        void refreshConnection();
        return;
      }
      if (state !== "online" && state !== "offline" && state !== "reconnecting") return;
      if (Date.now() - (lastSyncRef.current ?? 0) < FOREGROUND_REFRESH_AFTER) return;
      void refreshConnection();
    });
    return () => sub.remove();
  }, [refreshConnection]);

  useEffect(() => {
    if (!appActive || (connection !== "online" && connection !== "reconnecting") || !api) return;
    const timer = setInterval(() => {
      void api.whistle().catch((e) => {
        console.warn(`[conn] 前台 /whistle 失败: ${(e as Error).message}`);
      });
    }, FOREGROUND_WHISTLE_INTERVAL);
    return () => clearInterval(timer);
  }, [appActive, connection, api]);

  const value = useMemo(
    () => ({
      devices,
      current,
      api,
      ready,
      connection,
      connectionIssue,
      lastSyncAt,
      wakeAttempt,
      wakePhase,
      setCurrent,
      upsert,
      remove,
      refreshConnection,
      cancelWake,
      notifyDeviceOnline,
      notifyDeviceOffline,
    }),
    [
      devices,
      current,
      api,
      ready,
      connection,
      connectionIssue,
      lastSyncAt,
      wakeAttempt,
      wakePhase,
      setCurrent,
      upsert,
      remove,
      refreshConnection,
      cancelWake,
      notifyDeviceOnline,
      notifyDeviceOffline,
    ],
  );

  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

export function useDevices(): DeviceContextValue {
  const ctx = useContext(DeviceContext);
  if (!ctx) throw new Error("useDevices must be used within DeviceProvider");
  return ctx;
}
