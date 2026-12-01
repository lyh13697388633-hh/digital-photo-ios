import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Button, Checkbox, Dialog, Portal, Snackbar, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { ScreenHeader } from "../../src/components/ScreenHeader";
import { DeviceImage } from "../../src/components/DeviceImage";
import type { DeviceApi, PickedFile } from "../../src/device/api";
import { DeviceInfo, GalleryImage } from "../../src/device/types";
import {
  resolveAlbumName,
  useAlbumImages,
  useAlbumNames,
  watchShownImage,
} from "../../src/hooks/useDeviceData";
import { useDevices } from "../../src/providers/DeviceProvider";
import { useT } from "../../src/i18n";
import { palette } from "../../src/theme";
import { fitToScreen } from "../../src/utils/imageFit";
import { rememberThumbFromFile } from "../../src/utils/localThumbs";
import { cachedFitted, fittedName, fitToCache } from "../../src/utils/fitPush";
import { getRotation, setRotation } from "../../src/store/imageRotation";
import { isScreenAffected, updateScreenAfterDelete } from "../../src/utils/deletedPlayback";

export default function AlbumDetail() {
  const { name: dir } = useLocalSearchParams<{ name: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { current, api, refreshConnection } = useDevices();
  const images = useAlbumImages(dir);
  const names = useAlbumNames();
  const t = useT();

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
    note?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [viewing, setViewing] = useState<GalleryImage | null>(null);
  const [deg, setDeg] = useState(0);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [playing, setPlaying] = useState(false);
  const [prepping, setPrepping] = useState(false);
  const [screenFix, setScreenFix] = useState<{ info: DeviceInfo; remaining: GalleryImage[] } | null>(null);
  const [fixing, setFixing] = useState(false);

  const data = useMemo(() => images.data ?? [], [images.data]);
  const displayName = resolveAlbumName(names.data, current?.sn ?? "", dir);

  const toggle = (img: GalleryImage) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(img.name)) next.delete(img.name);
      else next.add(img.name);
      return next;
    });
  };

  const openViewer = (img: GalleryImage) => {
    setViewing(img);
    setDeg(getRotation(current?.sn ?? "", img.name));
  };

  const rotateViewing = () => {
    if (!viewing) return;
    const next = (deg + 90) % 360;
    setDeg(next);
    setRotation(current?.sn ?? "", viewing.name, next);
  };

  const pickAndUpload = async () => {
    if (!api) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: 0,
      quality: 0.9,
    });
    if (result.canceled || result.assets.length === 0) return;
    setBusy("处理中");
    setProgress({ done: 0, total: result.assets.length });
    try {
      // The frame drops HTTP while idle; waking it is bounded and shows as 唤醒中 on the home screen.
      await refreshConnection();
      const files: PickedFile[] = [];
      for (const a of result.assets) {
        files.push({
          uri: await fitToScreen(a.uri, "cover"),
          name: a.fileName ?? a.uri.split("/").pop() ?? "img.jpg",
          size: a.fileSize ?? 0,
        });
      }
      setBusy("上传中");
      const { failed } = await api.uploadImages(
        dir,
        files,
        (done, total, note) => setProgress({ done, total, note }),
      );
      // The panel-sized file is already on the phone, so cut its grid thumbnail from it here;
      // otherwise opening the album pulls every fresh photo straight back over the radio.
      // Must run before the invalidation, or the grid renders from a half-filled cache.
      for (const f of files) {
        if (failed.includes(f.name)) continue;
        await rememberThumbFromFile(
          current?.sn ?? "",
          api.imageUrl(`/gallerys/${dir}/${f.name}`),
          f.uri,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["gallery", current?.sn, dir] });
      await queryClient.invalidateQueries({ queryKey: ["albums", current?.sn] });
      if (failed.length > 0) {
        const shown = failed.slice(0, 3).join("、") + (failed.length > 3 ? " 等" : "");
        setToast(
          `已上传 ${files.length - failed.length} 张，${failed.length} 张没传上去：${shown}。相框信号弱时容易丢，挪近路由器后重选这几张`,
        );
      }
    } catch (e) {
      setToast(t("上传失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const doDelete = async () => {
    if (!api) return;
    setConfirmDelete(false);
    setBusy("删除中");
    const deleted = [...selected];
    const remaining = data.filter((i) => !deleted.includes(i.name));
    try {
      await api.deleteImages(deleted, dir);
      setSelected(new Set());
      setSelecting(false);
      const info = await api.deviceInfo().catch(() => null);
      if (info && isScreenAffected(info, dir, deleted, false, remaining.length)) {
        setScreenFix({ info, remaining });
      }
    } catch (e) {
      setToast(t("删除失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setBusy(null);
      // per-file requests can fail midway, so refresh either way
      await queryClient.invalidateQueries({ queryKey: ["gallery", current?.sn, dir] });
      await queryClient.invalidateQueries({ queryKey: ["albums", current?.sn] });
    }
  };

  const doFixScreen = async () => {
    if (!api || !screenFix) return;
    setFixing(true);
    try {
      const result = await updateScreenAfterDelete(api, screenFix.info, dir, screenFix.remaining);
      setScreenFix(null);
      void queryClient.invalidateQueries({ queryKey: ["deviceInfo", current?.sn] });
      setToast(result === "cleared" ? t("屏幕已刷白") : t("已推送，相框正在刷新显示"));
    } catch (e) {
      setToast(t("推送失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setFixing(false);
    }
  };

  const playCurrent = async () => {
    if (!api || !viewing) return;
    setPlaying(true);
    const t0 = Date.now();
    const source = viewing.name;
    const angle = deg;
    try {
      await refreshConnection();
      console.log(`[push] 唤醒/确认在线 ${Date.now() - t0}ms`);
      // A rotated photo has to be baked before /show: the frame draws files as they are,
      // so pushing the original first lands it upright and only turns it sideways when
      // the background refit arrives minutes later. Angle 0 has no such flip and keeps
      // the instant push. The old order there (list the cache gallery, pull the full
      // file down, re-fit it, push it back, only then /show) put three transfers ahead of
      // the one request the user is waiting on, and on the ~2KB/s link of a distant frame
      // it always ended in a timeout with nothing on screen. The panel may top-left crop
      // it for a few seconds; the corrected copy follows in the background.
      const image = angle ? await rotatedCopy(api, source, angle) : source;
      await api.show({ play_type: 0, image });
      console.log(`[push] /show ${angle ? "旋转副本" : "原图"}返回 ${Date.now() - t0}ms`);
      queryClient.invalidateQueries({ queryKey: ["deviceInfo", current?.sn] });
      // Watch for the copy that actually went up; at angle 0 the cache name equals the
      // original, and one watcher instead of two keeps `/deviceInfo` out of the way while
      // the refinement is transferring.
      void watchShownImage(api, queryClient, current?.sn ?? "", fittedName(image));
      setViewing(null);
      setToast(t("已推送，相框正在刷新显示"));
      if (!angle) void refinePlayback(api, current?.sn ?? "", source);
    } catch (e) {
      console.warn(`[push] 推送失败: ${(e as Error).message}`);
      setToast(t("推送失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setPlaying(false);
    }
  };

  /** The panel-sized rotated copy, or the original when the link cannot deliver one. */
  const rotatedCopy = async (frame: DeviceApi, source: string, angle: number) => {
    setPrepping(true);
    try {
      return await fitToCache(frame, source, await cachedFitted(frame), angle);
    } catch (e) {
      console.warn(`[push] 旋转副本未就绪，先推原图: ${(e as Error).message}`);
      return source;
    } finally {
      setPrepping(false);
    }
  };

  /** Produce the panel-sized copy after the picture is already up, then show it. */
  const refinePlayback = async (frame: DeviceApi, sn: string, source: string) => {
    try {
      const have = await cachedFitted(frame);
      const image = await fitToCache(frame, source, have);
      await frame.show({ play_type: 0, image });
      queryClient.invalidateQueries({ queryKey: ["deviceInfo", sn] });
    } catch (e) {
      console.warn(`[push] 后台补边失败，保持原图显示: ${(e as Error).message}`);
    }
  };

  const renderItem = ({ item }: { item: GalleryImage }) => (
    <TouchableOpacity
      style={styles.cell}
      onPress={() => (selecting ? toggle(item) : openViewer(item))}
      activeOpacity={0.8}
    >
      <DeviceImage
        url={api?.imageUrl(item.name) ?? ""}
        style={styles.thumb}
        variant="thumb"
        scope={current?.sn ?? ""}
      />
      {selecting && (
        <View style={styles.checkWrap}>
          <Checkbox status={selected.has(item.name) ? "checked" : "unchecked"} color={palette.primary} />
        </View>
      )}
    </TouchableOpacity>
  );

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <ScreenHeader
        title={displayName}
        right={
          <Button
            mode="text"
            compact
            onPress={() => {
              setSelecting((s) => !s);
              setSelected(new Set());
            }}
          >
            {selecting ? t("取消") : t("选择")}
          </Button>
        }
      />
      <Text style={styles.count}>{t("共 {n} 张", { n: data.length })}</Text>

      <FlatList
        data={data}
        keyExtractor={(i) => i.name}
        renderItem={renderItem}
        numColumns={3}
        // The frame serves one HTTP request at a time, and RN's default window keeps
        // roughly twenty viewports of cells mounted, so an album of any size fires
        // dozens of full-size downloads that all stall each other and the /show command.
        windowSize={3}
        initialNumToRender={6}
        maxToRenderPerBatch={3}
        removeClippedSubviews
        contentContainerStyle={styles.grid}
        ListEmptyComponent={
          images.isLoading ? null : <Text style={styles.empty}>{t("相册为空，点击下方添加图片")}</Text>
        }
      />

      {selecting ? (
        <View style={styles.bottomBar}>
          <Button
            mode="contained"
            buttonColor={palette.danger}
            disabled={selected.size === 0}
            onPress={() => {
              setConfirmDelete(true);
            }}
            style={styles.barBtn}
          >
            {t("删除（{n}）", { n: selected.size })}
          </Button>
        </View>
      ) : (
        <View style={styles.bottomBar}>
          <Button
            mode="outlined"
            icon="plus"
            onPress={pickAndUpload}
            loading={busy === "上传中"}
            style={styles.barBtn}
            textColor={palette.primary}
          >
            {t("添加图片")}
          </Button>
          <Button
            mode="contained"
            icon="play"
            onPress={() => router.push({ pathname: "/slideshow", params: { name: dir } })}
            style={styles.barBtn}
            buttonColor={palette.primary}
          >
            {t("轮播")}
          </Button>
        </View>
      )}

      {progress && (
        <View style={styles.progress}>
          <Text style={styles.progressText}>
            {t("上传中 {done}/{total}", { done: progress.done, total: progress.total })}
            {progress.note ? ` · ${progress.note}` : ""}
          </Text>
          {/* A weak link can hold one file for a minute; the overlay must not read as
              a hang with no way out. Dismissing only hides it, the batch keeps running. */}
          <Button mode="text" textColor="#FFFFFF" onPress={() => setProgress(null)}>
            收起
          </Button>
        </View>
      )}

      <Modal
        visible={!!viewing}
        transparent
        animationType="fade"
        onRequestClose={() => setViewing(null)}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            style={[styles.viewerClose, { top: insets.top + 8 }]}
            onPress={() => setViewing(null)}
            hitSlop={12}
          >
            <Ionicons name="close" size={26} color="#FFFFFF" />
          </TouchableOpacity>
          <View
            style={styles.viewerStage}
            onLayout={(e) =>
              setStage({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
            }
          >
            {viewing && stage.w > 0 ? (
              <View
                style={{
                  width: deg % 180 === 0 ? stage.w : stage.h,
                  height: deg % 180 === 0 ? stage.h : stage.w,
                  transform: [{ rotate: `${deg}deg` }],
                }}
              >
                <DeviceImage
                  url={api?.imageUrl(viewing.name) ?? ""}
                  style={styles.viewerImage}
                  contentFit="contain"
                />
              </View>
            ) : null}
          </View>
          {prepping ? (
            <Text style={styles.prepHint}>{t("正在生成旋转副本，请稍候（需先从相框下载）")}</Text>
          ) : null}
          <View style={styles.viewerFooter}>
            <Pressable
              style={styles.rotateBtn}
              onPress={rotateViewing}
              accessibilityLabel={t("旋转")}
            >
              <Ionicons name="refresh" size={deg ? 20 : 24} color="#FFFFFF" />
              {deg ? <Text style={styles.rotateDeg}>{deg}°</Text> : null}
            </Pressable>
            <Pressable
              style={[styles.playBtn, (playing || !api) && styles.playBtnDisabled]}
              onPress={playCurrent}
              disabled={playing || !api}
            >
              {playing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="play" size={20} color="#FFFFFF" />
                  <Text style={styles.playBtnText}>{t("播放此照片")}</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>

      <Portal>
        <Dialog visible={confirmDelete} onDismiss={() => setConfirmDelete(false)}>
          <Dialog.Title>{t("删除所选照片？")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("将删除 {n} 张照片，此操作无法撤销。", { n: selected.size })}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConfirmDelete(false)}>{t("取消")}</Button>
            <Button onPress={doDelete} textColor={palette.danger}>
              {t("删除")}
            </Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={screenFix !== null} onDismiss={() => setScreenFix(null)}>
          <Dialog.Title>{t("屏幕仍显示已删除的照片")}</Dialog.Title>
          <Dialog.Content>
            <Text>
              {screenFix?.remaining.length
                ? t("相框不会自动清除屏幕画面，可立即改为显示其他照片。")
                : t("相框不会自动清除屏幕画面，相册已空，可立即刷白。")}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setScreenFix(null)}>{t("稍后")}</Button>
            <Button onPress={doFixScreen} loading={fixing} textColor={palette.primary}>
              {screenFix?.remaining.length ? t("立即更新") : t("刷白屏幕")}
            </Button>
          </Dialog.Actions>
        </Dialog>
        <Snackbar visible={!!toast} onDismiss={() => setToast(null)} duration={5000}>
          {toast ?? ""}
        </Snackbar>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  count: { color: palette.textSecondary, paddingHorizontal: 16, paddingBottom: 8 },
  grid: { padding: 8 },
  cell: { flex: 1 / 3, padding: 4, aspectRatio: 1 },
  thumb: { width: "100%", height: "100%", borderRadius: 8, backgroundColor: palette.divider },
  checkWrap: { position: "absolute", top: 4, right: 4, backgroundColor: "#FFFFFFCC", borderRadius: 14 },
  empty: { textAlign: "center", color: palette.textSecondary, marginTop: 60 },
  bottomBar: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    backgroundColor: palette.background,
  },
  barBtn: { flex: 1, borderRadius: 12 },
  progress: {
    position: "absolute",
    bottom: 80,
    alignSelf: "center",
    backgroundColor: "#000000AA",
    borderRadius: 16,
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  progressText: { color: "#FFFFFF" },
  viewer: { flex: 1, backgroundColor: "#000000" },
  viewerClose: {
    position: "absolute",
    right: 20,
    zIndex: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#00000066",
    alignItems: "center",
    justifyContent: "center",
  },
  viewerStage: { flex: 1, alignItems: "center", justifyContent: "center" },
  viewerImage: { flex: 1 },
  prepHint: {
    textAlign: "center",
    color: "#FFFFFFAA",
    fontSize: 13,
    paddingHorizontal: 24,
    marginBottom: 4,
  },
  viewerFooter: { flexDirection: "row", alignItems: "center", gap: 12, padding: 20, paddingBottom: 36 },
  rotateBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: "#FFFFFF88",
    alignItems: "center",
    justifyContent: "center",
  },
  rotateDeg: { color: "#FFFFFF", fontSize: 10, fontWeight: "700", marginTop: 1 },
  playBtn: {
    flex: 1,
    height: 56,
    borderRadius: 28,
    backgroundColor: palette.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  playBtnDisabled: { opacity: 0.6 },
  playBtnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
