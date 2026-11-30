import { ActivityIndicator, View } from "react-native";
import { Redirect } from "expo-router";
import { useDevices } from "../src/providers/DeviceProvider";
import { palette } from "../src/theme";

export default function Index() {
  const { devices, ready } = useDevices();

  if (!ready) {
    return (
      <View
        style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: palette.background }}
      >
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  return <Redirect href={devices.length === 0 ? "/onboarding" : "/(tabs)"} />;
}
