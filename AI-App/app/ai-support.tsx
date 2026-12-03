import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Button, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { ImeTextInput } from "../src/components/ImeTextInput";
import { useT } from "../src/i18n";
import { palette } from "../src/theme";
import { getCurrentSn } from "../src/store/devices";
import { describeAiError, fetchServiceInfo, type AiQuota } from "../src/ai/imageApi";
import {
  fetchSupportThread,
  hasSupportThread,
  sendSupportMessage,
  type SupportThread,
} from "../src/ai/supportApi";

const CARD_BG = "#FBF8F2";
const CARD_BORDER = "#EFE8DC";
const PLACEHOLDER = "#B8B0A6";

/** The server sends ISO timestamps; a bubble only has room for minute precision. */
function shownAt(stamp: string) {
  const when = new Date(stamp);
  if (Number.isNaN(when.getTime())) return stamp;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
}

export default function AiSupport() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const [sn, setSn] = useState<string | null>(null);
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const paired = await getCurrentSn();
    setSn(paired);
    try {
      const [info, existing] = await Promise.all([
        fetchServiceInfo(),
        (await hasSupportThread()) ? fetchSupportThread() : Promise.resolve(null),
      ]);
      setQuota(info.quota);
      setThread(existing);
    } catch (e) {
      const described = describeAiError(e);
      setError(t(described.key, { msg: described.msg ?? "" }));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const next = await sendSupportMessage(text);
      setThread(next);
      setDraft("");
      const info = await fetchServiceInfo();
      setQuota(info.quota);
    } catch (e) {
      const described = describeAiError(e);
      setError(t(described.key, { msg: described.msg ?? "" }));
    } finally {
      setSending(false);
    }
  };

  const copySn = async () => {
    if (!sn) return;
    await Clipboard.setStringAsync(sn);
    setCopied(true);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScreenHeader
        title={t("联系客服充值")}
        right={
          <Pressable onPress={() => void refresh()} hitSlop={8} style={styles.headerRight}>
            <Ionicons name="refresh" size={20} color={palette.text} />
          </Pressable>
        }
      />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t("设备序列号")}</Text>
            {sn ? (
              <View style={styles.snRow}>
                <Text style={styles.sn} selectable>
                  {sn}
                </Text>
                <Pressable onPress={() => void copySn()} hitSlop={8}>
                  <Text style={styles.copyText}>{copied ? t("已复制") : t("复制")}</Text>
                </Pressable>
              </View>
            ) : (
              <Text style={styles.muted}>{t("请先在「设备管理」配对相框")}</Text>
            )}

            {quota ? (
              <Text style={styles.quotaLine}>
                {t("剩余 {n} 次（免费 {free} + 充值 {paid}）", {
                  n: quota.remaining,
                  free: quota.freeRemaining,
                  paid: quota.paidRemaining,
                })}
              </Text>
            ) : null}
            {loading ? <ActivityIndicator size="small" color={palette.accent} style={{ marginTop: 8 }} /> : null}
          </View>

          <Text style={styles.notice}>
            {t("充值由人工处理：把序列号和付款截图发给客服，客服确认后在后台为你加次数，回到本页下拉刷新即可看到。")}
          </Text>

          {thread && thread.messages.length > 0 ? (
            <View style={styles.thread}>
              {thread.messages.map((message) => (
                <View
                  key={message.id}
                  style={[styles.bubble, message.author === "USER" ? styles.bubbleMe : styles.bubbleStaff]}
                >
                  <Text style={[styles.bubbleText, message.author === "USER" ? styles.bubbleTextMe : null]}>
                    {message.content}
                  </Text>
                  <Text style={[styles.bubbleMeta, message.author === "USER" ? styles.bubbleMetaMe : null]}>
                    {message.author === "USER" ? t("我") : t("客服")} · {shownAt(message.createdAt)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.empty}>{t("还没有对话，把情况写在下面发给我们。")}</Text>
          )}

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>

        <View style={[styles.composer, { paddingBottom: insets.bottom + 12 }]}>
          <ImeTextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder={t("描述你的问题或想充值的次数")}
            placeholderTextColor={PLACEHOLDER}
            multiline
            maxLength={1000}
          />
          <Button mode="contained" onPress={() => void send()} disabled={!draft.trim() || sending || !sn}>
            {sending ? t("发送中…") : t("发送")}
          </Button>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  headerRight: { padding: 4 },
  card: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 20,
    padding: 16,
  },
  cardLabel: { color: palette.textSecondary, fontSize: 12, marginBottom: 6 },
  snRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  sn: { flex: 1, color: palette.text, fontSize: 13, fontFamily: "monospace" },
  copyText: { color: palette.accent, fontSize: 13, fontWeight: "600" },
  quotaLine: { color: palette.textSecondary, fontSize: 12, marginTop: 10 },
  muted: { color: palette.textSecondary, fontSize: 13 },
  notice: { color: palette.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 14 },
  thread: { marginTop: 16, gap: 10 },
  bubble: { maxWidth: "86%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleMe: { alignSelf: "flex-end", backgroundColor: palette.accent },
  bubbleStaff: { alignSelf: "flex-start", backgroundColor: CARD_BG, borderWidth: 1, borderColor: CARD_BORDER },
  bubbleText: { color: palette.text, fontSize: 14, lineHeight: 20 },
  bubbleTextMe: { color: "#FFFFFF" },
  bubbleMeta: { color: palette.textSecondary, fontSize: 11, marginTop: 4 },
  bubbleMetaMe: { color: "rgba(255,255,255,0.75)" },
  empty: { color: palette.textSecondary, fontSize: 13, marginTop: 20, textAlign: "center" },
  error: { color: palette.danger, fontSize: 13, marginTop: 14 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: CARD_BORDER,
    backgroundColor: palette.background,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    minHeight: 44,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    color: palette.text,
    fontSize: 14,
    backgroundColor: CARD_BG,
  },
});
