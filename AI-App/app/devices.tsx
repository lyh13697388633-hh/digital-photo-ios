import React from "react";
import { FlatList, StyleSheet, TouchableOpacity, View } from "react-native";
import { Button, Text } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { useDeviceInfo } from "../src/hooks/useDeviceData";
import { useDevices } from "../src/providers/DeviceProvider";
import { t, useT } from "../src/i18n";
import { palette } from "../src/theme";

const CARD_BG = "#FAF5ED";
const CARD_BORDER = "#EDE2D3";
const CARD_ACTIVE_BG = "#FBEADC";
const VALUE_COLOR = "#6B7280";

function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return t("刚刚在线");
  if (min < 60) return t("{n} 分钟前在线", { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("{n} 小时前在线", { n: hr });
  return t("{n} 天前在线", { n: Math.floor(hr / 24) });
}

export default function Devices() {
  useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { devices, current, setCurrent } = useDevices();
  const live = useDeviceInfo();

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <ScreenHeader title={t("设备管理")} />
      <View style={styles.countRow}>
        <Text style={styles.countTitle}>{t("我的设备")}</Text>
        <Text style={styles.countValue}>{t("共 {n} 台", { n: devices.length })}</Text>
      </View>

      <FlatList
        data={devices}
        keyExtractor={(d) => d.sn}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const isCurrent = item.sn === current?.sn;
          const battery = isCurrent ? (live.data?.battery ?? item.battery) : item.battery;
          const ssid = isCurrent ? (live.data?.sta_ssid ?? "") : "";
          return (
            <TouchableOpacity
              style={[styles.card, isCurrent && styles.cardActive]}
              activeOpacity={0.8}
              onPress={async () => {
                await setCurrent(item.sn);
                router.push({ pathname: "/device/[sn]", params: { sn: item.sn } });
              }}
            >
              <View style={styles.cardBody}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.sub} numberOfLines={1}>
                  {isCurrent
                    ? ssid
                      ? t("{ssid} · 电量 {n}%", { ssid, n: battery })
                      : t("电量 {n}%", { n: battery })
                    : timeAgo(item.lastSeen)}
                </Text>
              </View>
              <View style={styles.rightCol}>
                {isCurrent ? <Text style={styles.current}>{t("当前")}</Text> : null}
                <Ionicons name="chevron-forward" size={20} color={palette.textSecondary} />
              </View>
            </TouchableOpacity>
          );
        }}
      />

      <View style={styles.footer}>
        <Button
          mode="contained"
          icon="plus"
          buttonColor={palette.primary}
          style={styles.addBtn}
          contentStyle={styles.addContent}
          onPress={() => router.push("/onboarding")}
        >
          {t("添加设备")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  countRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  countTitle: { color: palette.text, fontSize: 17, fontWeight: "800" },
  countValue: { color: palette.textSecondary, fontSize: 14 },
  list: { padding: 16, paddingBottom: 96 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 18,
    marginBottom: 12,
  },
  cardActive: { backgroundColor: CARD_ACTIVE_BG, borderColor: palette.primary },
  cardBody: { flex: 1, marginRight: 8 },
  name: { color: palette.text, fontSize: 20, fontWeight: "800" },
  sub: { color: VALUE_COLOR, fontSize: 13, marginTop: 8 },
  rightCol: { alignItems: "center", gap: 6 },
  current: { color: palette.primary, fontSize: 13, fontWeight: "700" },
  footer: { position: "absolute", left: 16, right: 16, bottom: 16 },
  addBtn: { borderRadius: 28 },
  addContent: { height: 56 },
});
