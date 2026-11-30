import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Dialog, Portal, Text } from "react-native-paper";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../src/components/ScreenHeader";
import { useT } from "../src/i18n";
import { palette } from "../src/theme";

export default function Onboarding() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const t = useT();
  const [qrOpen, setQrOpen] = useState(false);

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom + 24 }]}>
      <ScreenHeader title={t("添加设备")} />

      <View style={styles.hero}>
        <View style={styles.halo} />
        <View style={styles.device}>
          <View style={styles.frameOuter}>
            <View style={styles.frameScreen}>
              <Image
                source={require("../assets/add-device-sunset.png")}
                style={styles.artwork}
                contentFit="cover"
              />
            </View>
          </View>
          <View style={styles.stand}>
            <View style={styles.standTop} />
          </View>
          <View style={styles.shadow} />
        </View>
      </View>

      <View style={styles.actions}>
        {/* 扫码配对暂时隐藏，待设备方确定二维码格式后再启用。
        <Button
          mode="contained"
          style={styles.primaryBtn}
          contentStyle={styles.btnContent}
          buttonColor={palette.primary}
          textColor="#FFFFFF"
          onPress={() => setQrOpen(true)}
        >
          扫码配对
        </Button>
        */}

        <Button
          mode="outlined"
          onPress={() => router.push("/scan")}
          style={styles.secondaryBtn}
          contentStyle={styles.btnContent}
          textColor={palette.primary}
        >
          {t("搜索周边设备")}
        </Button>
      </View>

      <Portal>
        <Dialog visible={qrOpen} onDismiss={() => setQrOpen(false)}>
          <Dialog.Title>{t("扫码配对")}</Dialog.Title>
          <Dialog.Content>
            <Text>{t("二维码格式待设备方提供，暂不可用。请使用「搜索周边设备」连接相框。")}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setQrOpen(false)}>{t("我知道了")}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  hero: { flex: 1, alignItems: "center", justifyContent: "center" },
  halo: {
    position: "absolute",
    width: 292,
    height: 292,
    borderRadius: 146,
    backgroundColor: "#FCEADE",
  },
  device: { alignItems: "center" },
  frameOuter: {
    width: 252,
    height: 240,
    borderRadius: 22,
    backgroundColor: "#FBF5EA",
    borderWidth: 2.5,
    borderColor: "#2E2A27",
    padding: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  frameScreen: {
    flex: 1,
    alignSelf: "stretch",
    borderRadius: 13,
    borderWidth: 4,
    borderColor: "#332E2A",
    overflow: "hidden",
    backgroundColor: "#F2C79F",
  },
  artwork: { width: "100%", height: "100%" },
  stand: {
    width: 316,
    height: 26,
    backgroundColor: "#6C462A",
    borderRadius: 5,
    marginTop: -2,
    overflow: "hidden",
  },
  standTop: { width: "100%", height: 8, backgroundColor: "#8A5C38" },
  shadow: {
    width: 312,
    height: 9,
    borderRadius: 999,
    backgroundColor: "rgba(120,86,58,0.06)",
    marginTop: 7,
  },
  actions: { paddingHorizontal: 32, gap: 12 },
  primaryBtn: { borderRadius: 28 },
  secondaryBtn: { borderRadius: 28, borderWidth: 1.5, borderColor: palette.primary },
  btnContent: { height: 54 },
});
