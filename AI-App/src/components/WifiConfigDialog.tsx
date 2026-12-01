import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useT } from "../i18n";
import { ImeTextInput } from "./ImeTextInput";
import { palette } from "../theme";

export interface WifiNetwork {
  s: string;
  /** RSSI in dBm; null when the source does not report signal strength. */
  r: number | null;
  /** True for the network the phone itself is currently connected to. */
  phone?: boolean;
  /** True for the network the frame reports it is already connected to. */
  current?: boolean;
  /** True for a network a bound frame joined before, read back from local records. */
  known?: boolean;
}

const CARD_BG = "#FDF9F3";
const FIELD_BG = "#F7F1E7";
const FIELD_BORDER = "#EDE2D3";
const PLACEHOLDER = "#B8B0A6";

export function WifiConfigDialog({
  visible,
  deviceName,
  submitting,
  scanning,
  networks,
  error,
  progress,
  connected,
  locationOff,
  onScan,
  onUseConnected,
  onConfirm,
  onDismiss,
}: {
  visible: boolean;
  deviceName?: string;
  submitting: boolean;
  scanning: boolean;
  networks: WifiNetwork[];
  error: string | null;
  /** Live status while the frame joins the network and waits for a lease. */
  progress?: string | null;
  /** Network the frame already reports as joined. */
  connected?: { ssid: string; ip: string } | null;
  locationOff?: boolean;
  onScan: () => void;
  onUseConnected?: () => void;
  onConfirm: (ssid: string, pwd: string) => void;
  onDismiss: () => void;
}) {
  const [ssid, setSsid] = useState("");
  const [pwd, setPwd] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [manual, setManual] = useState(false);
  /** Expanding once per open keeps a list the user collapsed from popping back. */
  const autoExpanded = useRef(false);
  const t = useT();

  useEffect(() => {
    if (!visible) {
      autoExpanded.current = false;
      return;
    }
    setSsid("");
    setPwd("");
    setShowPwd(false);
    setListOpen(false);
    setManual(false);
    onScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Only the frame's own network is pre-filled: the phone may sit on a 5 GHz SSID the
  // frame cannot join, and connWiFi tears down the frame's working link.
  useEffect(() => {
    if (!visible || manual) return;
    const cur = networks.find((n) => n.current);
    if (cur) setSsid((prev) => prev || cur.s);
  }, [visible, networks, manual]);

  /**
   * On iOS the frame's scan is the only list there is, and a collapsed picker on a
   * phone that cannot list networks at all reads as "this app has no Wi-Fi list".
   */
  useEffect(() => {
    if (!visible || manual || scanning || autoExpanded.current) return;
    if (Platform.OS === "android") return;
    if (!networks.some((n) => !n.known)) return;
    autoExpanded.current = true;
    setListOpen(true);
  }, [visible, networks, manual, scanning]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.iconCircle}>
              <Ionicons name="wifi" size={20} color={palette.primary} />
            </View>
            <View style={styles.headerText}>
              <Text style={styles.title}>{t("连接 Wi-Fi")}</Text>
              <Text style={styles.subtitle}>
                {deviceName ? t("为{device}选择网络", { device: deviceName }) : t("为相框选择网络")}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onDismiss}
              hitSlop={8}
            >
              <Ionicons name="close" size={18} color={palette.text} />
            </TouchableOpacity>
          </View>

          {connected ? (
            <View style={styles.connectedBox}>
              <Ionicons name="checkmark-circle" size={18} color={palette.primary} />
              <View style={styles.connectedBody}>
                <Text style={styles.connectedText} numberOfLines={1}>
                  {t("相框已连上「{ssid}」· {ip}", {
                    ssid: connected.ssid || connected.ip,
                    ip: connected.ip,
                  })}
                </Text>
                {onUseConnected ? (
                  <TouchableOpacity onPress={onUseConnected} hitSlop={8}>
                    <Text style={styles.connectedAction}>{t("直接完成配对")}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}

          <View style={styles.labelRow}>
            <Text style={styles.label}>{t("选择 Wi-Fi")}</Text>
            <TouchableOpacity
              onPress={() => {
                setManual((m) => !m);
                setListOpen(false);
              }}
              hitSlop={6}
            >
              <Text style={styles.manualLink}>{manual ? t("从列表选择") : t("手动输入")}</Text>
            </TouchableOpacity>
          </View>

          {manual ? (
            <View style={styles.field}>
              <Ionicons name="wifi-outline" size={18} color={palette.textSecondary} />
              <ImeTextInput
                value={ssid}
                onChangeText={setSsid}
                placeholder={t("输入 Wi-Fi 名称")}
                placeholderTextColor={PLACEHOLDER}
                style={styles.input}
                autoCapitalize="none"
                editable={!submitting}
                autoFocus
              />
            </View>
          ) : (
            <TouchableOpacity
              style={styles.field}
              activeOpacity={0.7}
              onPress={() => setListOpen((o) => !o)}
              disabled={submitting}
            >
              <Ionicons name="wifi-outline" size={18} color={palette.textSecondary} />
              <Text
                style={[styles.fieldText, !ssid && styles.placeholder]}
                numberOfLines={1}
              >
                {ssid || (scanning ? t("正在扫描附近网络…") : t("选择网络"))}
              </Text>
              {scanning ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : (
                <Ionicons
                  name={listOpen ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={palette.textSecondary}
                />
              )}
            </TouchableOpacity>
          )}

          {!manual && listOpen ? (
            <View style={styles.netList}>
              <ScrollView style={styles.netScroll} nestedScrollEnabled>
                {networks.length > 0 ? (
                  networks.map((n) => (
                    <TouchableOpacity
                      key={n.s}
                      style={styles.netRow}
                      activeOpacity={0.7}
                      onPress={() => {
                        setSsid(n.s);
                        setListOpen(false);
                      }}
                    >
                      <Text style={styles.netName} numberOfLines={1}>
                        {n.s}
                      </Text>
                      {n.current || n.phone || n.known ? (
                        <View style={styles.phonePill}>
                          <Text style={styles.phonePillText}>
                            {n.current
                              ? t("设备当前")
                              : n.phone
                                ? t("手机在用")
                                : "相框用过"}
                          </Text>
                        </View>
                      ) : null}
                      {typeof n.r === "number" ? (
                        <Text style={styles.netRssi}>{n.r} dBm</Text>
                      ) : null}
                      {ssid === n.s ? (
                        <Ionicons name="checkmark" size={18} color={palette.primary} />
                      ) : null}
                    </TouchableOpacity>
                  ))
                ) : (
                  <TouchableOpacity
                    style={styles.netRow}
                    onPress={() => {
                      setManual(true);
                      setListOpen(false);
                    }}
                  >
                    <Text style={styles.netEmpty}>
                      {scanning
                        ? t("扫描中…")
                        : Platform.OS === "android"
                          ? t("未发现网络，开启手机定位可重扫，或点此手动输入")
                          : t("相框没有返回扫描结果，可以直接手动输入 Wi-Fi 名称")}
                    </Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            </View>
          ) : null}

          {!manual && locationOff ? (
            <View style={styles.locRow}>
              <Ionicons name="location-outline" size={15} color={palette.accent} />
              <Text style={styles.locHint}>
                {t("手机定位未开启，读不到系统 Wi-Fi 列表；开启定位后")}
              </Text>
              <TouchableOpacity onPress={onScan} hitSlop={6}>
                <Text style={styles.locRescan}>{t("重新扫描")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* On iOS the frame is the only list source, so a scan dispatched while it
              was still rebooting needs a way to be asked again. */}
          {!manual &&
          !scanning &&
          Platform.OS !== "android" &&
          !networks.some((n) => !n.known) ? (
            <View style={styles.locRow}>
              <Ionicons name="refresh-outline" size={15} color={palette.textSecondary} />
              <Text style={styles.locHint}>相框刚被唤醒时可能还在启动，稍后可</Text>
              <TouchableOpacity onPress={onScan} hitSlop={6}>
                <Text style={styles.locRescan}>{t("重新扫描")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <Text style={[styles.label, styles.labelGap]}>{t("Wi-Fi 密码")}</Text>
          <View style={styles.field}>
            <Ionicons name="lock-closed-outline" size={18} color={palette.textSecondary} />
            <ImeTextInput
              value={pwd}
              onChangeText={setPwd}
              secureTextEntry={!showPwd}
              placeholder={t("请输入密码")}
              placeholderTextColor={PLACEHOLDER}
              style={styles.input}
              autoCapitalize="none"
              editable={!submitting}
            />
            <TouchableOpacity onPress={() => setShowPwd((v) => !v)} hitSlop={8}>
              <Ionicons
                name={showPwd ? "eye-off-outline" : "eye-outline"}
                size={20}
                color={palette.textSecondary}
              />
            </TouchableOpacity>
          </View>

          {progress && !error ? (
            <View style={styles.progressRow}>
              <ActivityIndicator size="small" color={palette.primary} />
              <Text style={styles.progressText}>{progress}</Text>
            </View>
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable
            style={[
              styles.confirm,
              (!ssid.trim() || submitting) && styles.confirmDisabled,
            ]}
            onPress={() => onConfirm(ssid.trim(), pwd)}
            disabled={!ssid.trim() || submitting}
          >
            <Text style={styles.confirmText}>
              {submitting ? t("等待相框连接…") : t("确定")}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(32,36,43,0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: CARD_BG,
    borderRadius: 28,
    padding: 20,
  },
  header: { flexDirection: "row", alignItems: "center", marginBottom: 20 },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: palette.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  headerText: { flex: 1 },
  title: { color: palette.text, fontSize: 20, fontWeight: "800" },
  subtitle: { color: palette.textSecondary, fontSize: 13, marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#F2EAE0",
    alignItems: "center",
    justifyContent: "center",
  },
  label: { color: palette.text, fontSize: 13 },
  connectedBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: palette.primarySoft,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  connectedBody: { flex: 1 },
  connectedText: { color: palette.primary, fontSize: 13 },
  connectedAction: {
    color: palette.primary,
    fontSize: 13,
    fontWeight: "700",
    marginTop: 4,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  labelGap: { marginTop: 16, marginBottom: 8 },
  manualLink: { color: palette.primary, fontSize: 13 },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: FIELD_BG,
    borderWidth: 1,
    borderColor: FIELD_BORDER,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 52,
  },
  fieldText: { flex: 1, color: palette.text, fontSize: 16 },
  placeholder: { color: PLACEHOLDER },
  input: { flex: 1, color: palette.text, fontSize: 16, paddingVertical: 12 },
  netList: {
    backgroundColor: FIELD_BG,
    borderWidth: 1,
    borderColor: FIELD_BORDER,
    borderRadius: 14,
    marginTop: 8,
    overflow: "hidden",
  },
  netScroll: { maxHeight: 176 },
  netRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: "#F0E9DE",
  },
  netName: { flex: 1, color: palette.text, fontSize: 15 },
  phonePill: {
    backgroundColor: palette.primarySoft,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  phonePillText: { color: palette.primary, fontSize: 11 },
  netRssi: { color: palette.textSecondary, fontSize: 12 },
  locRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  locHint: { flex: 1, color: palette.textSecondary, fontSize: 12, lineHeight: 17 },
  locRescan: { color: palette.primary, fontSize: 12, fontWeight: "600" },
  netEmpty: { color: palette.textSecondary, fontSize: 14 },
  progressRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  progressText: { flex: 1, color: palette.textSecondary, fontSize: 13, lineHeight: 18 },
  error: { color: palette.danger, fontSize: 13, marginTop: 10, lineHeight: 19 },
  confirm: {
    marginTop: 24,
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: palette.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  confirmDisabled: { opacity: 0.45 },
  confirmText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700", textAlign: "center" },
});
