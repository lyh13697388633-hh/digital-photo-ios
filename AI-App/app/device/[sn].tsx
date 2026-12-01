import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Switch, TextInput as NativeTextInput, TouchableOpacity, View } from "react-native";
import { Button, Dialog, HelperText, Portal, Snackbar, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../../src/components/ScreenHeader";
import { bleClient } from "../../src/ble/client";
import { useDeviceInfo } from "../../src/hooks/useDeviceData";
import { useDevices } from "../../src/providers/DeviceProvider";
import { MAX_IDLE_OPTIONS, SLEEP_OPTIONS } from "../../src/utils/constants";
import { t, useT } from "../../src/i18n";
import type { MessageKey } from "../../src/i18n/zh";
import { palette } from "../../src/theme";

const CARD_BG = "#FAF5ED";
const CARD_BORDER = "#EDE2D3";
const PLACEHOLDER_COLOR = "#B8B0A6";
const VALUE_COLOR = "#6B7280";

const byteLength = (s: string) => new TextEncoder().encode(s).length;

const durationLabel = (sec: number) => {
  if (sec < 3600) return t("{n} 分钟", { n: Math.round(sec / 60) });
  if (sec % 86400 === 0) return t("{n} 天", { n: sec / 86400 });
  if (sec % 3600 === 0) return t("{n} 小时", { n: sec / 3600 });
  return t("{n} 分钟", { n: Math.round(sec / 60) });
};
const idleLabel = (sec: number) => (sec === -1 ? t("永不") : durationLabel(sec));
const sleepLabel = (sec: number) => {
  const option = SLEEP_OPTIONS.find((o) => o.sec === sec);
  return option ? t(option.label) : durationLabel(sec);
};

const GB = 1024 ** 3;
const fmtGB = (bytes: number) => `${(bytes / GB).toFixed(2)} GB`;
const abbreviateSn = (sn: string) => (sn.length > 12 ? `${sn.slice(0, 6)}…${sn.slice(-4)}` : sn);

const PLAY_MODE_LABELS: Record<number, MessageKey> = {
  0: "单张图片",
  2: "轮播播放",
};

const DOT_ON = "#34A853";
const DOT_OFF = "#C9C2B6";

const NETWORK_DOT: Record<string, string> = {
  online: DOT_ON,
  waking: palette.accent,
  reconnecting: palette.accent,
};

function SettingRow({
  icon,
  label,
  value,
  onPress,
  last,
  right,
  showChevron,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value?: string;
  onPress?: () => void;
  last?: boolean;
  right?: React.ReactNode;
  showChevron?: boolean;
}) {
  const chevronVisible = showChevron ?? !!onPress;
  return (
    <TouchableOpacity
      style={[styles.row, !last && styles.rowDivider]}
      activeOpacity={0.7}
      onPress={onPress}
      disabled={!onPress}
    >
      <Ionicons name={icon} size={22} color={palette.text} style={styles.rowIcon} />
      <Text style={styles.rowLabel}>{label}</Text>
      {right ?? (
        <View style={styles.rowRight}>
          <Text style={styles.rowValue} numberOfLines={1}>
            {value}
          </Text>
          {chevronVisible ? (
            <Ionicons name="chevron-forward" size={18} color={palette.textSecondary} />
          ) : null}
        </View>
      )}
    </TouchableOpacity>
  );
}

function OptionRow({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={styles.option} activeOpacity={0.7} onPress={onPress}>
      <Text style={styles.optionText} numberOfLines={2}>
        {label}
      </Text>
      {active ? <Ionicons name="checkmark" size={20} color={palette.primary} /> : null}
    </TouchableOpacity>
  );
}

export default function DeviceSettings() {
  useT();
  const { sn } = useLocalSearchParams<{ sn: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { devices, current, api, connection, setCurrent, upsert, remove } = useDevices();
  const info = useDeviceInfo();

  const [name, setName] = useState("");
  const [nameDialog, setNameDialog] = useState(false);
  const [sleepDialog, setSleepDialog] = useState(false);
  const [idleDialog, setIdleDialog] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [unbindOpen, setUnbindOpen] = useState(false);
  const [showFullSn, setShowFullSn] = useState(false);
  const [bleOn, setBleOn] = useState(false);

  useEffect(() => {
    let alive = true;
    bleClient.status().then((s) => {
      if (alive) setBleOn(s === "on");
    });
    const off = bleClient.onStatusChange((s) => setBleOn(s === "on"));
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    if (sn && devices.some((d) => d.sn === sn) && current?.sn !== sn) setCurrent(sn);
  }, [sn, current?.sn, devices, setCurrent]);

  useEffect(() => {
    // A deviceInfo poll lands every 15–30s; re-seeding the draft while the dialog is
    // open would rewrite the field and jump the byte-limit warning under the user.
    if (nameDialog) return;
    setName(info.data?.name ?? current?.name ?? "");
  }, [nameDialog, info.data?.name, current?.name]);

  const record = devices.find((d) => d.sn === sn) ?? current;

  const saveName = async () => {
    if (!api || !record) return;
    const value = name.trim();
    if (!value) return;
    setSavingName(true);
    setNameError(null);
    try {
      await api.settings({ name: value });
      await upsert({ sn: record.sn, name: value, lastSeen: Date.now() });
      await queryClient.invalidateQueries({ queryKey: ["deviceInfo", record.sn] });
      setNameDialog(false);
    } catch (e) {
      setNameError(t("保存失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setSavingName(false);
    }
  };

  const setSleep = async (sec: number) => {
    if (!api || !record) return;
    setSleepDialog(false);
    setBusy("sleep");
    try {
      await api.settings({ sleep_duration: sec });
      await queryClient.invalidateQueries({ queryKey: ["deviceInfo", record.sn] });
    } catch (e) {
      setError(t("设置休眠时间失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const setIdle = async (sec: number) => {
    if (!api || !record) return;
    setIdleDialog(false);
    setBusy("idle");
    try {
      await api.settings({ max_idle: sec });
      await queryClient.invalidateQueries({ queryKey: ["deviceInfo", record.sn] });
    } catch (e) {
      setError(t("设置空闲时间失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const toggleBeep = async (on: boolean) => {
    if (!api || !record) return;
    setBusy("beep");
    try {
      await api.settings({ beep_on: on });
      await upsert({ sn: record.sn, beepOn: on, lastSeen: Date.now() });
    } catch (e) {
      setError(t("设置提示音失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const unbind = async () => {
    setUnbindOpen(false);
    await remove(record!.sn);
    router.replace(devices.length > 1 ? "/(tabs)" : "/onboarding");
  };

  if (!record || !api) {
    return (
      <View style={styles.container}>
        <ScreenHeader title={t("设备设置")} />
        <Text style={styles.missing}>{t("设备不存在或不可达")}</Text>
      </View>
    );
  }

  const nameTooLong = byteLength(name) > 10;
  const sleepValue = info.data?.sleep_duration;
  const idleValue = info.data?.max_idle;
  const totalSize = info.data?.total_size ?? 0;
  const freeSize = info.data?.free_size;
  const usedPct =
    totalSize > 0 && freeSize !== undefined
      ? Math.min(100, Math.max(0, ((totalSize - freeSize) / totalSize) * 100))
      : null;
  const playModeKey =
    info.data?.play_type !== undefined ? PLAY_MODE_LABELS[info.data.play_type] : undefined;
  const playMode = playModeKey ? t(playModeKey) : "-";

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <ScreenHeader title={t("设备设置")} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.deviceCard}>
          <Text style={styles.deviceName}>{info.data?.name ?? record.name}</Text>
          <View style={styles.deviceMeta}>
            <View style={styles.metaItem}>
              <View
                style={[styles.statusDot, { backgroundColor: bleOn ? DOT_ON : DOT_OFF }]}
              />
              <Text style={styles.metaText}>{t("蓝牙")}</Text>
            </View>
            <View style={styles.metaItem}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: NETWORK_DOT[connection] ?? DOT_OFF },
                ]}
              />
              <Text style={styles.metaText}>{t("网络")}</Text>
            </View>
            <View style={styles.metaSep} />
            <Text style={styles.metaText}>
              {t("电量 {n}%", { n: info.data?.battery ?? record.battery })}
            </Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>{t("基础")}</Text>
        <View style={styles.group}>
          <SettingRow
            icon="pencil-outline"
            label={t("设备名称")}
            value={info.data?.name ?? record.name}
            onPress={() => {
              setName(info.data?.name ?? record.name);
              setNameError(null);
              setNameDialog(true);
            }}
          />
          <SettingRow
            icon="moon-outline"
            label={t("休眠时间")}
            value={sleepValue !== undefined ? sleepLabel(sleepValue) : "-"}
            onPress={() => setSleepDialog(true)}
            last
          />
        </View>

        <Text style={[styles.sectionTitle, styles.sectionGap]}>{t("节能与提示")}</Text>
        <View style={styles.group}>
          <SettingRow
            icon="time-outline"
            label={t("最大空闲时间")}
            value={idleValue !== undefined ? idleLabel(idleValue) : "-"}
            onPress={() => setIdleDialog(true)}
          />
          <SettingRow
            icon="volume-medium-outline"
            label={t("唤醒提示音")}
            last
            right={
              <Switch
                value={record.beepOn ?? info.data?.beep_on ?? false}
                onValueChange={toggleBeep}
                disabled={busy === "beep"}
                trackColor={{ false: "#E5DED3", true: palette.primary }}
                thumbColor="#FFFFFF"
              />
            }
          />
        </View>
        <Text style={styles.hint}>{t("空闲超时后设备会断开 HTTP 通道，App 会自动保活与唤醒")}</Text>

        <Text style={[styles.sectionTitle, styles.sectionGap]}>{t("网络")}</Text>
        <View style={styles.group}>
          <SettingRow
            icon="wifi-outline"
            label="Wi-Fi"
            value={info.data?.sta_ssid || record.lastSsid || t("未连接")}
            onPress={() => router.push({ pathname: "/scan", params: { sn: record.sn } })}
            last
          />
        </View>
        <Text style={styles.hint}>{t("点开即可通过蓝牙直接切换相框网络，无需重新搜索配对")}</Text>

        <Text style={[styles.sectionTitle, styles.sectionGap]}>{t("设备信息")}</Text>
        <View style={styles.group}>
          <SettingRow
            icon="server-outline"
            label={t("可用空间")}
            value={
              freeSize !== undefined && totalSize > 0
                ? `${fmtGB(freeSize)} / ${fmtGB(totalSize)}`
                : "-"
            }
          />
          {usedPct !== null && (
            <View style={styles.spaceBlock}>
              <View style={styles.spaceTrack}>
                <View style={[styles.spaceFill, { width: `${Math.max(usedPct, 1)}%` }]} />
              </View>
              <Text style={styles.spaceNote}>{t("已用 {pct}%", { pct: usedPct.toFixed(1) })}</Text>
            </View>
          )}
          <SettingRow icon="images-outline" label={t("播放模式")} value={playMode} />
          <SettingRow icon="location-outline" label="IP" value={info.data?.sta_ip || "-"} />
          <SettingRow
            icon="barcode-outline"
            label={t("序列号")}
            value={showFullSn ? record.sn : abbreviateSn(record.sn)}
            onPress={() => setShowFullSn((v) => !v)}
            showChevron={false}
          />
          <SettingRow
            icon="resize-outline"
            label={t("分辨率")}
            value={info.data ? `${info.data.width} × ${info.data.height}` : "-"}
            last
          />
        </View>

        <Button
          mode="outlined"
          textColor={palette.danger}
          style={styles.unbindBtn}
          contentStyle={styles.unbindContent}
          onPress={() => setUnbindOpen(true)}
        >
          {t("解除绑定")}
        </Button>

        <Text style={styles.version}>{t("固件版本 {v}", { v: info.data?.version ?? record.version })}</Text>
      </ScrollView>

      <Portal>
        <Dialog visible={nameDialog} onDismiss={() => setNameDialog(false)}>
          <Dialog.Title>{t("设备名称")}</Dialog.Title>
          <Dialog.Content>
            {/* Uncontrolled on purpose: a `value` prop is written back into the field
                while an IME is still composing, which commits the pinyin buffer in
                front of the hanzi it stands for — and then trips the byte limit. */}
            <NativeTextInput
              key={String(nameDialog)}
              defaultValue={name}
              onChangeText={setName}
              onEndEditing={(e) => setName(e.nativeEvent.text ?? "")}
              placeholder={t("设备名称")}
              placeholderTextColor={PLACEHOLDER_COLOR}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="done"
              style={[styles.nameInput, nameTooLong && styles.nameInputError]}
            />
            {nameTooLong || nameError ? (
              <HelperText type="error" visible>
                {nameTooLong
                  ? t("名称最长 10 字节（约 5 个汉字 / 10 个英文字符）")
                  : nameError}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setNameDialog(false)}>{t("取消")}</Button>
            <Button
              onPress={saveName}
              loading={savingName}
              disabled={nameTooLong || !name.trim()}
              textColor={palette.primary}
            >
              {t("保存")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={sleepDialog} onDismiss={() => setSleepDialog(false)}>
          <Dialog.Title>{t("休眠时间")}</Dialog.Title>
          <Dialog.Content>
            {sleepValue !== undefined &&
            !SLEEP_OPTIONS.some((o) => o.sec === sleepValue) ? (
              <OptionRow
                label={t("当前：{label}", { label: sleepLabel(sleepValue) })}
                active
                onPress={() => setSleep(sleepValue)}
              />
            ) : null}
            {SLEEP_OPTIONS.map(({ sec, label }) => (
              <OptionRow
                key={sec}
                label={t(label)}
                active={sleepValue === sec}
                onPress={() => setSleep(sec)}
              />
            ))}
          </Dialog.Content>
        </Dialog>

        <Dialog visible={idleDialog} onDismiss={() => setIdleDialog(false)}>
          <Dialog.Title>{t("最大空闲时间")}</Dialog.Title>
          <Dialog.Content>
            {MAX_IDLE_OPTIONS.map((sec) => (
              <OptionRow
                key={sec}
                label={idleLabel(sec)}
                active={idleValue === sec}
                onPress={() => setIdle(sec)}
              />
            ))}
          </Dialog.Content>
        </Dialog>

        <Dialog visible={unbindOpen} onDismiss={() => setUnbindOpen(false)}>
          <Dialog.Title>{t("解除绑定？")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("仅从本机移除该设备，不会清除相框内照片。")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setUnbindOpen(false)}>{t("取消")}</Button>
            <Button onPress={unbind} textColor={palette.danger}>
              {t("解除绑定")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Snackbar visible={!!error} onDismiss={() => setError(null)} duration={4000}>
          {error ?? ""}
        </Snackbar>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  missing: { textAlign: "center", color: palette.textSecondary, marginTop: 40 },
  scroll: { padding: 16, paddingBottom: 32 },
  deviceCard: {
    backgroundColor: CARD_BG,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 20,
    marginBottom: 20,
  },
  deviceName: { fontSize: 22, fontWeight: "800", color: palette.text },
  deviceMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", marginTop: 10, gap: 12, rowGap: 6 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  metaSep: { width: 1, height: 12, backgroundColor: CARD_BORDER },
  metaText: { color: VALUE_COLOR, fontSize: 14 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  spaceBlock: { paddingHorizontal: 16, paddingLeft: 50, paddingBottom: 14 },
  spaceTrack: { height: 4, borderRadius: 2, backgroundColor: CARD_BORDER, overflow: "hidden" },
  spaceFill: { height: 4, borderRadius: 2, backgroundColor: palette.primary },
  spaceNote: { color: palette.textSecondary, fontSize: 11, marginTop: 6 },
  sectionTitle: { color: palette.text, fontWeight: "800", fontSize: 15, marginLeft: 4, marginBottom: 8 },
  sectionGap: { marginTop: 20 },
  group: {
    backgroundColor: CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    overflow: "hidden",
  },
  row: { flexDirection: "row", alignItems: "center", minHeight: 58, paddingHorizontal: 16 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: CARD_BORDER },
  rowIcon: { marginRight: 12 },
  rowLabel: { flex: 1, color: palette.text, fontSize: 15 },
  rowRight: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, marginLeft: 8 },
  rowValue: { color: VALUE_COLOR, fontSize: 14, flexShrink: 1, textAlign: "right" },
  hint: { color: palette.textSecondary, fontSize: 12, marginTop: 8, marginLeft: 4 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#F0EAE1",
  },
  optionText: { color: palette.text, fontSize: 15, flexShrink: 1, marginRight: 8 },
  unbindBtn: { borderRadius: 28, borderColor: palette.danger, marginTop: 24 },
  unbindContent: { height: 52 },
  version: { textAlign: "center", color: palette.textSecondary, marginTop: 24, fontSize: 12 },
  nameInput: {
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
    fontSize: 16,
    color: palette.text,
    backgroundColor: CARD_BG,
  },
  nameInputError: { borderColor: palette.danger },
});
