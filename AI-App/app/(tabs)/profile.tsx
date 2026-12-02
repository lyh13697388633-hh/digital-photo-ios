import React, { useState } from "react";
import { ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import axios from "axios";
import { Button, Dialog, HelperText, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import Constants from "expo-constants";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDevices } from "../../src/providers/DeviceProvider";
import { useI18n } from "../../src/i18n";
import { LANGUAGES } from "../../src/utils/constants";
import { palette } from "../../src/theme";

const CARD_BG = "#FAF5ED";
const CARD_BORDER = "#EDE2D3";
const VALUE_COLOR = "#6B7280";

function Row({
  icon,
  title,
  value,
  onPress,
  last,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  value?: string;
  onPress?: () => void;
  last?: boolean;
}) {
  return (
    <TouchableOpacity
      style={[styles.row, !last && styles.rowDivider]}
      activeOpacity={0.7}
      onPress={onPress}
      disabled={!onPress}
    >
      <Ionicons name={icon} size={22} color={palette.text} style={styles.rowIcon} />
      <Text style={styles.rowTitle}>{title}</Text>
      <View style={styles.rowRight}>
        {value ? (
          <Text style={styles.rowValue} numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        <Ionicons name="chevron-forward" size={18} color={palette.textSecondary} />
      </View>
    </TouchableOpacity>
  );
}

/**
 * /restore wipes the card and then drops Wi-Fi and Bluetooth, so its reply usually
 * dies with the link and a timeout says nothing about the outcome. Ask the network
 * instead: a frame that reset leaves the LAN, one that refused keeps answering.
 */
async function frameLeftTheLan(ip: string): Promise<boolean> {
  if (!ip) return false;
  let misses = 0;
  for (let i = 0; i < 8 && misses < 3; i++) {
    const alive = await axios
      .get(`http://${ip}/deviceInfo`, { timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    misses = alive ? 0 : misses + 1;
    if (misses < 3) await new Promise((r) => setTimeout(r, 3000));
  }
  return misses >= 3;
}

export default function Profile() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, language, setLanguage } = useI18n();
  const { devices, current, api, remove } = useDevices();
  const queryClient = useQueryClient();
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const languageLabel = LANGUAGES.find((l) => l.code === language)?.label ?? "简体中文";

  const clearCache = async () => {
    await Image.clearDiskCache();
    await Image.clearMemoryCache();
    queryClient.clear();
    setCacheCleared(true);
    setTimeout(() => setCacheCleared(false), 2000);
  };

  const factoryReset = async () => {
    if (!api || !current) return;
    setResetting(true);
    setResetError(null);
    const { sn, ip } = current;
    let replyFailure: string | null = null;
    try {
      await api.restore();
    } catch (e) {
      replyFailure = (e as Error).message;
      console.warn(`[reset] /restore 未正常返回: ${replyFailure}`);
    }
    if (await frameLeftTheLan(ip)) {
      await remove(sn).catch(() => undefined);
      queryClient.clear();
      setResetOpen(false);
      setResetDone(true);
    } else {
      setResetError(
        replyFailure
          ? t("恢复出厂设置失败：{msg}", { msg: replyFailure })
          : t("相框仍在线，恢复出厂设置没有生效"),
      );
    }
    setResetting(false);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: 112, paddingHorizontal: 16 }}
    >
      <Text style={styles.title}>{t("我的")}</Text>
      <Text style={styles.subtitle}>{t("管理相框与个人设置")}</Text>

      <View style={styles.group}>
        <Row
          icon="images-outline"
          title={t("设备管理")}
          value={t("{n} 台", { n: devices.length })}
          onPress={() => router.push("/devices")}
        />
        <Row
          icon="globe-outline"
          title={t("语言设置")}
          value={languageLabel}
          onPress={() => setLanguageOpen(true)}
        />
        <Row
          icon="brush-outline"
          title={t("清除缓存")}
          value={cacheCleared ? t("已清除") : t("清理")}
          onPress={clearCache}
        />
        <Row
          icon="shield-checkmark-outline"
          title={t("隐私保护政策")}
          onPress={() => setPrivacyOpen(true)}
        />
        <Row
          icon="chatbubble-ellipses-outline"
          title={t("反馈与建议")}
          onPress={() => setFeedbackOpen(true)}
          last
        />
      </View>

      {current && api ? (
        <Button
          mode="outlined"
          icon="refresh"
          textColor={palette.danger}
          style={styles.resetBtn}
          contentStyle={styles.resetContent}
          onPress={() => {
            setResetError(null);
            setResetOpen(true);
          }}
        >
          {t("恢复出厂设置")}
        </Button>
      ) : null}

      <Text style={styles.version}>{t("版本 {v}", { v: Constants.expoConfig?.version ?? "1.0.0" })}</Text>

      <Portal>
        <Dialog visible={privacyOpen} onDismiss={() => setPrivacyOpen(false)}>
          <Dialog.Title>{t("隐私保护政策")}</Dialog.Title>
          <Dialog.Content>
            <Text>
              {t("本 App 通过局域网管理你的相框，照片与设备信息保存在相框与本机；使用 AI 创意时，你填写的描述与所选参考图会发送到我们的服务器用于生成图片。")}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setPrivacyOpen(false)}>{t("我知道了")}</Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={feedbackOpen} onDismiss={() => setFeedbackOpen(false)}>
          <Dialog.Title>{t("反馈与建议")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("请通过产品包装或说明书上的联系方式向我们反馈问题与建议。")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setFeedbackOpen(false)}>{t("关闭")}</Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={languageOpen} onDismiss={() => setLanguageOpen(false)}>
          <Dialog.Title>{t("语言设置")}</Dialog.Title>
          <Dialog.Content>
            <ScrollView style={styles.langList}>
              {LANGUAGES.map((item) => (
                <TouchableOpacity
                  key={item.code}
                  style={styles.langRow}
                  activeOpacity={0.7}
                  onPress={() => {
                    setLanguage(item.code);
                    setLanguageOpen(false);
                  }}
                >
                  <Text style={styles.langText}>{item.label}</Text>
                  {language === item.code ? (
                    <Ionicons name="checkmark" size={20} color={palette.primary} />
                  ) : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setLanguageOpen(false)}>{t("取消")}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog
          visible={resetOpen}
          onDismiss={() => {
            if (!resetting) {
              setResetOpen(false);
              setResetError(null);
            }
          }}
        >
          <Dialog.Title>{t("恢复出厂设置？")}</Dialog.Title>
          <Dialog.Content>
            <Text>
              {t("将清空「{name}」内的全部照片和播放列表，并重置 Wi-Fi 与蓝牙。相框会断开连接并从本机移除，之后需要重新配网，此操作无法撤销。", {
                name: current?.name ?? t("当前相框"),
              })}
            </Text>
            {resetError ? <HelperText type="error">{resetError}</HelperText> : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              onPress={() => {
                setResetOpen(false);
                setResetError(null);
              }}
              disabled={resetting}
            >
              {t("取消")}
            </Button>
            <Button onPress={factoryReset} loading={resetting} textColor={palette.danger}>
              {t("确认恢复")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={resetDone} onDismiss={() => setResetDone(false)}>
          <Dialog.Title>{t("已恢复出厂设置")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("相框内的照片、播放列表、Wi-Fi 和蓝牙已重置，设备已从本机移除。请重新搜索并配网。")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setResetDone(false)}>{t("稍后")}</Button>
            <Button
              onPress={() => {
                setResetDone(false);
                router.push("/onboarding");
              }}
              textColor={palette.primary}
            >
              {t("去添加设备")}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  title: { color: palette.text, fontSize: 30, fontWeight: "800", paddingHorizontal: 4 },
  subtitle: { color: VALUE_COLOR, marginTop: 6, marginBottom: 20, paddingHorizontal: 4 },
  group: {
    backgroundColor: CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    overflow: "hidden",
  },
  row: { flexDirection: "row", alignItems: "center", minHeight: 60, paddingHorizontal: 16 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: CARD_BORDER },
  rowIcon: { marginRight: 12 },
  rowTitle: { flex: 1, color: palette.text, fontSize: 16 },
  rowRight: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, marginLeft: 8 },
  rowValue: { color: VALUE_COLOR, fontSize: 14, flexShrink: 1 },
  resetBtn: { borderRadius: 28, borderColor: palette.danger, marginTop: 24 },
  resetContent: { height: 52 },
  version: { textAlign: "center", color: palette.textSecondary, fontSize: 12, marginTop: 32 },
  langList: { maxHeight: 380 },
  langRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#F0EAE1",
  },
  langText: { color: palette.text, fontSize: 15 },
});
