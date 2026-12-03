import React, { useEffect, useRef, useState } from "react";
import {
  FlatList,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Button, Text, ActivityIndicator } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import NetInfo from "@react-native-community/netinfo";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { WifiConfigDialog, WifiNetwork } from "../src/components/WifiConfigDialog";
import { bleClient, FrameConnection, isConnectableBleId, ScannedFrame } from "../src/ble/client";
import type { BleAdapterStatus } from "../src/ble/client";
import { GreetPayload, ScanWifiChunk } from "../src/ble/constants";
import type { CmdReply } from "../src/ble/constants";
import { isCmdReply, isGreet, isScanWifi, ScanWifiAssembler } from "../src/ble/protocol";
import { DeviceApi } from "../src/device/api";
import { reportPairing } from "../src/ai/supportApi";
import { useDevices } from "../src/providers/DeviceProvider";
import { loadSsidHistory, loadWifiCache, rememberSsid, saveWifiCache } from "../src/store/wifiCache";
import { t, useT } from "../src/i18n";
import { palette } from "../src/theme";
import { locationEnabled, scanSystemNetworks } from "../modules/wifi-scan/src";

type Phase = "scan" | "connecting" | "wifi" | "finishing" | "error";

async function ensureBlePermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const api = Platform.Version as number;
  const perms =
    api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const results = await PermissionsAndroid.requestMultiple(perms);
  return Object.values(results).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

/**
 * Secondary source for the dropdown: the phone's own Wi-Fi (docx 兼容提示 sanctions 系统
 * Wi-Fi 列表). Android hides the SSID unless location permission is granted and the
 * location toggle is on, so this may legitimately return null.
 */
async function readPhoneWifi(): Promise<WifiNetwork | null> {
  if (Platform.OS !== "android") return null;
  const granted = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
  );
  if (granted !== PermissionsAndroid.RESULTS.GRANTED) return null;
  const state = await NetInfo.fetch();
  const details = state.details as { ssid?: string | null; strength?: number | null } | null;
  const ssid = details?.ssid;
  if (!ssid || ssid === "<unknown ssid>") return null;
  return { s: ssid, r: details?.strength ?? null, phone: true };
}

/** Known networks first, then the phone's, then plain scan results by signal. */
const rankOf = (n: WifiNetwork) => (n.current ? 2 : n.phone ? 1 : 0);

/** The frame streams scanWifi in chunks; silence this long means the rest is not coming. */
const SCAN_SETTLE_MS = 2500;
/** A write can be lost while the frame's link settles, so re-ask before blaming the frame. */
const SCAN_SEND_TRIES = 3;
/** Measured on iOS 1.11.16 firmware: with sta=2 the frame answers scanWifi with nothing at
 *  all and never drops STA, so a longer wait only delays the dialog. */
const SCAN_WAIT_MS = 8000;

/** Firmware replies are terse, e.g. `wifi_timeout`. Only these end the wait early. */
function replyMeansFailure(reply: CmdReply | null): boolean {
  return !!reply && /fail|timeout|error|denied|no_ap/i.test(reply.result);
}

/**
 * `greet.connecting` names the SSID the frame is trying, `greet.ssid` the one it
 * joined; `sta` is 0 while unconnected and 2 once it has a lease (measured 2026-11-02).
 */
function provisioningFailure(
  greet: GreetPayload | null,
  reply: CmdReply | null,
  ssid: string,
): string {
  if (reply) {
    return t("相框回报连接结果「{result}」：连不上「{ssid}」。相框只支持 2.4GHz Wi-Fi，请确认该网络不是 5GHz、密码正确且信号够强", {
      result: reply.result,
      ssid,
    });
  }
  if (!greet) {
    return t("配网期间没有再收到相框的蓝牙广播，请让手机贴近相框后重试");
  }
  if (greet.data.connecting) {
    return t("相框一直在尝试连接「{ssid}」但没成功，请检查密码与该网络是否为 2.4GHz", {
      ssid: greet.data.connecting,
    });
  }
  if (greet.data.ssid && greet.data.ssid !== ssid) {
    return t("相框连到了「{other}」而不是「{ssid}」，请确认网络名称", {
      other: greet.data.ssid,
      ssid,
    });
  }
  return t("相框仍连不上「{ssid}」，请核对 Wi-Fi 名称与密码后重试", { ssid });
}

