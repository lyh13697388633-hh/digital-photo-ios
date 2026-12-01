import React, { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, HelperText, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../src/i18n";
import { ImeTextInput } from "../src/components/ImeTextInput";
import { palette } from "../src/theme";
import { clearApiKey, DEFAULT_HOST, getApiHost, maskKey, setApiKey, setApiHost, useApiKey } from "../src/store/aiSettings";
import { IMAGE_MODEL } from "../src/ai/dashscope";

const CARD_BG = "#FBF8F2";
const CARD_BORDER = "#EFE8DC";
const KEY_URL = "https://help.aliyun.com/zh/model-studio/get-api-key";

export default function AiSettings() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const apiKey = useApiKey();
  const [draft, setDraft] = useState("");
  const [initialHost] = useState(() => (getApiHost() === DEFAULT_HOST ? "" : getApiHost()));
  const [hostDraft, setHostDraft] = useState(initialHost);
  const [visible, setVisible] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const canSave = draft.trim().length > 0 || hostDraft !== initialHost;

  const save = async () => {
    if (!canSave) return;
    if (draft.trim()) await setApiKey(draft.trim());
    await setApiHost(hostDraft);
    setDraft("");
    setNotice(t("Key 已保存"));
  };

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
        <Text style={styles.label}>{t("阿里云百炼 API Key")}</Text>
        <View style={styles.inputRow}>
          <ImeTextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={apiKey ? maskKey(apiKey) : t("输入 sk- 开头的 Key")}
            placeholderTextColor="#B8B0A6"
            secureTextEntry={!visible}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <Pressable onPress={() => setVisible((v) => !v)} hitSlop={8}>
            <Ionicons
              name={visible ? "eye-off-outline" : "eye-outline"}
              size={20}
              color={palette.textSecondary}
            />
          </Pressable>
        </View>
        <HelperText type="info" visible>
          {t("API Key 仅保存在本机，用于直连阿里云百炼；不会上传到任何服务器。")}
        </HelperText>

        <Text style={styles.label}>{t("服务地址（可选）")}</Text>
        <View style={styles.inputRow}>
          <ImeTextInput
            value={hostDraft}
            onChangeText={setHostDraft}
            placeholder={DEFAULT_HOST}
            placeholderTextColor="#B8B0A6"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
        </View>
        <HelperText type="info" visible>
          {t("业务空间 Key 需填控制台给出的 apiHost 域名；留空使用默认地址。")}
        </HelperText>

        <View style={styles.btnRow}>
          <Button
            mode="contained"
            buttonColor={palette.primary}
            textColor="#FFFFFF"
            disabled={!canSave}
            onPress={save}
            style={styles.btn}
          >
            {t("保存 Key")}
          </Button>
          <Button
            mode="outlined"
            textColor={palette.danger}
            disabled={!apiKey}
            onPress={() => setConfirmClear(true)}
            style={styles.btn}
          >
            {t("清除 Key")}
          </Button>
        </View>

        <Pressable onPress={() => void Linking.openURL(KEY_URL)} hitSlop={8}>
          <Text style={styles.link}>{t("去百炼控制台获取 Key")}</Text>
        </Pressable>
      </View>

      <Text style={styles.modelNote}>
        {t("出图模型：{image}。生成按张计费，请留意百炼账户余额。", { image: IMAGE_MODEL })}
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

        <Dialog visible={confirmClear} onDismiss={() => setConfirmClear(false)}>
          <Dialog.Title>{t("清除 Key")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>{t("清除后 AI 创意将无法生成，直到重新填写 Key。")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConfirmClear(false)}>{t("取消")}</Button>
            <Button
              textColor={palette.danger}
              onPress={() => {
                void clearApiKey().then(() => {
                  setConfirmClear(false);
                  setNotice(t("Key 已清除"));
                });
              }}
            >
              {t("清除 Key")}
            </Button>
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
  },
  label: { color: palette.text, fontSize: 15, fontWeight: "700", marginBottom: 10 },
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
  btnRow: { flexDirection: "row", gap: 12, marginTop: 8 },
  btn: { flex: 1, borderRadius: 24 },
  link: { color: palette.primary, fontSize: 14, marginTop: 14 },
  modelNote: { color: palette.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 16 },
  dialogText: { color: palette.text, fontSize: 14, lineHeight: 22 },
});