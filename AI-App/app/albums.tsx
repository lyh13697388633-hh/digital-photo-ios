import React, { useState } from "react";
import { FlatList, StyleSheet, TextInput as NativeTextInput, TouchableOpacity, View } from "react-native";
import { Button, Dialog, HelperText, IconButton, Portal, Text } from "react-native-paper";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { DeviceImage } from "../src/components/DeviceImage";
import type { DeviceInfo } from "../src/device/types";
import { resolveAlbumName, useAlbumNames, useAlbums } from "../src/hooks/useDeviceData";
import { useDevices } from "../src/providers/DeviceProvider";
import { useT } from "../src/i18n";
import { palette } from "../src/theme";
import { isScreenAffected, updateScreenAfterDelete } from "../src/utils/deletedPlayback";

export default function Albums() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { current, api } = useDevices();
  const albums = useAlbums();
  const names = useAlbumNames();
  const t = useT();

  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createValue, setCreateValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screenFix, setScreenFix] = useState<{ info: DeviceInfo; dir: string } | null>(null);
  const [fixing, setFixing] = useState(false);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["albums", current?.sn] });
    await queryClient.invalidateQueries({ queryKey: ["albumNames", current?.sn] });
  };

  const doDelete = async () => {
    if (!api || !deleteTarget) return;
    setBusy(true);
    setError(null);
    const dir = deleteTarget;
    try {
      await api.deleteGallery(dir);
      setDeleteTarget(null);
      await refresh();
      const info = await api.deviceInfo().catch(() => null);
      if (info && isScreenAffected(info, dir, [], true, 0)) setScreenFix({ info, dir });
    } catch (e) {
      setError(t("删除失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const doFixScreen = async () => {
    if (!api || !screenFix) return;
    setFixing(true);
    setError(null);
    try {
      await updateScreenAfterDelete(api, screenFix.info, screenFix.dir, []);
      setScreenFix(null);
      void queryClient.invalidateQueries({ queryKey: ["deviceInfo", current?.sn] });
    } catch (e) {
      setError(t("推送失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setFixing(false);
    }
  };

  const doCreate = async () => {
    if (!api || !createValue.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.createGallery(createValue.trim());
      setCreateOpen(false);
      setCreateValue("");
      await refresh();
    } catch (e) {
      setError(t("创建失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <ScreenHeader title={t("相册管理")} />

      <View style={styles.sectionRow}>
        <Text variant="titleMedium" style={styles.sectionTitle}>
          {t("我的相册")}
        </Text>
        <Text style={styles.count}>{t("共 {n} 本", { n: albums.data?.length ?? 0 })}</Text>
      </View>

      <FlatList
        data={albums.data ?? []}
        keyExtractor={(a) => a.dir}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <TouchableOpacity
              style={styles.cardMain}
              activeOpacity={0.8}
              onPress={() => router.push({ pathname: "/album/[name]", params: { name: item.dir } })}
            >
              {item.cover ? (
                <DeviceImage
                  url={api?.imageUrl(item.cover.name) ?? ""}
                  style={styles.cover}
                  variant="thumb"
                  scope={current?.sn ?? ""}
                />
              ) : (
                <View style={[styles.cover, styles.coverEmpty]} />
              )}
              <View style={styles.cardBody}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {resolveAlbumName(names.data, current?.sn ?? "", item.dir)}
                </Text>
                <Text style={styles.cardCount}>{t("{n} 张", { n: item.count })}</Text>
              </View>
            </TouchableOpacity>
            <IconButton
              icon="delete-outline"
              mode="outlined"
              size={20}
              iconColor={palette.text}
              containerColor="transparent"
              style={styles.trash}
              onPress={() => {
                setError(null);
                setDeleteTarget(item.dir);
              }}
              accessibilityLabel={t("删除相册 {name}", {
                name: resolveAlbumName(names.data, current?.sn ?? "", item.dir),
              })}
            />
          </View>
        )}
        ListEmptyComponent={
          albums.isLoading ? null : <Text style={styles.empty}>{t("暂无相册，点击下方新建")}</Text>
        }
      />

      <View style={styles.footer}>
        <Button
          mode="contained"
          icon="plus"
          buttonColor={palette.primary}
          style={styles.createBtn}
          contentStyle={styles.createBtnContent}
          onPress={() => {
            setError(null);
            setCreateOpen(true);
          }}
        >
          {t("新建相册")}
        </Button>
      </View>

      <Portal>
        <Dialog visible={deleteTarget !== null} onDismiss={() => setDeleteTarget(null)}>
          <Dialog.Title>{t("删除相册？")}</Dialog.Title>
          <Dialog.Content>
            <Text>
              {t("相册「{name}」及其内照片将一并删除，此操作无法撤销。", {
                name: resolveAlbumName(names.data, current?.sn ?? "", deleteTarget ?? ""),
              })}
            </Text>
            {error && <HelperText type="error">{error}</HelperText>}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDeleteTarget(null)}>{t("取消")}</Button>
            <Button onPress={doDelete} loading={busy} textColor={palette.danger}>
              {t("删除")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={screenFix !== null} onDismiss={() => setScreenFix(null)}>
          <Dialog.Title>{t("屏幕仍显示已删除的照片")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("相框不会自动清除屏幕画面，相册已空，可立即刷白。")}</Text>
            {error && <HelperText type="error">{error}</HelperText>}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setScreenFix(null)}>{t("稍后")}</Button>
            <Button onPress={doFixScreen} loading={fixing} textColor={palette.primary}>
              {t("刷白屏幕")}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={createOpen} onDismiss={() => setCreateOpen(false)}>
          <Dialog.Title>{t("新建相册")}</Dialog.Title>
          <Dialog.Content>
            {/* Uncontrolled on purpose, like the device-name field: paper always hands
                the native input a `value`, and on iOS that write-back lands while the
                IME is still composing, so hanzi cannot be picked at all here. */}
            <NativeTextInput
              key={String(createOpen)}
              defaultValue={createValue}
              onChangeText={setCreateValue}
              onEndEditing={(e) => setCreateValue(e.nativeEvent.text ?? "")}
              placeholder={t("相册名称")}
              placeholderTextColor={palette.textSecondary}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={doCreate}
              editable={!busy}
              style={styles.nameInput}
            />
            <Text style={styles.hint}>{t("将作为设备目录名，建议使用英文/数字")}</Text>
            {error && <HelperText type="error">{error}</HelperText>}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCreateOpen(false)}>{t("取消")}</Button>
            <Button onPress={doCreate} loading={busy} disabled={!createValue.trim()}>
              {t("创建")}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  sectionTitle: { color: palette.text, fontWeight: "800" },
  count: { color: palette.textSecondary },
  list: { paddingHorizontal: 16, paddingBottom: 96 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FAF5ED",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#EDE2D3",
    padding: 12,
    marginBottom: 12,
  },
  cardMain: { flex: 1, flexDirection: "row", alignItems: "center" },
  cover: { width: 88, height: 88, borderRadius: 12, backgroundColor: palette.divider },
  coverEmpty: { backgroundColor: palette.background },
  cardBody: { flex: 1, paddingLeft: 16, gap: 8 },
  cardTitle: { color: palette.text, fontSize: 17, fontWeight: "700" },
  cardCount: { color: palette.textSecondary, fontSize: 14 },
  trash: { marginLeft: 8 },
  empty: { textAlign: "center", color: palette.textSecondary, marginTop: 60 },
  footer: { position: "absolute", left: 16, right: 16, bottom: 16 },
  createBtn: { borderRadius: 28 },
  createBtnContent: { height: 56 },
  hint: { color: palette.textSecondary, fontSize: 12, marginTop: 8 },
  nameInput: {
    borderWidth: 1,
    borderColor: "#EDE2D3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
    fontSize: 16,
    color: palette.text,
    backgroundColor: "#FAF5ED",
  },
});
