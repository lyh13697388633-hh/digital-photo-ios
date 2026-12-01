import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Button, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DeviceImage } from "../../src/components/DeviceImage";
import {
  resolveAlbumName,
  useAlbumNames,
  useAlbums,
  useDeviceInfo,
} from "../../src/hooks/useDeviceData";
import { useNetworkStatus } from "../../src/hooks/useNetworkStatus";
import { sameSubnet, usePhoneWifi } from "../../src/hooks/usePhoneWifi";
import { useDevices } from "../../src/providers/DeviceProvider";
import { rotationOf } from "../../src/utils/fitPush";
import { t, useT } from "../../src/i18n";
import { palette } from "../../src/theme";

function lastSyncLabel(ts: number | null): string {
  if (!ts) return t("尚未同步过");
  const min = Math.floor((Date.now() - ts) / 60000);
  if (min < 1) return t("刚刚同步过");
  if (min < 60) return t("{n} 分钟前同步过", { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("{n} 小时前同步过", { n: hr });
  return t("{n} 天前同步过", { n: Math.floor(hr / 24) });
}

export default function Home() {
  useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    current,
    api,
    devices,
    connection,
    connectionIssue,
    lastSyncAt,
    wakePhase,
    refreshConnection,
    cancelWake,
  } = useDevices();
  const { isConnected } = useNetworkStatus();
  const phoneWifi = usePhoneWifi();
  const info = useDeviceInfo();
  const albums = useAlbums();
  const names = useAlbumNames();
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverBox, setCoverBox] = useState({ w: 0, h: 0 });
  const [zoomed, setZoomed] = useState(false);
  const [zoomBox, setZoomBox] = useState({ w: 0, h: 0 });

  const coverUrl = info.data?.image && api ? api.imageUrl(info.data.image) : "";
  useEffect(() => setCoverFailed(false), [coverUrl]);

  if (!current || !api) {
    return (
      <View style={[styles.container, styles.center, { paddingTop: insets.top }]}>
        <Text variant="titleMedium" style={{ color: palette.textSecondary }}>
          {t("还没有绑定相框")}
        </Text>
        <Button mode="contained" style={{ marginTop: 16 }} onPress={() => router.push("/onboarding")}>
          {t("添加设备")}
        </Button>
      </View>
    );
  }

  const d = info.data;
  // The frame file carries rotated pixels; turn the preview back so the photo
  // stays upright in the app, and flag 90/270 as landscape viewing.
  const shownDeg = rotationOf(d?.image ?? "");
  const landscape = shownDeg === 90 || shownDeg === 270;

  const waking = connection === "probing" || connection === "waking";
  const needsPairing = connection === "needs-pairing";
  const offline = !waking && !needsPairing && connection === "offline";
  const reconnecting = !waking && !needsPairing && connection === "reconnecting";
  const connecting = !waking && !needsPairing && !offline && !reconnecting && !d;

  const issueText =
    connectionIssue === "bluetooth-off"
      ? t("手机蓝牙未开启，请打开蓝牙后重试")
      : connectionIssue === "bluetooth-unsupported"
        ? t("这台手机不支持蓝牙低功耗，无法用蓝牙配对相框")
        : connectionIssue === "bluetooth-denied"
          ? t("系统拒绝了蓝牙权限，请在「设置 → 应用 → digital-photo-frame → 权限」中允许")
          : connectionIssue === "frame-not-found"
            ? t("找不到相框，请确认相框已开机并靠近手机")
            : connectionIssue === "wifi-failed"
              ? t("相框 Wi-Fi 连接失败，需要重新配网")
              : connectionIssue === "no-bt-mac"
                ? t("这台设备没有记录蓝牙地址，请重新搜索配对")
                : connectionIssue === "not-online"
                  ? t("相框已唤醒，但还没有连上网络")
                  : null;

  const statusLine = waking
    ? connection === "probing"
      ? t("正在连接相框…")
      : wakePhase === "rebooting"
        ? t("已唤醒，相框重启中…")
        : wakePhase === "waiting-network"
          ? t("相框已启动，等待连回 Wi-Fi…")
          : t("正在连接相框蓝牙…")
    : needsPairing
      ? connectionIssue === "wifi-failed"
        ? t("相框 Wi-Fi 连接失败，需要重新配网")
        : t("相框已断开 Wi-Fi，需要重新配网")
      : offline
        ? issueText ?? t("相框离线 · {status}", { status: lastSyncLabel(lastSyncAt) })
        : reconnecting
          ? t("重连中…")
          : connecting
            ? t("正在连接相框…")
            : t("{ssid} · 电量 {n}%", {
                ssid: d?.sta_ssid || t("未连接 Wi-Fi"),
                n: d?.battery ?? "--",
              });
  const statusIsProblem = needsPairing || offline;

  const frameSsid = d?.sta_ssid || current.lastSsid || null;
  const frameIp = d?.sta_ip || current.ip || null;
  const phoneCannotReachFrame =
    phoneWifi.onWifi === true &&
    ((phoneWifi.ssid && frameSsid ? phoneWifi.ssid !== frameSsid : false) ||
      (!phoneWifi.ssid && sameSubnet(phoneWifi.ip, frameIp) === false));

  const switchFrameWifi = () => {
    router.push(
      current.bleId || current.btMac
        ? { pathname: "/scan", params: { sn: current.sn } }
        : "/scan",
    );
  };

  const wifiBanner =
    phoneWifi.onWifi === true
      ? phoneCannotReachFrame
        ? {
            title: t("手机与相框不在同一 Wi-Fi"),
            text: t("手机在「{phone}」，相框在「{frame}」，唤醒和读取画面都会失败", {
              phone: phoneWifi.ssid ?? t("当前网络"),
              frame: frameSsid ?? t("未知网络"),
            }),
            action: true,
          }
        : null
      : phoneWifi.onWifi === false
        ? {
            title: "",
            text: isConnected
              ? t("手机未连接 Wi-Fi，需与相框处于同一 Wi-Fi")
              : t("手机网络不可用，需与相框处于同一 Wi-Fi"),
            action: false,
          }
        : null;

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      {wifiBanner ? (
        wifiBanner.action ? (
          <View style={styles.wifiWarn}>
            <Ionicons name="warning-outline" size={18} color="#8A5A17" style={styles.wifiWarnIcon} />
            <View style={styles.wifiWarnBody}>
              <Text style={styles.wifiWarnTitle}>{wifiBanner.title}</Text>
              <Text style={styles.wifiWarnText}>{wifiBanner.text}</Text>
              <TouchableOpacity onPress={switchFrameWifi} hitSlop={8}>
                <Text style={styles.wifiWarnAction}>{t("切换相框 Wi-Fi ›")}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.offline}>
            <Text style={styles.offlineText}>{wifiBanner.text}</Text>
          </View>
        )
      ) : null}
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text variant="headlineMedium" style={styles.deviceName}>
              {d?.name ?? current.name}
            </Text>
            <Text
              variant="bodyMedium"
              style={[styles.deviceSub, statusIsProblem && styles.deviceSubWarn]}
            >
              {statusLine}
            </Text>
          </View>
          <TouchableOpacity onPress={() => router.push("/devices")} style={styles.switchBtn}>
            <Text style={styles.switchText}>
              {t("{n} 台", { n: devices.length })}
            </Text>
          </TouchableOpacity>
        </View>

        {waking || connecting ? (
          <View style={[styles.cover, styles.placeholder]}>
            <ActivityIndicator color={palette.primary} />
            <Text style={styles.placeholderText}>
              {waking ? t("正在唤醒相框，屏幕画面稍后显示") : t("正在读取相框画面")}
            </Text>
            {waking ? (
              <Button mode="text" textColor={palette.textSecondary} onPress={cancelWake}>
                {t("取消")}
              </Button>
            ) : null}
          </View>
        ) : needsPairing ? (
          <View style={[styles.cover, styles.placeholder]}>
            <Ionicons name="wifi-outline" size={34} color={palette.textSecondary} />
            <Text style={styles.placeholderText}>
              {connectionIssue === "wifi-failed"
                ? t("相框 Wi-Fi 连接失败，需要重新配网")
                : t("相框没有连上 Wi-Fi，无法通过局域网读取")}
            </Text>
            <Button
              mode="contained"
              buttonColor={palette.primary}
              style={styles.placeholderBtn}
              onPress={switchFrameWifi}
            >
              {t("切换相框 Wi-Fi")}
            </Button>
          </View>
        ) : offline ? (
          <View style={[styles.cover, styles.placeholder]}>
            <Ionicons name="moon-outline" size={34} color={palette.textSecondary} />
            <Text style={styles.placeholderText}>
              {issueText ??
                t("{status}，相框可能已进入休眠", { status: lastSyncLabel(lastSyncAt) })}
            </Text>
            <View style={styles.placeholderRow}>
              <Button
                mode="contained"
                buttonColor={palette.primary}
                onPress={() => void refreshConnection()}
              >
                {t("唤醒并重试")}
              </Button>
              <Button mode="text" textColor={palette.textSecondary} onPress={switchFrameWifi}>
                {t("切换相框 Wi-Fi")}
              </Button>
            </View>
          </View>
        ) : coverFailed ? (
          <View style={[styles.cover, styles.placeholder]}>
            <Ionicons name="image-outline" size={34} color={palette.textSecondary} />
            <Text style={styles.placeholderText}>{t("无法从相框读取当前画面")}</Text>
            <Button mode="text" onPress={() => void info.refetch()}>
              {t("重试")}
            </Button>
          </View>
        ) : (
          <TouchableOpacity
            activeOpacity={0.9}
            disabled={!d?.image}
            onPress={() => setZoomed(true)}
            style={[styles.cover, styles.coverCenter]}
            onLayout={(e) =>
              setCoverBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
            }
          >
            {shownDeg !== 0 && coverBox.w > 0 ? (
              <View
                style={{
                  width: shownDeg % 180 === 0 ? coverBox.w : coverBox.h,
                  height: shownDeg % 180 === 0 ? coverBox.h : coverBox.w,
                  transform: [{ rotate: `${-shownDeg}deg` }],
                }}
              >
                <DeviceImage
                  url={d?.image ? api.imageUrl(d.image) : ""}
                  style={styles.coverFill}
                  onError={() => setCoverFailed(true)}
                />
              </View>
            ) : (
              <DeviceImage
                url={d?.image ? api.imageUrl(d.image) : ""}
                style={styles.coverFill}
                onError={() => setCoverFailed(true)}
              />
            )}
            {landscape ? (
              <View style={styles.landscapeBadge}>
                <Ionicons name="phone-landscape" size={14} color={palette.text} />
                <Text style={styles.landscapeBadgeText}>{t("横向展示")}</Text>
              </View>
            ) : null}
          </TouchableOpacity>
        )}

        <View style={styles.sectionRow}>
          <Text variant="titleLarge" style={styles.sectionTitle}>
            {t("我的相册")}
          </Text>
          <TouchableOpacity onPress={() => router.push("/albums")}>
            <Text style={styles.manage}>{t("管理")}</Text>
          </TouchableOpacity>
        </View>

        {waking || connecting || albums.isLoading ? (
          <View style={styles.albumRow}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.albumSkeleton} />
            ))}
          </View>
        ) : needsPairing || offline ? (
          <Text style={styles.loading}>{t("相框离线时无法读取相册")}</Text>
        ) : albums.isError ? (
          <View style={styles.albumError}>
            <Text style={styles.loading}>{t("相册加载失败")}</Text>
            <Button mode="text" onPress={() => void albums.refetch()}>
              {t("重试")}
            </Button>
          </View>
        ) : (albums.data?.length ?? 0) === 0 ? (
          <Text style={styles.loading}>{t("暂无相册，去「管理」中新建或上传照片")}</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.albumRow}>
            {albums.data?.map((a) => (
              <TouchableOpacity
                key={a.dir}
                style={styles.albumCard}
                onPress={() => router.push({ pathname: "/album/[name]", params: { name: a.dir } })}
              >
                <DeviceImage
                  url={a.cover ? api.imageUrl(a.cover.name) : ""}
                  style={styles.albumCover}
                  variant="thumb"
                  scope={current.sn}
                />
                <Text style={styles.albumName} numberOfLines={1}>
                  {resolveAlbumName(names.data, current.sn, a.dir)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </ScrollView>
      <Modal
        visible={zoomed && !!d?.image}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomed(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setZoomed(false)}
          style={styles.zoomBackdrop}
        >
          <View
            style={styles.zoomStage}
            onLayout={(e) =>
              setZoomBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
            }
          >
            {shownDeg !== 0 && zoomBox.w > 0 ? (
              <View
                style={{
                  width: shownDeg % 180 === 0 ? zoomBox.w : zoomBox.h,
                  height: shownDeg % 180 === 0 ? zoomBox.h : zoomBox.w,
                  transform: [{ rotate: `${-shownDeg}deg` }],
                }}
              >
                <DeviceImage
                  url={d?.image ? api.imageUrl(d.image) : ""}
                  style={styles.coverFill}
                  contentFit="contain"
                />
              </View>
            ) : (
              <DeviceImage
                url={d?.image ? api.imageUrl(d.image) : ""}
                style={styles.coverFill}
                contentFit="contain"
              />
            )}
          </View>
          <View
            style={{
              position: "absolute",
              bottom: insets.bottom + 12,
              left: 0,
              right: 0,
              alignItems: "center",
            }}
          >
            <Text style={styles.zoomHint}>{t("轻点屏幕关闭")}</Text>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  center: { alignItems: "center", justifyContent: "center" },
  offline: { backgroundColor: "#FEF3C7", paddingVertical: 6, paddingHorizontal: 16, alignItems: "center" },
  offlineText: { color: "#92400E", fontSize: 12, textAlign: "center" },
  wifiWarn: {
    flexDirection: "row",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: "#FDF3DC",
    borderWidth: 1,
    borderColor: "#F2E0B8",
  },
  wifiWarnIcon: { marginTop: 1 },
  wifiWarnBody: { flex: 1 },
  wifiWarnTitle: { color: "#8A5A17", fontSize: 13.5, fontWeight: "800" },
  wifiWarnText: { color: "#8A5A17", fontSize: 12, lineHeight: 17, marginTop: 3 },
  wifiWarnAction: { color: palette.primary, fontSize: 13, fontWeight: "700", marginTop: 8 },
  scroll: { padding: 16, paddingBottom: 112 },
  header: { flexDirection: "row", alignItems: "center", marginBottom: 16 },
  deviceName: { color: palette.text, fontWeight: "800" },
  deviceSub: { color: palette.textSecondary, marginTop: 4 },
  deviceSubWarn: { color: palette.danger },
  switchBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.divider,
  },
  switchText: { color: palette.textSecondary, fontSize: 12 },
  cover: { width: "100%", height: 320, borderRadius: 16, backgroundColor: palette.divider },
  coverCenter: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  coverFill: { width: "100%", height: "100%" },
  landscapeBadge: {
    position: "absolute",
    top: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#F6EFE4",
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  landscapeBadgeText: { color: palette.text, fontSize: 12, fontWeight: "600" },
  zoomBackdrop: { flex: 1, backgroundColor: "#000" },
  zoomStage: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomHint: { color: "#FFFFFFAA", fontSize: 12 },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 24,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.divider,
  },
  placeholderText: { color: palette.textSecondary, fontSize: 14, textAlign: "center" },
  placeholderRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 4 },
  placeholderBtn: { borderRadius: 20 },
  sectionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 24,
    marginBottom: 12,
  },
  sectionTitle: { color: palette.text, fontWeight: "800" },
  manage: { color: palette.textSecondary },
  albumRow: { flexGrow: 0, flexDirection: "row" },
  albumCard: { marginRight: 12, width: 120 },
  albumCover: { width: 120, height: 120, borderRadius: 12, backgroundColor: palette.divider },
  albumSkeleton: {
    width: 120,
    height: 120,
    borderRadius: 12,
    marginRight: 12,
    backgroundColor: palette.divider,
  },
  albumError: { alignItems: "center" },
  albumName: { color: palette.textSecondary, textAlign: "center", marginTop: 8, fontSize: 13 },
  loading: { color: palette.textSecondary, paddingVertical: 24, textAlign: "center" },
});
