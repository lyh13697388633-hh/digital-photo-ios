import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Button, Dialog, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../../src/i18n";
import { ImeTextInput } from "../../src/components/ImeTextInput";
import { palette } from "../../src/theme";
import { fetchServiceInfo, type AiQuota } from "../../src/ai/imageApi";
import { grantAiConsent, hasAiConsent } from "../../src/store/aiSettings";
import { useAiWorks } from "../../src/store/aiWorks";
import { STAGE_KEYS, useGeneration } from "../../src/ai/useGeneration";

const STYLES = ["真实摄影", "温馨插画", "水彩"] as const;

const CARD_BG = "#FBF8F2";
const CARD_BORDER = "#EFE8DC";
const CHIP_BG = "#FAF7F1";
const CHIP_BORDER = "#E9E2D6";
const PLACEHOLDER = "#B8B0A6";

export default function AiCreative() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const works = useAiWorks();
  const { stage, error, quota: lastQuota, run, clearError } = useGeneration();
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<(typeof STYLES)[number]>(STYLES[0]);
  const [refUri, setRefUri] = useState<string | null>(null);
  const [inputHint, setInputHint] = useState(false);
  const [serviceQuota, setServiceQuota] = useState<AiQuota | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchServiceInfo()
      .then((info) => alive && setServiceQuota(info.quota))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const recent = works.slice(0, 2);
  const quota = lastQuota ?? serviceQuota;
  const configError = error?.key === "AI 服务未就绪，请联系开发者";
  const needPairing = error?.key === "请先配对中国大陆版相框";
  const needRecharge = error?.key === "AI 创意次数已用完，联系客服充值";

  const pickReference = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
    });
    if (!result.canceled && result.assets[0]) setRefUri(result.assets[0].uri);
  };

  const submit = async () => {
    setInputHint(false);
    const work = await run({ idea: prompt.trim(), style, refUri });
    if (work) setPrompt("");
  };

  const generate = async () => {
    if (stage) return;
    if (!prompt.trim()) {
      setInputHint(true);
      return;
    }
    if (!hasAiConsent()) {
      setConsentOpen(true);
      return;
    }
    await submit();
  };

  const agree = async () => {
    await grantAiConsent();
    setConsentOpen(false);
    await submit();
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{
        paddingTop: insets.top + 20,
        paddingBottom: 112,
        paddingHorizontal: 20,
      }}
    >
      <Text style={styles.title}>{t("AI 创意")}</Text>
      <Text style={styles.subtitle}>{t("用一句话，生成新的画面")}</Text>

      <View style={styles.card}>
        <ImeTextInput
          value={prompt}
          onChangeText={(v) => {
            setPrompt(v);
            if (inputHint) setInputHint(false);
          }}
          multiline
          editable={!stage}
          placeholder={`${t("描述你想要的画面")}，\n${t("例如：清晨的湖面，薄雾和暖阳")}`}
          placeholderTextColor={PLACEHOLDER}
          style={styles.input}
        />
        {inputHint ? <Text style={styles.inputHint}>{t("先写一句画面描述")}</Text> : null}

        <View style={styles.refRow}>
          <Pressable style={[styles.refChip, !refUri && styles.refChipEmpty]} onPress={pickReference}>
            {refUri ? (
              <Image source={{ uri: refUri }} style={styles.refImage} />
            ) : (
              <View style={styles.refEmptyIcon}>
                <Ionicons name="image-outline" size={22} color={PLACEHOLDER} />
              </View>
            )}
            <Text style={styles.refLabel}>{refUri ? t("参考图") : t("添加参考图")}</Text>
            {refUri ? (
              <Pressable
                style={styles.refRemove}
                hitSlop={8}
                onPress={() => setRefUri(null)}
                accessibilityLabel={t("移除参考图")}
              >
                <Ionicons name="close-circle" size={18} color={palette.textSecondary} />
              </Pressable>
            ) : null}
          </Pressable>
        </View>
        {refUri ? <Text style={styles.refHint}>{t("参考图已添加，将按图生图重绘")}</Text> : null}

        <View style={styles.styleRow}>
          {STYLES.map((s) => {
            const active = style === s;
            return (
              <Pressable
                key={s}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setStyle(s)}
              >
                <Text
                  style={[styles.chipText, active && styles.chipTextActive]}
                  numberOfLines={2}
                >
                  {t(s)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable style={styles.generate} onPress={generate} disabled={!!stage}>
          {stage ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="sparkles" size={20} color="#FFFFFF" />
          )}
          <Text style={styles.generateText} numberOfLines={2}>
            {stage ? t(STAGE_KEYS[stage]) : t("生成图片")}
          </Text>
        </Pressable>

        {quota ? (
          <Text style={styles.quotaHint}>
            {quota.reason === "NO_DEVICE"
              ? t("配对相框后即可使用 AI 创意")
              : t("剩余 {n} 次（免费 {free} + 充值 {paid}）", {
                  n: quota.remaining,
                  free: quota.freeRemaining,
                  paid: quota.paidRemaining,
                })}
          </Text>
        ) : null}
        {quota && quota.reason === "EXHAUSTED" ? (
          <Pressable style={styles.supportLink} onPress={() => router.push("/ai-support")}>
            <Text style={styles.supportText}>{t("联系客服充值")}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>{t("最近生成")}</Text>
        <Pressable onPress={() => router.push("/ai-history")} hitSlop={8}>
          <Text style={styles.sectionLink}>{t("查看全部")}</Text>
        </Pressable>
      </View>

      {recent.length === 0 ? (
        <Text style={styles.emptyHint}>{t("还没有生成记录，写一句话开始创作")}</Text>
      ) : (
        <View style={styles.grid}>
          {recent.map((w) => (
            <Pressable key={w.id} style={styles.gridItem} onPress={() => router.push(`/ai-result?id=${w.id}`)}>
              <Image source={{ uri: w.uri }} style={styles.workImage} />
            </Pressable>
          ))}
        </View>
      )}

      <Portal>
        <Dialog visible={consentOpen} onDismiss={() => setConsentOpen(false)}>
          <Dialog.Title>{t("AI 创作须知")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>
              {t("生成图片时，你填写的描述与所选参考图会发送到我们的服务器，并交给大模型服务商用于出图。成图先保存在本机，只有你主动保存才会写入相框。")}
            </Text>
            <Text style={[styles.dialogText, styles.dialogGap]}>
              {t("不得用于生成违法违规或侵犯他人权益的内容。每台相框赠送 {n} 次，用完可联系客服充值。", {
                n: quota?.limit ?? 10,
              })}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConsentOpen(false)}>{t("取消")}</Button>
            <Button textColor={palette.accent} onPress={agree}>
              {t("同意并开始创作")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={!!error} onDismiss={clearError}>
          <Dialog.Title>{t("生成失败")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>{error ? t(error.key, { msg: error.msg ?? "" }) : ""}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={clearError}>{t("知道了")}</Button>
            {configError ? (
              <Button
                textColor={palette.accent}
                onPress={() => {
                  clearError();
                  router.push("/ai-settings");
                }}
              >
                {t("去设置")}
              </Button>
            ) : null}
            {needPairing ? (
              <Button
                textColor={palette.accent}
                onPress={() => {
                  clearError();
                  router.push("/devices");
                }}
              >
                {t("去配对")}
              </Button>
            ) : null}
            {needRecharge ? (
              <Button
                textColor={palette.accent}
                onPress={() => {
                  clearError();
                  router.push("/ai-support");
                }}
              >
                {t("联系客服充值")}
              </Button>
            ) : null}
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  title: { color: palette.text, fontSize: 34, fontWeight: "800" },
  subtitle: { color: palette.textSecondary, fontSize: 15, marginTop: 6, marginBottom: 20 },
  card: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 24,
    padding: 20,
  },
  input: {
    minHeight: 96,
    fontSize: 16,
    color: palette.text,
    textAlignVertical: "top",
    padding: 0,
  },
  inputHint: { color: palette.danger, fontSize: 13, marginTop: 6 },
  refRow: { flexDirection: "row", marginTop: 4 },
  refChip: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 6,
    alignItems: "center",
  },
  refChipEmpty: {
    backgroundColor: CHIP_BG,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: CHIP_BORDER,
  },
  refEmptyIcon: { width: 76, height: 64, alignItems: "center", justifyContent: "center" },
  refImage: { width: 76, height: 64, borderRadius: 10 },
  refLabel: { color: palette.textSecondary, fontSize: 11, marginTop: 4 },
  refRemove: { position: "absolute", top: -6, right: -6 },
  refHint: { color: palette.textSecondary, fontSize: 12, marginTop: 8 },
  styleRow: { flexDirection: "row", gap: 10, marginTop: 16 },
  chip: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: CHIP_BG,
    borderWidth: 1,
    borderColor: CHIP_BORDER,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: "#FDF7EF", borderColor: palette.accent, borderWidth: 1.5 },
  chipText: { color: "#8A8578", fontSize: 14, textAlign: "center" },
  chipTextActive: { color: palette.accent, fontWeight: "600" },
  generate: {
    marginTop: 18,
    minHeight: 58,
    borderRadius: 29,
    backgroundColor: palette.accent,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  generateText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700", flexShrink: 1, textAlign: "center" },
  quotaHint: { color: palette.textSecondary, fontSize: 12, textAlign: "center", marginTop: 10 },
  supportLink: { alignSelf: "center", marginTop: 4, paddingVertical: 6, paddingHorizontal: 10 },
  supportText: { color: palette.accent, fontSize: 13, fontWeight: "600" },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 28,
    marginBottom: 14,
  },
  sectionTitle: { color: palette.text, fontSize: 18, fontWeight: "800", flexShrink: 1 },
  sectionLink: { color: palette.textSecondary, fontSize: 14, marginLeft: 12 },
  emptyHint: { color: palette.textSecondary, fontSize: 14 },
  grid: { flexDirection: "row", gap: 16 },
  gridItem: { flex: 1 },
  workImage: { width: "100%", height: 152, borderRadius: 14, resizeMode: "cover" },
  dialogText: { color: palette.text, fontSize: 14, lineHeight: 22 },
  dialogGap: { marginTop: 12 },
});