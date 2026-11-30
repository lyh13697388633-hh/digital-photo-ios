import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dialog, Portal, Text } from "react-native-paper";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../src/i18n";
import { palette } from "../src/theme";
import { removeWorks, useAiWorks } from "../src/store/aiWorks";

export default function AiHistory() {
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const works = useAiWorks();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [batchConfirm, setBatchConfirm] = useState(false);

  const exitSelect = () => {
    setSelecting(false);
    setPicked(new Set());
  };

  const togglePick = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allPicked = works.length > 0 && picked.size === works.length;

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingBottom: selecting ? 110 : 40,
          paddingHorizontal: 20,
        }}
      >
        <View style={styles.headerRow}>
          <Pressable
            onPress={() => (selecting ? exitSelect() : router.back())}
            hitSlop={12}
            style={styles.back}
          >
            <Ionicons name="chevron-back" size={24} color={palette.text} />
          </Pressable>
          <Text style={[styles.title, selecting && styles.titleSelecting]} numberOfLines={1}>
            {selecting ? t("已选 {n} 张", { n: picked.size }) : t("生成记录")}
          </Text>
          {selecting ? (
            <>
              <Pressable
                hitSlop={8}
                onPress={() =>
                  setPicked(allPicked ? new Set() : new Set(works.map((w) => w.id)))
                }
              >
                <Text style={styles.headerAction} numberOfLines={1}>
                  {allPicked ? t("取消全选") : t("全选")}
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={exitSelect}>
                <Text style={styles.headerAction}>{t("取消")}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.count} numberOfLines={1}>
                {t("共 {n} 张", { n: works.length })}
              </Text>
              {works.length > 0 ? (
                <Pressable hitSlop={8} onPress={() => setSelecting(true)}>
                  <Text style={styles.headerAction}>{t("选择")}</Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>

        {works.length === 0 ? (
          <Text style={styles.emptyHint}>{t("还没有生成记录，写一句话开始创作")}</Text>
        ) : (
          <View style={styles.grid}>
            {works.map((w) => {
              const active = picked.has(w.id);
              return (
                <Pressable
                  key={w.id}
                  style={styles.gridItem}
                  onPress={() =>
                    selecting ? togglePick(w.id) : router.push(`/ai-result?id=${w.id}`)
                  }
                >
                  <View>
                    <Image
                      source={{ uri: w.uri }}
                      style={[styles.workImage, selecting && active && styles.workImageActive]}
                      contentFit="cover"
                    />
                    {selecting ? (
                      <View style={styles.checkBadge}>
                        <Ionicons
                          name={active ? "checkmark-circle" : "ellipse-outline"}
                          size={22}
                          color={active ? palette.accent : "rgba(255,255,255,0.95)"}
                        />
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {selecting ? (
        <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable
            style={[styles.batchDeleteBtn, picked.size === 0 && styles.batchDeleteDisabled]}
            disabled={picked.size === 0}
            onPress={() => setBatchConfirm(true)}
          >
            <Text style={styles.batchDeleteText}>{t("删除（{n}）", { n: picked.size })}</Text>
          </Pressable>
        </View>
      ) : null}

      <Portal>
        <Dialog visible={batchConfirm} onDismiss={() => setBatchConfirm(false)}>
          <Dialog.Title>{t("删除 {n} 条生成记录？", { n: picked.size })}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>
              {t("仅删除本机的这些记录与图片，已保存到相册的照片不受影响。")}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setBatchConfirm(false)}>{t("取消")}</Button>
            <Button
              textColor={palette.danger}
              onPress={() => {
                removeWorks([...picked]);
                setBatchConfirm(false);
                exitSelect();
              }}
            >
              {t("删除")}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 20 },
  back: { marginLeft: -8 },
  title: { color: palette.text, fontSize: 26, fontWeight: "800", flex: 1 },
  titleSelecting: { fontSize: 20 },
  count: { color: palette.textSecondary, fontSize: 14 },
  headerAction: { color: palette.primary, fontSize: 14, fontWeight: "600", marginLeft: 4 },
  emptyHint: { color: palette.textSecondary, fontSize: 14 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  gridItem: { width: "47%", flexGrow: 1 },
  workImage: { width: "100%", height: 180, borderRadius: 14, backgroundColor: "#FBF8F2" },
  workImageActive: { borderWidth: 2, borderColor: palette.accent },
  checkBadge: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  bottomBar: {
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: palette.background,
    borderTopWidth: 1,
    borderTopColor: "#EFE8DC",
  },
  batchDeleteBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: palette.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  batchDeleteDisabled: { opacity: 0.4 },
  batchDeleteText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  dialogText: { color: palette.text, fontSize: 14, lineHeight: 22 },
});