import React, { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { Button, Checkbox, Dialog, Portal, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { DeviceImage } from "../src/components/DeviceImage";
import { SLIDESHOW_INTERVALS } from "../src/utils/constants";
import { useAlbumImages, watchShownImage } from "../src/hooks/useDeviceData";
import { useDevices } from "../src/providers/DeviceProvider";
import { useT } from "../src/i18n";
import { palette } from "../src/theme";
import { cachedFitted, fitToCache, fittedName, rotationBase } from "../src/utils/fitPush";
import { getRotation } from "../src/store/imageRotation";

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.chip, active && styles.chipActive]}
      activeOpacity={0.8}
      onPress={onPress}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function Slideshow() {
  const { name: dir } = useLocalSearchParams<{ name: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { current, api, refreshConnection } = useDevices();
  const images = useAlbumImages(dir);
  const t = useT();

  const playlistName = `app_${dir}`;
  const [intervalSec, setIntervalSec] = useState<number>(600);
  const [random, setRandom] = useState(false);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [busy, setBusy] = useState<"start" | "stop" | null>(null);
  const [running, setRunning] = useState(false);
  const [prep, setPrep] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const existing = useQuery({
    queryKey: ["playlist", current?.sn, playlistName],
    queryFn: () => api!.getPlaylist(playlistName),
    enabled: !!api,
    retry: false,
  });

  useEffect(() => {
    const list = existing.data?.list;
    if (!list || list.length === 0) return;
    setIntervalSec(list[0].duration || 600);
  }, [existing.data]);

  const all = useMemo(() => images.data ?? [], [images.data]);
  const allNames = useMemo(() => all.map((i) => fittedName(i.name)), [all]);
  const seedKey = `${current?.sn ?? ""}::${dir ?? ""}`;
  const seededKey = useRef<string | null>(null);

  useEffect(() => {
    if (seededKey.current === seedKey) return;
    // Don't overwrite a selection the user made while the playlist was loading.
    if (selection !== null) {
      seededKey.current = seedKey;
      return;
    }
    if (!images.data || existing.isLoading) return;
    const names = new Set(allNames);
    const fromPlaylist = new Set(
      (existing.data?.list ?? [])
        .map((i) => rotationBase(fittedName(i.name)))
        .filter((n) => names.has(n)),
    );
    setSelection(fromPlaylist.size > 0 ? fromPlaylist : names);
    seededKey.current = seedKey;
  }, [seedKey, selection, images.data, existing.isLoading, existing.data, allNames]);

  // Playlists may hold cache-gallery paths; matching is always by bare file name.
  const inList = (name: string) => selection?.has(fittedName(name)) ?? false;
  const toggleChosen = (name: string) =>
    setSelection((prev) => {
      const next = new Set(prev ?? []);
      const key = fittedName(name);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const chosen = useMemo(
    () => (selection ? all.filter((i) => selection.has(fittedName(i.name))) : []),
    [all, selection],
  );
  const allSelected = all.length > 0 && chosen.length === all.length;
  const toggleAll = () => setSelection(allSelected ? new Set() : new Set(allNames));

  const deviceInfo = useQuery({
    queryKey: ["deviceInfo", current?.sn],
    queryFn: () => api!.deviceInfo(),
    enabled: !!api,
  });
  useEffect(() => {
    setRunning(deviceInfo.data?.play_type === 2);
  }, [deviceInfo.data]);

  const start = async () => {
    if (!api || chosen.length === 0) return;
    setBusy("start");
    setNotice(null);
    setPrep({ done: 0, total: chosen.length });
    try {
      await refreshConnection();
      const have = await cachedFitted(api);
      const names: string[] = [];
      let failed = 0;
      for (let i = 0; i < chosen.length; i++) {
        try {
          names.push(
            await fitToCache(api, chosen[i].name, have, getRotation(current?.sn ?? "", chosen[i].name)),
          );
        } catch {
          failed += 1;
          names.push(chosen[i].name);
        }
        setPrep({ done: i + 1, total: chosen.length });
      }
      await api.putPlaylist({
        name: playlistName,
        type: "duration",
        duration_type: random ? 1 : 0,
        list: names.map((name) => ({ name, duration: intervalSec })),
      });
      await api.show({
        play_type: 2,
        image: names[0],
        playlist: playlistName,
      });
      await queryClient.invalidateQueries({ queryKey: ["deviceInfo", current?.sn] });
      void watchShownImage(api, queryClient, current?.sn ?? "", fittedName(names[0]));
      if (failed > 0) {
        setNotice(t("{n} 张图片补边失败，已用原图开始轮播，显示可能不完整", { n: failed }));
      } else {
        router.back();
      }
    } catch (e) {
      setNotice(t("开始轮播失败：{msg}", { msg: (e as Error).message }));
    } finally {
      setPrep(null);
      setBusy(null);
    }
  };

  const stop = async () => {
    if (!api) return;
    setBusy("stop");
    try {
      const version = deviceInfo.data?.version ?? current?.version ?? "0.0.0";
      if (api.supportsStop(version)) {
        await api.stop();
      } else {
        await api.show({ play_type: 0, image: deviceInfo.data?.image ?? chosen[0]?.name ?? "" });
      }
      await queryClient.invalidateQueries({ queryKey: ["deviceInfo", current?.sn] });
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <ScreenHeader title={t("轮播")} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.previewWrap}>
          <DeviceImage url={chosen[0] ? api?.imageUrl(chosen[0].name) ?? "" : ""} style={styles.preview} />
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{t("{n} 分钟 / 张", { n: intervalSec / 60 })}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.intervalBlock}>
            <Text style={styles.rowLabel}>{t("播放间隔")}</Text>
            <View style={styles.chipRow}>
              {SLIDESHOW_INTERVALS.map((sec) => (
                <Chip
                  key={sec}
                  label={t("{n} 分钟", { n: sec / 60 })}
                  active={intervalSec === sec}
                  onPress={() => setIntervalSec(sec)}
                />
              ))}
            </View>
          </View>
          <View style={styles.divider} />

          <TouchableOpacity style={styles.row} activeOpacity={0.7} onPress={() => setOrderOpen(true)}>
            <Text style={styles.rowLabel}>{t("播放顺序")}</Text>
            <View style={styles.rowValue}>
              <Text style={styles.rowValueText}>{random ? t("随机播放") : t("顺序播放")}</Text>
              <Ionicons name="chevron-forward" size={18} color={palette.textSecondary} />
            </View>
          </TouchableOpacity>
          <View style={styles.divider} />

          <TouchableOpacity style={styles.row} activeOpacity={0.7} onPress={() => setPickOpen(true)}>
            <Text style={styles.rowLabel}>{t("轮播照片")}</Text>
            <View style={styles.rowValue}>
              <Text style={styles.rowValueText}>{t("{n} 张", { n: chosen.length })}</Text>
              <Ionicons name="chevron-forward" size={18} color={palette.textSecondary} />
            </View>
          </TouchableOpacity>
        </View>

        {prep ? (
          <Text style={styles.hint}>
            {t("正在补边 {done}/{total}（大图需先从相框下载，请稍候）", {
              done: prep.done,
              total: prep.total,
            })}
          </Text>
        ) : null}
        {notice ? <Text style={styles.running}>{notice}</Text> : null}
        {random && (
          <Text style={styles.hint}>{t("随机播放仅部分固件渠道支持，标准固件可能仍按顺序播放")}</Text>
        )}
        {running && (
          <Text style={styles.running}>{t("相框正在轮播中，重新开始将覆盖当前播放列表")}</Text>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {running ? (
          <Button
            mode="outlined"
            icon="stop"
            onPress={stop}
            loading={busy === "stop"}
            style={styles.footerBtn}
            contentStyle={styles.footerBtnContent}
            textColor={palette.danger}
          >
            {t("停止轮播")}
          </Button>
        ) : null}
        <Button
          mode="contained"
          icon="play"
          onPress={start}
          loading={busy === "start"}
          disabled={chosen.length === 0}
          style={styles.footerBtn}
          contentStyle={styles.footerBtnContent}
          buttonColor={palette.primary}
        >
          {t("开始轮播")}
        </Button>
      </View>

      <Portal>
        <Dialog visible={orderOpen} onDismiss={() => setOrderOpen(false)}>
          <Dialog.Title>{t("播放顺序")}</Dialog.Title>
          <Dialog.Content>
            <TouchableOpacity
              style={styles.optionRow}
              activeOpacity={0.7}
              onPress={() => {
                setRandom(false);
                setOrderOpen(false);
              }}
            >
              <Text style={styles.optionText}>{t("顺序播放")}</Text>
              {!random && <Ionicons name="checkmark" size={20} color={palette.primary} />}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.optionRow}
              activeOpacity={0.7}
              onPress={() => {
                setRandom(true);
                setOrderOpen(false);
              }}
            >
              <Text style={styles.optionText}>{t("随机播放")}</Text>
              {random && <Ionicons name="checkmark" size={20} color={palette.primary} />}
            </TouchableOpacity>
            <Text style={styles.hint}>{t("随机播放仅部分固件渠道支持，标准固件可能仍按顺序播放")}</Text>
          </Dialog.Content>
        </Dialog>

        <Dialog visible={pickOpen} onDismiss={() => setPickOpen(false)} style={styles.pickDialog}>
          <Dialog.Title>{t("选择轮播照片")}</Dialog.Title>
          <Dialog.Content>
            <FlatList
              data={all}
              keyExtractor={(i) => i.name}
              numColumns={3}
              style={styles.pickList}
              renderItem={({ item }) => (
                <View style={styles.pickCell}>
                  <DeviceImage
                    url={api?.imageUrl(item.name) ?? ""}
                    style={styles.pickThumb}
                    variant="thumb"
                    scope={current?.sn ?? ""}
                  />
                  <View style={styles.pickCheck}>
                    <Checkbox
                      status={inList(item.name) ? "checked" : "unchecked"}
                      onPress={() => toggleChosen(item.name)}
                      color={palette.primary}
                    />
                  </View>
                </View>
              )}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={toggleAll} disabled={all.length === 0}>
              {allSelected ? t("全不选") : t("全选")}
            </Button>
            <Button onPress={() => setPickOpen(false)}>{t("完成")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  scroll: { padding: 16, paddingBottom: 112 },
  previewWrap: { position: "relative", marginBottom: 20 },
  preview: { width: "100%", height: 260, borderRadius: 20, backgroundColor: palette.divider },
  badge: {
    position: "absolute",
    right: 12,
    bottom: 12,
    backgroundColor: "#F6EFE4",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  badgeText: { color: palette.text, fontSize: 13, fontWeight: "600" },
  card: {
    backgroundColor: "#FAF5ED",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#EDE2D3",
    paddingHorizontal: 16,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 64,
    gap: 12,
  },
  rowLabel: { color: palette.text, fontSize: 16, fontWeight: "600", flexShrink: 1 },
  rowValue: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowValueText: { color: palette.textSecondary, fontSize: 15 },
  intervalBlock: { paddingVertical: 14, gap: 10 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  divider: { height: 1, backgroundColor: "#EDE2D3" },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E3D7C6",
    backgroundColor: "transparent",
  },
  chipActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  chipText: { color: palette.primary, fontSize: 14, fontWeight: "600" },
  chipTextActive: { color: "#FFFFFF" },
  hint: { color: palette.textSecondary, fontSize: 12, marginTop: 12, lineHeight: 18 },
  running: { color: palette.accent, fontSize: 12, marginTop: 8 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  optionText: { color: palette.text, fontSize: 16 },
  footer: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 16,
    gap: 12,
  },
  footerBtn: { borderRadius: 28 },
  footerBtnContent: { height: 56 },
  pickDialog: { maxHeight: "80%" },
  pickList: { maxHeight: 360 },
  pickCell: { flex: 1 / 3, padding: 4, aspectRatio: 1 },
  pickThumb: { width: "100%", height: "100%", borderRadius: 8 },
  pickCheck: { position: "absolute", top: 0, right: 0, backgroundColor: "#FFFFFFCC", borderRadius: 14 },
});
