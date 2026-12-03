import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, HelperText, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../src/i18n";
import { ImeTextInput } from "../src/components/ImeTextInput";
import { palette } from "../src/theme";
import { describeAiError, fetchServiceInfo, type AiServiceInfo } from "../src/ai/imageApi";
import { getApiBase, getApiBaseOverride, setApiBase } from "../src/store/aiSettings";

const CARD_BG = "#FBF8F2";
const CARD_BORDER = "#EFE8DC";
const PLACEHOLDER = "#B8B0A6";

export default function AiSettings() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const [draft, setDraft] = useState(getApiBaseOverride);
  const [info, setInfo] = useState<AiServiceInfo | null>(null);
  const [probing, setProbing] = useState(true);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const probe = useCallback(() => {
    setProbing(true);
    setProbeError(null);
    fetchServiceInfo()
      .then(setInfo)
      .catch((e) => {
        const described = describeAiError(e);
        setProbeError(t(described.key, { msg: described.msg ?? "" }));
      })
      .finally(() => setProbing(false));
  }, [t]);

  useEffect(probe, [probe]);

  const save = async () => {
    await setApiBase(draft);
    setNotice(t("服务地址已保存"));
    probe();
  };

  const reset = async () => {
    setDraft("");
    await setApiBase("");
    setNotice(t("已恢复默认地址"));
    probe();
  };

  const builtIn = getApiBase();

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{
        paddingTop: insets.top + 16,
        paddingBottom: 40,
        paddingHorizontal: 20,
      }}
    >
      <View style={styles.headerRow}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={palette.text} />
        </Pressable>
        <Text style={styles.title}>{t("AI 服务设置")}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>{t("服务状态")}</Text>
        {probing ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={styles.statusValue}>{t("正在读取服务状态…")}</Text>
          </View>
        ) : info?.ready ? (
          <>
            <View style={styles.statusRow}>
              <Ionicons name="checkmark-circle" size={18} color={palette.accent} />
              <Text style={[styles.statusValue, styles.statusOk]}>{t("服务正常")}</Text>
            </View>
            <Text style={styles.statusLine}>{t("出图模型：{model}", { model: info.model })}</Text>
            <Text style={styles.statusLine}>
              {info.quota.reason === "NO_DEVICE"
                ? t("配对相框后即可使用 AI 创意")
                : t("剩余 {n} 次（免费 {free} + 充值 {paid}）", {
                    n: info.quota.remaining,
                    free: info.quota.freeRemaining,
                    paid: info.quota.paidRemaining,
                  })}
            </Text>
          </>
        ) : (
          <View style={styles.statusRow}>
            <Ionicons name="alert-circle" size={18} color={palette.danger} />
            <Text style={[styles.statusValue, styles.statusBad]}>
              {probeError ?? t("AI 服务未就绪，请联系开发者")}
            </Text>
          </View>
        )}
        <View style={styles.btnRow}>
          <Button
            mode="outlined"
            textColor={palette.primary}
            disabled={probing}
            onPress={probe}
            style={styles.btn}
          >
            {t("重试")}
          </Button>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>{t("服务地址（可选）")}</Text>
        <View style={styles.inputRow}>
          <ImeTextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={builtIn || t("未配置")}
            placeholderTextColor={PLACEHOLDER}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
          />
        </View>
        <HelperText type="info" visible>
          {t("仅在需要连到自建或测试服务器时填写；留空使用安装包内置地址。")}
        </HelperText>
        <View style={styles.btnRow}>
          <Button
            mode="contained"
            buttonColor={palette.primary}
            textColor="#FFFFFF"
            disabled={draft.trim().length === 0}
            onPress={save}
            style={styles.btn}
          >
            {t("保存")}
          </Button>
          <Button
            mode="outlined"
            textColor={palette.textSecondary}
            disabled={!getApiBaseOverride() && !draft}
            onPress={reset}
            style={styles.btn}
          >
            {t("恢复默认地址")}
          </Button>
        </View>
      </View>

      <Text style={styles.modelNote}>
        {t("AI 创意按相框序列号计费，每台相框赠送 {n} 次，用完可联系客服充值。描述与参考图会发送到我们的服务器用于出图。", {
          n: info?.quota.limit ?? 10,
        })}
      </Text>

      <Portal>
        <Dialog visible={!!notice} onDismiss={() => setNotice(null)}>
          <Dialog.Content>
            <Text style={styles.dialogText}>{notice ?? ""}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setNotice(null)}>{t("知道了")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 20 },
  back: { marginLeft: -8 },
  title: { color: palette.text, fontSize: 26, fontWeight: "800", flex: 1 },
  card: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
  },
  label: { color: palette.text, fontSize: 15, fontWeight: "700", marginBottom: 10 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusValue: { color: palette.text, fontSize: 14, flexShrink: 1 },
  statusOk: { color: palette.accent, fontWeight: "600" },
  statusBad: { color: palette.danger, fontWeight: "600" },
  statusLine: { color: palette.textSecondary, fontSize: 13, marginTop: 8 },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  input: { flex: 1, height: 48, fontSize: 15, color: palette.text },
  btnRow: { flexDirection: "row", gap: 12, marginTop: 12 },
  btn: { flex: 1, borderRadius: 24 },
  modelNote: { color: palette.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 4 },
  dialogText: { color: palette.text, fontSize: 14, lineHeight: 22 },
});
