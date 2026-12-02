import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../src/i18n";
import type { MessageKey } from "../src/i18n/zh";
import { palette } from "../src/theme";
import { ImeTextInput } from "../src/components/ImeTextInput";
import { submitReport, type ReportReason } from "../src/ai/imageApi";
import { useDevices } from "../src/providers/DeviceProvider";
import { AI_ALBUM_DIR } from "../src/device/api";
import { resolveAlbumName, useAlbumNames, useAlbums } from "../src/hooks/useDeviceData";
import { useAiWorks } from "../src/store/aiWorks";
import { fitToScreen } from "../src/utils/imageFit";

const CARD_BG = "#FBF8F2";
const CARD_BORDER = "#EFE8DC";

type SaveStage = "connect" | "check" | "fit" | "upload";

/** Codes travel to the server; only the labels are localized. */
const REPORT_REASONS: { code: ReportReason; label: MessageKey }[] = [
  { code: "ILLEGAL", label: "违法违规内容" },
  { code: "RIGHTS", label: "侵犯我的权益" },
  { code: "OTHER", label: "其他问题" },
];

export default function AiResult() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const works = useAiWorks();
  const work = works.find((w) => w.id === id);
  const { api, current, refreshConnection } = useDevices();
  const albums = useAlbums();
  const names = useAlbumNames();

  const [selected, setSelected] = useState<string>(AI_ALBUM_DIR);
  const [saving, setSaving] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [noDevice, setNoDevice] = useState(false);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [duplicateNames, setDuplicateNames] = useState<string | null>(null);
  const [saveStage, setSaveStage] = useState<SaveStage>("connect");
  const [uploadTarget, setUploadTarget] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason | null>(null);
  const [reportComment, setReportComment] = useState("");
  const [reportState, setReportState] = useState<"idle" | "sending" | "done" | "error">("idle");

  const closeReport = () => {
    setReportOpen(false);
    if (reportState === "sending") return;
    setReportState("idle");
    setReportReason(null);
    setReportComment("");
  };

  useEffect(() => {
    if (!api || !current) return;
    api
      .ensureGallery(AI_ALBUM_DIR)
      .then(() => queryClient.invalidateQueries({ queryKey: ["albums", current.sn] }))
      .catch(() => undefined);
  }, [api, current?.sn, queryClient]);

  useEffect(() => {
    if (!saving) return;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [saving]);

  if (!work) {
    return (
      <View style={[styles.container, styles.missing, { paddingTop: insets.top + 20 }]}>
        <Text style={styles.emptyHint}>{t("记录不存在或已清理")}</Text>
        <Button mode="outlined" textColor={palette.primary} onPress={() => router.back()}>
          {t("返回")}
        </Button>
      </View>
    );
  }

  const copyPrompt = async () => {
    await Clipboard.setStringAsync(work.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const sendReport = async () => {
    if (!reportReason || reportState === "sending") return;
    setReportState("sending");
    try {
      await submitReport({
        workId: work.id,
        reason: reportReason,
        comment: reportComment.trim() || undefined,
        model: work.model,
      });
      setReportState("done");
    } catch {
      setReportState("error");
    }
  };

  const save = async () => {
    if (saving) return;
    if (!api || !current) {
      setNoDevice(true);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      setSaveStage("connect");
      await refreshConnection();
      setSaveStage("check");
      await api.ensureGallery(selected);
      const fileName = `ai_${work.id}.jpg`;
      const images = await api.gallery(selected);
      if (images.some((img) => (img.name.split("/").pop() || img.name) === fileName)) {
        setDuplicateNames(resolveAlbumName(names.data, current.sn, selected));
        return;
      }
      setSaveStage("fit");
      const fitted = await fitToScreen(work.uri, "cover");
      const file = { uri: fitted, name: fileName, size: 0 };
      const albumName = resolveAlbumName(names.data, current.sn, selected);
      setSaveStage("upload");
      setUploadTarget(albumName);
      await api.uploadImages(selected, [file]);
      void queryClient.invalidateQueries({ queryKey: ["gallery", current.sn, selected] });
      // Success must not wait for the album-list refetch: the serial frame
      // would keep the button on "uploading" for seconds after the write is done.
      void queryClient.invalidateQueries({ queryKey: ["albums", current.sn] });
      setSavedTo(albumName);
    } catch (e) {
      setSaveError(t("保存失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setSaving(false);
      setUploadTarget(null);
    }
  };

  const stageText =
    saveStage === "connect"
      ? t("正在连接相框…")
      : saveStage === "check"
        ? t("检查相册…")
        : saveStage === "fit"
          ? t("处理图片…")
          : uploadTarget
            ? t("上传到「{name}」…", { name: uploadTarget })
            : t("上传中");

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
        <Text style={styles.title}>{t("AI 创意")}</Text>
      </View>

      <Image source={{ uri: work.uri }} style={styles.workImage} contentFit="cover" />
      <Text style={styles.caption}>
        {`「${work.title} · ${t(work.style as MessageKey)}」`}
      </Text>
      <Pressable
        onPress={() => {
          setCopied(false);
          setPromptOpen(true);
        }}
        hitSlop={8}
        style={styles.promptLinkRow}
      >
        <Text style={styles.promptLink}>
          {t(work.mode === "i2i" ? "图生图" : "文生图")} · {t("查看提示词")}
        </Text>
      </Pressable>

      <Pressable onPress={() => setReportOpen(true)} hitSlop={8} style={styles.reportRow}>
        <Ionicons name="flag-outline" size={15} color={palette.textSecondary} />
        <Text style={styles.reportLink}>{t("举报此图片")}</Text>
      </Pressable>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>{t("保存到相册")}</Text>
        <Text style={styles.sectionLink} numberOfLines={1}>
          {resolveAlbumName(names.data, current?.sn ?? "", selected)}
        </Text>
      </View>

      {albums.isLoading ? (
        <ActivityIndicator color={palette.primary} style={styles.albumLoading} />
      ) : (albums.data ?? []).length === 0 ? (
        <Text style={styles.emptyHint}>{t("暂无相册，请先在「管理」中新建")}</Text>
      ) : (
        <View style={styles.albumGrid}>
          {[...(albums.data ?? [])]
            .sort((a, b) =>
              a.dir === AI_ALBUM_DIR ? -1 : b.dir === AI_ALBUM_DIR ? 1 : 0,
            )
            .map((a) => {
            const active = selected === a.dir;
            return (
              <Pressable
                key={a.dir}
                style={[styles.albumCard, active && styles.albumCardActive]}
                onPress={() => setSelected(a.dir)}
              >
                {a.cover ? (
                  <Image source={{ uri: api?.imageUrl(a.cover.name) }} style={styles.albumCover} />
                ) : (
                  <View style={[styles.albumCover, styles.albumCoverEmpty]} />
                )}
                <View style={styles.albumMeta}>
                  <Text style={styles.albumName} numberOfLines={1}>
                    {resolveAlbumName(names.data, current?.sn ?? "", a.dir)}
                  </Text>
                  <Text style={styles.albumCount}>{t("{n} 张", { n: a.count })}</Text>
                </View>
                {active ? (
                  <Ionicons name="checkmark-circle" size={20} color={palette.accent} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={styles.actionRow}>
        <Pressable style={styles.saveBtn} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
          <Text style={styles.saveText} numberOfLines={1}>
            {saving ? stageText : t("保存到相册")}
          </Text>
        </Pressable>
      </View>
      {saving ? (
        <Text style={[styles.saveHint, elapsed >= 10 && styles.saveHintSlow]}>
          {elapsed >= 10
            ? t("相框写入较慢，已等待 {n} 秒，请保持界面打开", { n: elapsed })
            : t("已等待 {n} 秒", { n: elapsed })}
        </Text>
      ) : null}

      <Portal>
        <Dialog visible={reportOpen} onDismiss={closeReport}>
          <Dialog.Title>{t("举报此图片")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.fieldLabel}>{t("举报原因")}</Text>
            <View style={styles.reasonRow}>
              {REPORT_REASONS.map((r) => {
                const active = reportReason === r.code;
                return (
                  <Pressable
                    key={r.code}
                    style={[styles.reasonChip, active && styles.reasonChipActive]}
                    onPress={() => {
                      setReportReason(r.code);
                      if (reportState !== "sending") setReportState("idle");
                    }}
                  >
                    <Text style={[styles.reasonText, active && styles.reasonTextActive]}>
                      {t(r.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <ImeTextInput
              value={reportComment}
              onChangeText={(v) => {
                setReportComment(v);
                if (reportState === "error") setReportState("idle");
              }}
              placeholder={t("补充说明（可选）")}
              placeholderTextColor="#B8B0A6"
              multiline
              maxLength={200}
              style={styles.reportInput}
            />
            {reportState === "done" ? (
              <Text style={styles.reportDone}>{t("已提交举报，我们会尽快核查处理。")}</Text>
            ) : null}
            {reportState === "error" ? (
              <Text style={styles.reportError}>{t("举报提交失败，请稍后再试")}</Text>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={closeReport}>{t("关闭")}</Button>
            <Button
              textColor={palette.accent}
              disabled={!reportReason || reportState === "sending" || reportState === "done"}
              onPress={sendReport}
            >
              {t("提交举报")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={promptOpen} onDismiss={() => setPromptOpen(false)}>
          <Dialog.Title>{t("提示词")}</Dialog.Title>
          <Dialog.Content>
            <ScrollView style={styles.promptScroll}>
              <Text style={styles.dialogText}>{work.prompt}</Text>
            </ScrollView>
          </Dialog.Content>
          <Dialog.Actions>
            <Button icon={copied ? "check" : "content-copy"} onPress={copyPrompt}>
              {copied ? t("已复制") : t("复制")}
            </Button>
            <Button onPress={() => setPromptOpen(false)}>{t("关闭")}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={noDevice} onDismiss={() => setNoDevice(false)}>
          <Dialog.Title>{t("先连接相框才能保存")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>{t("相框离线，请先在首页唤醒")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setNoDevice(false)}>{t("知道了")}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={savedTo !== null} onDismiss={() => setSavedTo(null)}>
          <Dialog.Title>{t("保存到相册")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>
              {t("已保存到「{name}」", { name: savedTo ?? "" })}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSavedTo(null)}>{t("知道了")}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={duplicateNames !== null} onDismiss={() => setDuplicateNames(null)}>
          <Dialog.Title>{t("不能重复添加")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>
              {t("相册「{names}」中已存在这张图片，不能重复添加。", { names: duplicateNames ?? "" })}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDuplicateNames(null)}>{t("知道了")}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={!!saveError} onDismiss={() => setSaveError(null)}>
          <Dialog.Title>{t("保存失败")}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>{saveError ?? ""}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSaveError(null)}>{t("知道了")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  missing: { alignItems: "center", justifyContent: "center", gap: 16, paddingHorizontal: 20 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 20 },
  back: { marginLeft: -8 },
  title: { color: palette.text, fontSize: 26, fontWeight: "800", flex: 1 },
  workImage: { width: "100%", height: 320, borderRadius: 16, backgroundColor: CARD_BG },
  caption: { color: palette.textSecondary, fontSize: 14, textAlign: "center", marginTop: 12 },
  promptLinkRow: { alignItems: "center", marginTop: 8 },
  promptLink: { color: palette.primary, fontSize: 13 },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 24,
    marginBottom: 14,
  },
  sectionTitle: { color: palette.text, fontSize: 18, fontWeight: "800" },
  sectionLink: { color: palette.textSecondary, fontSize: 14, flexShrink: 1, marginLeft: 12 },
  albumLoading: { marginVertical: 24 },
  emptyHint: { color: palette.textSecondary, fontSize: 14 },
  albumGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  albumCard: {
    width: "48%",
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 14,
    padding: 10,
  },
  albumCardActive: { backgroundColor: "#FDF7EF", borderColor: palette.accent, borderWidth: 1.5 },
  albumCover: { width: 44, height: 44, borderRadius: 8 },
  albumCoverEmpty: { backgroundColor: CARD_BORDER },
  albumMeta: { flex: 1 },
  albumName: { color: palette.text, fontSize: 15, fontWeight: "700" },
  albumCount: { color: palette.textSecondary, fontSize: 12, marginTop: 2 },
  actionRow: { flexDirection: "row", gap: 12, marginTop: 24 },
  saveBtn: {
    flex: 1,
    height: 54,
    borderRadius: 27,
    backgroundColor: palette.accent,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  saveText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700", flexShrink: 1, textAlign: "center" },
  saveHint: { color: palette.textSecondary, fontSize: 13, textAlign: "center", marginTop: 10 },
  saveHintSlow: { color: palette.accent },
  promptScroll: { maxHeight: 320 },
  dialogText: { color: palette.text, fontSize: 14, lineHeight: 22 },
  reportRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginTop: 6,
  },
  reportLink: { color: palette.textSecondary, fontSize: 12 },
  fieldLabel: { color: palette.text, fontSize: 14, fontWeight: "700", marginBottom: 10 },
  reasonRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  reasonChip: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  reasonChipActive: { borderColor: palette.accent, backgroundColor: "#FDF7EF" },
  reasonText: { color: palette.textSecondary, fontSize: 13 },
  reasonTextActive: { color: palette.accent, fontWeight: "600" },
  reportInput: {
    minHeight: 64,
    marginTop: 12,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    backgroundColor: "#FFFFFF",
    fontSize: 14,
    color: palette.text,
    textAlignVertical: "top",
  },
  reportDone: { color: palette.accent, fontSize: 13, marginTop: 10 },
  reportError: { color: palette.danger, fontSize: 13, marginTop: 10 },
});