export default function Scan() {
  useT();
  const router = useRouter();
  const { sn: directSn } = useLocalSearchParams<{ sn?: string }>();
  const { devices, ready, upsert, setCurrent } = useDevices();

  /** Switching Wi-Fi for a bound frame: skip BLE discovery and connect to its stored MAC. */
  const direct = typeof directSn === "string" && directSn.length > 0;
  const directRecord = direct ? devices.find((d) => d.sn === directSn) ?? null : null;

  const [phase, setPhase] = useState<Phase>("scan");
  const [status, setStatus] = useState("");
  const [found, setFound] = useState<ScannedFrame[]>([]);
  const [scanning, setScanning] = useState(false);
  const [permDenied, setPermDenied] = useState(false);
  const [adapter, setAdapter] = useState<BleAdapterStatus>("unknown");
  const [scanError, setScanError] = useState<string | null>(null);
  const [locMissing, setLocMissing] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [advertSeen, setAdvertSeen] = useState(0);

  const [wifiVisible, setWifiVisible] = useState(false);
  const [wifiSubmitting, setWifiSubmitting] = useState(false);
  const [wifiScanning, setWifiScanning] = useState(false);
  const [networks, setNetworks] = useState<WifiNetwork[]>([]);
  const [wifiError, setWifiError] = useState<string | null>(null);
  const [wifiProgress, setWifiProgress] = useState<string | null>(null);
  /** Network the frame itself reported as already joined (bind without re-provisioning). */
  const [frameNet, setFrameNet] = useState<{ ssid: string; ip: string } | null>(null);
  const [locationOff, setLocationOff] = useState(false);
  const [frameName, setFrameName] = useState<string>("");

  const connRef = useRef<FrameConnection | null>(null);
  const assembler = useRef(new ScanWifiAssembler());
  const lastGreet = useRef<GreetPayload | null>(null);
  const cmdReply = useRef<CmdReply | null>(null);
  const scanReplied = useRef(false);
  const wifiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A scanWifi request is in flight; a greet carrying network info makes its timeout moot. */
  const scanWait = useRef(false);
  /** Only the scan-timeout error is retracted when the frame reports its network. */
  const scanTimeoutError = useRef(false);
  /** Consecutive scanWifi timeouts; only the third one blames the frame's Wi-Fi module. */
  const scanFailures = useRef(0);
  /** scanWifi writes sent for the current refresh; a lost write is retried, not reported. */
  const scanAttempts = useRef(0);
  /** A chunk arrived but the set is incomplete; settle with what came instead of timing out. */
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Drops results from a scan the user has already replaced with a newer one. */
  const wifiScanGen = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wifiAbort = useRef(false);
  const advertCount = useRef(0);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Elapsed-time base for the debug log, set when a frame is tapped. */
  const pairT0 = useRef(0);
  const el = () => `+${Date.now() - pairT0.current}ms`;

  const mergeNetworks = (incoming: WifiNetwork[]) =>
    setNetworks((prev) => {
      const byS = new Map(prev.map((n) => [n.s, n]));
      for (const n of incoming) byS.set(n.s, { ...byS.get(n.s), ...n });
      return [...byS.values()].sort(
        (a, b) => rankOf(b) - rankOf(a) || (b.r ?? -999) - (a.r ?? -999)
      );
    });

  /** Stop both scan waiters: a submitted command or a closed dialog owns the outcome now. */
  const clearScanTimers = () => {
    if (wifiTimer.current) clearTimeout(wifiTimer.current);
    wifiTimer.current = null;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
  };

  /** An answer landed: no timeout, no partial-settle, no spinner may survive it. */
  const stopScanWaits = () => {
    scanWait.current = false;
    scanTimeoutError.current = false;
    scanFailures.current = 0;
    clearScanTimers();
    setWifiScanning(false);
  };

  /** Cached under the frame's sn; an unbound frame has none yet, so its scan is not worth storing. */
  const scanSn = () => lastGreet.current?.data.sn || directRecord?.sn || "";

  const cacheScanResults = (list: { s: string; r: number }[]) => {
    const sn = scanSn();
    if (!sn || list.length === 0) return;
    void saveWifiCache(
      sn,
      list.map((n) => ({ s: n.s, r: n.r })),
    );
  };

  /** A scan that lost a chunk still produced a usable list; show it instead of timing out. */
  const settlePartialScan = () => {
    settleTimer.current = null;
    if (wifiAbort.current) return;
    const snap = assembler.current.snapshot();
    if (snap.complete || snap.list.length === 0) return;
    console.log(
      `[pair] ${el()} scanWifi 分片未齐，按已收到的 ${snap.list.length} 条合并（${snap.idleMs}ms 没有新分片）`,
    );
    scanReplied.current = true;
    stopScanWaits();
    mergeNetworks(snap.list.map((m) => ({ s: m.s, r: m.r })));
    cacheScanResults(snap.list);
  };

  const handleNotify = (n: unknown) => {
    if (isGreet(n as GreetPayload)) {
      const greet = n as GreetPayload;
      lastGreet.current = greet;
      console.log(`[pair] ${el()} ← greet ${JSON.stringify(greet.data)}`);
      if (greet.data.sip && greet.data.sip !== "0.0.0.0") {
        setFrameNet({ ssid: greet.data.ssid ?? "", ip: greet.data.sip });
      }
      if (greet.data.ssid) {
        mergeNetworks([{ s: greet.data.ssid, r: greet.data.rssi ?? null, current: true }]);
      }
      // The frame already knows its network: scanWifi is ignored while STA is up, so
      // stop waiting instead of reporting that no networks were received.
      const hasFrameNet = Boolean(
        greet.data.ssid ||
          greet.data.connecting ||
          (greet.data.sip && greet.data.sip !== "0.0.0.0"),
      );
      if (hasFrameNet) scanFailures.current = 0;
      if (scanWait.current && hasFrameNet) {
        scanWait.current = false;
        if (wifiTimer.current) clearTimeout(wifiTimer.current);
        wifiTimer.current = null;
        setWifiScanning(false);
      }
      // A greet can also land just after the 8s timeout; retract that stale warning.
      if (scanTimeoutError.current && hasFrameNet) {
        scanTimeoutError.current = false;
        setWifiError(null);
      }
    } else if (isScanWifi(n as ScanWifiChunk)) {
      const chunk = n as ScanWifiChunk;
      scanReplied.current = true;
      console.log(
        `[pair] ${el()} ← scanWifi 分片 ${chunk.index + 1}/${chunk.total}（${chunk.list.length} 条）`,
      );
      const merged = assembler.current.feed(chunk);
      if (merged) {
        console.log(
          `[pair] ${el()} ← scanWifi 相框视角网络：${merged
            .map((m) => `${m.s}(${m.r}dBm)`)
            .join(" ")
            .slice(0, 300)}`,
        );
        stopScanWaits();
        mergeNetworks(merged);
        cacheScanResults(merged);
      } else {
        // The remaining chunk may never come, and waiting for the full set would have
        // thrown away everything the frame did scan.
        if (settleTimer.current) clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(settlePartialScan, SCAN_SETTLE_MS);
      }
    } else if (isCmdReply(n as CmdReply)) {
      const reply = n as CmdReply;
      cmdReply.current = reply;
      console.log(`[pair] ${el()} ← 指令应答 ${reply.msg} result=${reply.result}`);
    } else {
      console.log(`[pair] ${el()} ← 未识别通知 ${JSON.stringify(n).slice(0, 160)}`);
    }
  };

  const stopStallWatch = () => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  };

  const startScan = async () => {
    setPermDenied(false);
    setScanError(null);
    setLocMissing(false);
    setStalled(false);
    setAdvertSeen(0);
    advertCount.current = 0;

    const status = await bleClient.status();
    setAdapter(status);
    // "unknown" only happens before the native side reports; scanning still works and
    // any real failure surfaces through the scan error path below.
    if (status === "off" || status === "unauthorized" || status === "unsupported") return;

    const granted = await ensureBlePermissions();
    if (!granted) {
      setPermDenied(true);
      return;
    }
    // Android 11 and below deliver no scan results at all while the location switch is off.
    if (Platform.OS === "android" && (Platform.Version as number) < 31 && !locationEnabled()) {
      setLocMissing(true);
      return;
    }

    setScanning(true);
    setFound([]);
    stopStallWatch();
    stallTimer.current = setTimeout(() => {
      setAdvertSeen(advertCount.current);
      setStalled(true);
    }, 12000);
    bleClient
      .scan(
        (frame) => {
          stopStallWatch();
          setStalled(false);
          setFound((prev) => [...prev.filter((f) => f.id !== frame.id), frame]);
        },
        () => {
          advertCount.current += 1;
        },
      )
      .catch(async (e: unknown) => {
        stopStallWatch();
        setScanning(false);
        setScanError((e as Error).message || t("蓝牙扫描失败"));
        // Prefer the actionable radio hint (with 打开蓝牙) over a raw native error string.
        setAdapter(await bleClient.status());
      });
  };

  const openBluetooth = async () => {
    const enabled = await bleClient.enable();
    if (!enabled) {
      setScanError(t("系统没有响应蓝牙开启请求，请从下拉快捷面板手动打开蓝牙"));
      return;
    }
    setAdapter("on");
    await startScan();
  };

  useEffect(() => {
    // The stored device list (and its btMac) hydrates asynchronously.
    if (!ready) return;
    if (direct) {
      void connectDirect();
    } else {
      startScan();
    }
    return () => {
      bleClient.stopScan();
      stopStallWatch();
      setScanning(false);
      clearScanTimers();
      scanWait.current = false;
      scanTimeoutError.current = false;
      wifiAbort.current = true;
      if (pollTimer.current) clearTimeout(pollTimer.current);
      // A frame stops advertising while connected, so a leaked link makes it
      // invisible to every later scan.
      connRef.current?.disconnect();
      connRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /** Keeps the guidance banner honest when the radio is switched mid-flow. */
  useEffect(
    () =>
      bleClient.onStatusChange((status) => {
        setAdapter(status);
        if (status !== "on") {
          setScanning(false);
          stopStallWatch();
        }
      }),
    [],
  );

  /**
   * Wait for a greet that actually carries network state. A booting frame emits
   * sta=0 greets first; scanning on one would tear down the link it is about to
   * establish.
   */
  const waitForFrameNetwork = async (timeoutMs: number): Promise<GreetPayload | null> => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (wifiAbort.current) return lastGreet.current;
      const greet = lastGreet.current;
      if (
        greet?.data.ssid ||
        greet?.data.connecting ||
        (greet?.data.sip && greet.data.sip !== "0.0.0.0")
      ) {
        return greet;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    return lastGreet.current;
  };

  /** The first greet after the wake write is proof the rebooted frame answers again. */
  const waitForGreet = async (timeoutMs: number): Promise<GreetPayload | null> => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (wifiAbort.current || lastGreet.current) return lastGreet.current;
      await new Promise((r) => setTimeout(r, 300));
    }
    return lastGreet.current;
  };

  /**
   * The firmware re-broadcasts greet about every 5s, so poll whatever the
   * notification sink has seen rather than betting on one frame landing inside a
   * fixed window. Re-asking getInfo covers a notify loop busy during the join.
   */
  const waitUntilOnline = (timeoutMs: number, ssid: string) =>
    new Promise<GreetPayload | null>((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (wifiAbort.current) {
          resolve(null);
          return;
        }
        const greet = lastGreet.current;
        if (greet?.data.sip && greet.data.sip !== "0.0.0.0") {
          console.log(
            `[pair] ${el()} 相框已联网 sip=${greet.data.sip} ssid="${greet.data.ssid ?? ""}" rssi=${greet.data.rssi ?? "?"}`,
          );
          resolve(greet);
          return;
        }
        const waited = Math.round((Date.now() - started) / 1000);
        if (replyMeansFailure(cmdReply.current)) {
          console.warn(
            `[pair] ${el()} 相框已回报 ${cmdReply.current?.msg}=${cmdReply.current?.result}，不再干等`,
          );
          resolve(null);
          return;
        }
        if (waited * 1000 >= timeoutMs) {
          console.warn(
            `[pair] ${el()} 等待 ${timeoutMs / 1000}s 超时，最后一次 greet ${JSON.stringify(greet?.data ?? null)}`,
          );
          resolve(null);
          return;
        }
        console.log(
          `[pair] ${el()} 轮询 ${waited}s · sta=${greet?.data.sta ?? "?"} connecting="${greet?.data.connecting ?? ""}" sip=${greet?.data.sip ?? "-"}`,
        );
        setWifiProgress(
          t("相框正在连接「{ssid}」，已等待 {n} 秒", {
            ssid: greet?.data.connecting || ssid,
            n: waited,
          }),
        );
        connRef.current?.send({ cmd: "getInfo" }).catch(() => undefined);
        pollTimer.current = setTimeout(tick, 4000);
      };
      pollTimer.current = setTimeout(tick, 2000);
    });

  const connect = async (frame: ScannedFrame) => {
    bleClient.stopScan();
    setScanning(false);
    setFrameName(frame.name);
    setPhase("connecting");
    pairT0.current = Date.now();
    console.log(`[pair] ${el()} 点击设备 ${frame.id} name="${frame.name}" rssi=${frame.rssi}`);
    // Only release the previous link: the frame keeps its GATT connection (and
    // stops advertising) until something cancels it.
    connRef.current?.disconnect();
    connRef.current = null;
    wifiAbort.current = false;
    scanFailures.current = 0;
    try {
      setStatus(t("连接设备（首次约 10–20 秒）…"));
      const conn = await bleClient.connect(frame.id);
      connRef.current = conn;
      console.log(`[pair] ${el()} 通道就绪，注册 FFF1 通知`);
      setStatus(t("注册通知…"));
      conn.monitor(handleNotify);
      setStatus(t("唤醒设备…"));
      await conn.wake();
      lastGreet.current = null;
      setFrameNet(null);
      conn.send({ cmd: "getInfo" }).catch(() => undefined);
      // The dialog fills the network list in as soon as the greet arrives, so it no
      // longer waits for one: that cost a flat 6 seconds on every pairing.
      setPhase("wifi");
      setWifiVisible(true);
      console.log(`[pair] ${el()} 已打开 Wi-Fi 弹窗，等待用户选择网络`);
    } catch (e) {
      console.warn(`[pair] ${el()} 连接失败: ${(e as Error).message}`);
      setStatus(t("连接失败：{msg}", { msg: (e as Error).message }));
      setPhase("scan");
      startScan();
    }
  };

  /** Wakes a bound frame via its stored MAC and opens the Wi-Fi dialog without scanning. */
  const connectDirect = async () => {
    const record = directRecord;
    // btMac alone is the firmware MAC on iOS once deviceInfo polled, so the stored
    // peripheral id is what ble-plx can actually connect to.
    const targetId = record?.bleId || record?.btMac;
    if (!record || !targetId || !isConnectableBleId(targetId)) {
      console.log("[pair] 直连模式缺少本机可用的蓝牙地址，退回扫描流程");
      setStatus(t("这台设备没有记录蓝牙地址，请重新搜索配对"));
      setPhase("scan");
      startScan();
      return;
    }
    bleClient.stopScan();
    setScanning(false);
    setFrameName(record.name);
    setPhase("connecting");
    pairT0.current = Date.now();
    console.log(`[pair] ${el()} 直连设备 ${targetId} name="${record.name}"`);
    connRef.current?.disconnect();
    connRef.current = null;
    wifiAbort.current = false;
    scanFailures.current = 0;
    let lastError = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        setStatus(attempt > 1 ? t("重新连接设备…") : t("连接设备（蓝牙）…"));
        const conn = await bleClient.connect(targetId);
        connRef.current = conn;
        console.log(`[pair] ${el()} 通道就绪（直连第 ${attempt} 次）`);
        conn.monitor(handleNotify);
        setStatus(t("唤醒设备…"));
        await conn.wake();
        lastGreet.current = null;
        setFrameNet(null);
        conn.send({ cmd: "getInfo" }).catch(() => undefined);
        setPhase("wifi");
        setWifiVisible(true);
        console.log(`[pair] ${el()} 已打开 Wi-Fi 弹窗（直连模式）`);
        return;
      } catch (e) {
        lastError = (e as Error).message;
        console.warn(`[pair] ${el()} 直连失败（第 ${attempt} 次）: ${lastError}`);
        connRef.current?.disconnect();
        connRef.current = null;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
      }
    }
    setStatus(t("连接失败：{msg}", { msg: lastError }));
    setPhase("error");
  };

  const requestWifiScan = async () => {
    const conn = connRef.current;
    const gen = ++wifiScanGen.current;
    setWifiScanning(true);
    setWifiError(null);
    setLocationOff(false);
    scanReplied.current = false;
    scanWait.current = false;
    scanTimeoutError.current = false;
    scanAttempts.current = 0;
    assembler.current.reset();
    clearScanTimers();
    setNetworks([]);
    const seen = lastGreet.current?.data;
    if (seen?.ssid) mergeNetworks([{ s: seen.ssid, r: seen.rssi ?? null, current: true }]);

    // On iOS neither the phone nor the frame can list networks, and a mistyped name is
    // what just cost this device a `wifi_no_ap` pairing failure, so offer the SSIDs the
    // bound frames actually joined before. That is history, not a scan result.
    const remembered = [
      ...new Set(devices.map((d) => d.lastSsid).filter((s): s is string => Boolean(s))),
    ].map((s) => ({ s, r: null as number | null, known: true }));
    if (remembered.length > 0) mergeNetworks(remembered);

    // Whatever this frame reported on an earlier visit, plus names that worked once:
    // a frame that stays silent still leaves a one-tap list instead of a text box.
    void Promise.all([loadWifiCache(scanSn()), loadSsidHistory()])
      .then(([cached, typed]) => {
        if (gen !== wifiScanGen.current) return;
        mergeNetworks([
          ...cached.map((n) => ({ s: n.s, r: n.r, known: true })),
          ...typed.map((s) => ({ s, r: null as number | null, known: true })),
        ]);
      })
      .catch(() => undefined);

    // The phone's list is the primary source; load it while the frame's greet
    // arrives instead of waiting for the frame before showing anything.
    const phoneTask = (async () => {
      const found: WifiNetwork[] = [];
      const count = () => new Set(found.map((n) => n.s).filter(Boolean)).size;
      const phone = await readPhoneWifi().catch(() => null);
      if (gen !== wifiScanGen.current) return 0;
      if (phone) {
        found.push(phone);
        mergeNetworks([phone]);
      }
      // System scan needs the location toggle on; without it Android redacts SSIDs.
      // iOS exposes no Wi-Fi API whatsoever, so "enable location" there is false
      // guidance and its list can only ever come from the frame's own scanWifi.
      if (Platform.OS !== "android") return count();
      if (!locationEnabled()) {
        setLocationOff(true);
        return count();
      }
      if ((Platform.Version as number) >= 33) {
        await PermissionsAndroid.request(
          "android.permission.NEARBY_WIFI_DEVICES" as never,
        ).catch(() => undefined);
      }
      const list = await scanSystemNetworks().catch(() => []);
      if (gen !== wifiScanGen.current) return 0;
      if (list.length > 0) {
        const mapped = list.map((n) => ({
          s: n.ssid,
          r: n.rssi,
          phone: n.connected,
        }));
        found.push(...mapped);
        mergeNetworks(mapped);
      }
      return count();
    })();

    // The frame broadcasts greet about every 5s; wait a full cycle for one that
    // reports network state before deciding whether it has to scan.
    let greet = await waitForFrameNetwork(6500);
    if (gen !== wifiScanGen.current || wifiAbort.current) return;
    if (!greet) {
      // Pairing wakes the frame through F001, which reboots it, so this dialog opens
      // while its app layer is still starting. Measured on 1.11.7: scanWifi 8s after
      // `System booted` got no answer and greet itself had not arrived, while a
      // connWiFi 26s in was answered normally. Let the reboot finish before spending a
      // scan the frame is going to ignore.
      console.log(`[pair] ${el()} 相框还在启动，等它先回报 greet 再扫描`);
      greet = await waitForGreet(20000);
      if (gen !== wifiScanGen.current || wifiAbort.current) return;
      if (greet) greet = await waitForFrameNetwork(2500);
    }
    const g = greet?.data;
    if (g?.ssid) {
      mergeNetworks([{ s: g.ssid, r: g.rssi ?? null, current: true }]);
    }
    const phoneCount = await phoneTask;
    if (gen !== wifiScanGen.current || wifiAbort.current) return;

    const online = Boolean(g?.sip && g.sip !== "0.0.0.0");
    const frameHasNoNetwork = Boolean(g && !online && !g.ssid && !g.connecting);
    // scanWifi tears down the link while STA is up, so Android only uses it when the
    // frame clearly has no network. iOS has no phone-side list at all, and this
    // branch is reached only from the user's own rescan tap, so it is the accepted
    // cost of getting any list there.
    const askFrame = Boolean(
      conn && phoneCount === 0 && (frameHasNoNetwork || Platform.OS !== "android"),
    );
    console.log(
      `[pair] ${el()} 刷新网络列表 · greet ${g ? `sta=${g.sta} sip=${g.sip} ssid="${g.ssid ?? ""}"` : "未到"} · 手机网络 ${phoneCount} 个 → ${askFrame ? "下发 scanWifi 让相框扫描" : "用手机列表/相框已有网络，跳过 scanWifi"}`,
    );

    if (askFrame) {
      // Writing into a link the frame already closed throws in the background and the
      // user just watches the spinner run down, so every write re-opens the link first.
      const sendScan = async () => {
        scanAttempts.current += 1;
        console.log(
          `[pair] ${el()} 下发 scanWifi（第 ${scanAttempts.current}/${SCAN_SEND_TRIES} 次）`,
        );
        try {
          const link = await ensureLiveLink();
          await link.send({ cmd: "scanWifi" });
          return true;
        } catch (e) {
          console.warn(`[pair] ${el()} scanWifi 下发失败: ${(e as Error).message}`);
          return false;
        }
      };
      // A frame whose STA link is up is the one case measured never to answer scanWifi,
      // so re-asking would only stretch the spinner; retry only a frame that is silent
      // because it has no network.
      const frameReportsNetwork = () => {
        const latest = lastGreet.current?.data;
        return Boolean(
          latest?.ssid ||
            latest?.connecting ||
            (latest?.sip && latest.sip !== "0.0.0.0"),
        );
      };
      const giveUp = () => {
        scanWait.current = false;
        setWifiScanning(false);
        if (frameReportsNetwork()) {
          console.log(`[pair] ${el()} scanWifi 无应答，但 greet 已报告网络，不提示失败`);
          scanFailures.current = 0;
          return;
        }
        scanFailures.current += 1;
        scanTimeoutError.current = true;
        const hard = scanFailures.current >= 3;
        console.warn(
          `[pair] ${el()} scanWifi 连发 ${scanAttempts.current} 次、每次 ${SCAN_WAIT_MS / 1000} 秒没有分片（第 ${scanFailures.current} 轮刷新）${hard ? "，提示检查相框 Wi-Fi 模块" : ""}`,
        );
        setWifiError(
          hard
            ? t("相框没有回报它扫到的网络。蓝牙通信正常，问题更可能出在这台相框的 Wi-Fi 模块，可换一台或搬到路由器旁再试")
            : t("相框没有返回扫描结果，可以直接手动输入 Wi-Fi 名称"),
        );
      };
      const scanTimedOut = async () => {
        wifiTimer.current = null;
        // A pending settle timer means chunks arrived, so the partial merge owns the outcome.
        if (gen !== wifiScanGen.current || settleTimer.current) return;
        if (scanReplied.current) {
          scanWait.current = false;
          setWifiScanning(false);
          return;
        }
        if (scanAttempts.current < SCAN_SEND_TRIES && !frameReportsNetwork()) {
          console.log(`[pair] ${el()} ${SCAN_WAIT_MS / 1000} 秒没有分片，重发 scanWifi`);
          if (await sendScan()) {
            wifiTimer.current = setTimeout(() => void scanTimedOut(), SCAN_WAIT_MS);
          }
          return;
        }
        giveUp();
      };
      scanWait.current = true;
      if (!(await sendScan())) {
        console.log(`[pair] ${el()} BLE 链路无法恢复，放弃 scanWifi`);
        scanWait.current = false;
        setWifiScanning(false);
        return;
      }
      wifiTimer.current = setTimeout(() => void scanTimedOut(), SCAN_WAIT_MS);
    } else {
      setWifiScanning(false);
    }
  };

  /** Bind a frame that already has an address: read /deviceInfo, store it, go home. */
  const finishPairing = async (conn: FrameConnection, sip: string, fallbackName: string) => {
    setPhase("finishing");
    setWifiVisible(false);
    setWifiProgress(null);
    setStatus(t("读取设备信息…"));
    console.log(`[pair] ${el()} 向 http://${sip} 请求 /deviceInfo`);
    const info = await new DeviceApi(sip).deviceInfo();
    if (wifiAbort.current) return;
    console.log(
      `[pair] ${el()} /deviceInfo 成功 sn=${info.sn} ip=${info.sta_ip} ver=${info.version} batt=${info.battery}`,
    );
    // A name that demonstrably works is worth offering again without retyping, on any frame.
    if (info.sta_ssid) void rememberSsid(info.sta_ssid);
    if (direct && directRecord?.sn && info.sn !== directRecord.sn) {
      throw new Error(`该地址上的相框不是这台（${info.sn}），请重新搜索配对`);
    }
    // Pairing is what proves a unit shipped; it runs in the background so a phone with
    // no signal still finishes setting up, and the next boot retries.
    void reportPairing({
      sn: info.sn,
      boardModel: info.board_model,
      screenModel: info.screen_model,
      firmware: info.version,
    });
    if (direct) {
      await upsert({
        sn: info.sn,
        name: info.name || fallbackName || t("未命名设备"),
        ip: sip,
        version: info.version,
        battery: info.battery,
        btMac: info.bt_mac || undefined,
        bleId: conn.id,
        lastSsid: info.sta_ssid || directRecord?.lastSsid,
        lastSeen: Date.now(),
      });
      router.back();
      return;
    }
    await upsert({
      sn: info.sn,
      name: info.name || fallbackName || t("未命名设备"),
      ip: sip,
      version: info.version,
      battery: info.battery,
      btMac: info.bt_mac || undefined,
      bleId: conn.id,
      lastSeen: Date.now(),
    });
    await setCurrent(info.sn);
    router.replace("/(tabs)");
  };

  const useConnectedNetwork = async () => {
    const conn = connRef.current;
    const net = frameNet;
    if (!conn || !net?.ip || wifiSubmitting) return;
    scanWait.current = false;
    scanTimeoutError.current = false;
    scanFailures.current = 0;
    clearScanTimers();
    setWifiScanning(false);
    setWifiError(null);
    setWifiProgress(null);
    setWifiSubmitting(true);
    try {
      await finishPairing(conn, net.ip, frameName);
    } catch (e) {
      setWifiSubmitting(false);
      if (wifiAbort.current) return;
      console.warn(`[pair] ${el()} 直接配对失败: ${(e as Error).message}`);
      setWifiVisible(true);
      setWifiError((e as Error).message);
      setPhase("wifi");
    }
  };

  /**
   * The frame tears down GATT once its STA link settles, so the stored connection
   * can be dead by the time the user submits the password. Re-open it instead of
   * writing into a closed link.
   */
  const ensureLiveLink = async (): Promise<FrameConnection> => {
    const conn = connRef.current;
    if (!conn) throw new Error("蓝牙连接已断开，请重新搜索配对");
    if (await conn.device.isConnected().catch(() => false)) return conn;
    console.log(`[pair] ${el()} BLE 链路已断开，重连 ${conn.id}`);
    setStatus(t("重新连接设备…"));
    const next = await bleClient.connect(conn.id);
    connRef.current = next;
    next.monitor(handleNotify);
    return next;
  };

  const confirmWifi = async (ssid: string, pwd: string) => {
    const conn = connRef.current;
    if (!conn) return;
    // A pending scan timeout must not surface while connWiFi is running.
    scanWait.current = false;
    scanTimeoutError.current = false;
    clearScanTimers();
    setWifiScanning(false);
    setWifiSubmitting(true);
    setWifiError(null);
    setWifiProgress(t("正在下发网络配置…"));
    wifiAbort.current = false;
    console.log(`[pair] ${el()} 用户确认配网 ssid="${ssid}" 密码 ${pwd.length} 位（内容不记录）`);
    try {
      const link = await ensureLiveLink();
      await link.send({ cmd: "connWiFi", ssid, pwd });
      // Only a greet seen after the command counts, otherwise a pre-join address
      // would be mistaken for the network we just asked for.
      lastGreet.current = null;
      cmdReply.current = null;
      console.log(`[pair] ${el()} connWiFi 已下发，等待相框联网（最多 40 秒）`);
      let greet = await waitUntilOnline(40000, ssid);
      if (!greet && !wifiAbort.current && !replyMeansFailure(cmdReply.current)) {
        // connWiFi already stored the SSID in the frame's config file, so let the
        // firmware retry from that list before giving up.
        console.log(`[pair] ${el()} 首轮没拿到 IP，补发 connWiFiAuto（再等 15 秒）`);
        setWifiProgress(t("改用自动连接重试…"));
        cmdReply.current = null;
        await link.send({ cmd: "connWiFiAuto" }).catch(() => undefined);
        greet = await waitUntilOnline(15000, ssid);
      }
      if (wifiAbort.current) return;
      if (!greet) throw new Error(provisioningFailure(lastGreet.current, cmdReply.current, ssid));
      await finishPairing(link, greet.data.sip, greet.data.board);
    } catch (e) {
      if (wifiAbort.current) return;
      console.warn(`[pair] ${el()} 配网失败: ${(e as Error).message}`);
      if (pollTimer.current) clearTimeout(pollTimer.current);
      setWifiProgress(null);
      setWifiError((e as Error).message);
      setWifiSubmitting(false);
      setPhase("wifi");
    }
  };

  const renderFrame = ({ item }: { item: ScannedFrame }) => (
    <TouchableOpacity style={styles.card} activeOpacity={0.7} onPress={() => connect(item)}>
      <View style={styles.cardIcon}>
        <Ionicons name="tablet-portrait-outline" size={22} color={palette.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.cardName}>{item.name}</Text>
        <Text style={styles.cardSub}>{t("信号 {rssi} dBm", { rssi: item.rssi })}</Text>
      </View>
      <View style={styles.connectPill}>
        <Text style={styles.connectText}>{t("连接")}</Text>
      </View>
    </TouchableOpacity>
  );

  type ScanHint = {
    icon: React.ComponentProps<typeof Ionicons>["name"];
    text: string;
    action: { label: string; run: () => void } | null;
  };

  const scanHint: ScanHint | null =
    adapter === "unsupported"
      ? {
          icon: "alert-circle-outline",
          text: t("这台手机不支持蓝牙低功耗，无法用蓝牙配对相框"),
          action: null,
        }
      : adapter === "unauthorized"
        ? {
            icon: "settings-outline",
            text: t("系统拒绝了蓝牙权限，请在「设置 → 应用 → digital-photo-frame → 权限」中允许"),
            action: null,
          }
        : adapter === "off"
          ? {
              icon: "bluetooth-outline",
              text: t("手机蓝牙未开启，配对相框需要通过蓝牙"),
              action: { label: t("打开蓝牙"), run: () => void openBluetooth() },
            }
          : permDenied
            ? {
                icon: "settings-outline",
                text: t("蓝牙权限被拒绝，允许后才能搜索相框"),
                action: { label: t("重新申请"), run: () => void startScan() },
              }
            : locMissing
              ? {
                  icon: "alert-circle-outline",
                  text: t("Android 11 及以下需要打开系统定位开关，否则搜索不到任何蓝牙设备"),
                  action: { label: t("重新检查"), run: () => void startScan() },
                }
              : scanError
                ? {
                    icon: "alert-circle-outline",
                    text: t("蓝牙扫描失败：{msg}", { msg: scanError }),
                    action: { label: t("重试"), run: () => void startScan() },
                  }
                : stalled && found.length === 0
                  ? {
                      icon: "refresh-outline",
                      text:
                        advertSeen > 0
                          ? t("已收到 {n} 条蓝牙广播，但没有相框的：相框可能未开机、距离过远，或已被其他手机连接", {
                              n: advertSeen,
                            })
                          : t("12 秒内没有收到任何蓝牙广播，请确认已允许本应用使用蓝牙，并把相框靠近手机"),
                      action: { label: t("重新搜索"), run: () => void startScan() },
                    }
                  : null;

  return (
    <View style={styles.container}>
      <ScreenHeader title={direct ? t("切换相框 Wi-Fi") : t("搜索周边设备")} />

      {phase === "scan" && (
        <>
          <View style={styles.scanBar}>
            {scanning ? <ActivityIndicator color={palette.primary} /> : null}
            <Text style={styles.scanText}>
              {scanning ? t("正在搜索周边相框…") : t("搜索已停止")}
            </Text>
            <Button mode="text" onPress={() => void startScan()} disabled={scanning}>
              {t("重新搜索")}
            </Button>
          </View>

          {scanHint ? (
            <View style={styles.hint}>
              <Ionicons name={scanHint.icon} size={20} color={palette.danger} />
              <Text style={styles.hintText}>{scanHint.text}</Text>
              {scanHint.action ? (
                <Button
                  mode="text"
                  textColor={palette.primary}
                  onPress={scanHint.action.run}
                  disabled={scanning}
                >
                  {scanHint.action.label}
                </Button>
              ) : null}
            </View>
          ) : null}

          <FlatList
            data={found}
            keyExtractor={(i) => i.id}
            renderItem={renderFrame}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              !scanning && !scanHint ? (
                <Text style={styles.empty}>{t("未发现设备，请确认相框已开机")}</Text>
              ) : null
            }
          />
        </>
      )}

      {(phase === "connecting" || phase === "finishing") && (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={palette.primary} />
          <Text style={styles.statusText}>{status}</Text>
        </View>
      )}

      {phase === "error" && (
        <View style={styles.center}>
          <Ionicons name="bluetooth-outline" size={34} color={palette.textSecondary} />
          <Text style={styles.statusText}>{status}</Text>
          <View style={styles.errorActions}>
            <Button
              mode="contained"
              buttonColor={palette.primary}
              onPress={() => void connectDirect()}
            >
              {t("重试")}
            </Button>
            <Button mode="text" textColor={palette.textSecondary} onPress={() => router.back()}>
              {t("返回")}
            </Button>
          </View>
          <Text style={styles.errorHint}>{t("请让手机贴近相框，并确认蓝牙已打开")}</Text>
        </View>
      )}

      <WifiConfigDialog
        visible={wifiVisible}
        deviceName={frameName}
        submitting={wifiSubmitting}
        scanning={wifiScanning}
        networks={networks}
        error={wifiError}
        progress={wifiProgress}
        connected={frameNet}
        locationOff={locationOff}
        onScan={requestWifiScan}
        onUseConnected={() => void useConnectedNetwork()}
        onConfirm={confirmWifi}
        onDismiss={() => {
          wifiAbort.current = true;
          scanWait.current = false;
          scanTimeoutError.current = false;
          clearScanTimers();
          if (pollTimer.current) clearTimeout(pollTimer.current);
          setWifiVisible(false);
          setWifiSubmitting(false);
          setWifiProgress(null);
          connRef.current?.disconnect();
          connRef.current = null;
          if (direct) {
            router.back();
            return;
          }
          setPhase("scan");
          startScan();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  scanBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  scanText: { flex: 1, color: palette.textSecondary },
  hint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: "#FDECEA",
    borderWidth: 1,
    borderColor: "#F6C6C0",
  },
  hintText: { flex: 1, color: "#8C2E22", fontSize: 13, lineHeight: 18 },
  list: { padding: 16 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FAF5ED",
    borderWidth: 1,
    borderColor: "#EDE2D3",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  cardIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: palette.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  cardName: { color: palette.text, fontSize: 17, fontWeight: "600" },
  cardSub: { color: palette.textSecondary, fontSize: 13, marginTop: 3 },
  connectPill: {
    backgroundColor: palette.primarySoft,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  connectText: { color: palette.primary, fontSize: 14, fontWeight: "600" },
  empty: { textAlign: "center", color: palette.textSecondary, marginTop: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16 },
  statusText: { color: palette.textSecondary, textAlign: "center", paddingHorizontal: 24 },
  errorActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  errorHint: { color: palette.textSecondary, fontSize: 12, textAlign: "center", paddingHorizontal: 24 },
});
