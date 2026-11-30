import React, { useEffect, useRef } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../../src/i18n";
import type { MessageKey } from "../../src/i18n/zh";
import { palette } from "../../src/theme";

/** 深咖啡色：选中胶囊底色，比主色更沉稳 */
const ACTIVE_BG = palette.primary;

const TAB_TITLES: Record<string, MessageKey> = {
  index: "首页",
  ai: "AI 创意",
  profile: "我的",
};

const ICONS: Record<
  string,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  index: { active: "home", inactive: "home-outline" },
  ai: { active: "sparkles", inactive: "sparkles-outline" },
  profile: { active: "person", inactive: "person-outline" },
};

function TabItem({
  name,
  label,
  focused,
  onPress,
}: {
  name: string;
  label: string;
  focused: boolean;
  onPress: () => void;
}) {
  const anim = useRef(new Animated.Value(focused ? 1 : 0)).current;
  const icon = ICONS[name] ?? ICONS.index;

  useEffect(() => {
    if (!focused) return;
    anim.setValue(0);
    Animated.spring(anim, {
      toValue: 1,
      friction: 8,
      tension: 140,
      useNativeDriver: true,
    }).start();
  }, [focused, anim]);

  return (
    <Pressable
      style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={focused ? { selected: true } : {}}
    >
      <Animated.View
        style={[
          styles.inner,
          focused ? styles.activePill : styles.inactiveTab,
          focused && {
            opacity: anim,
            transform: [
              {
                scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }),
              },
            ],
          },
        ]}
      >
        <Ionicons
          name={focused ? icon.active : icon.inactive}
          size={focused ? 19 : 21}
          color={focused ? "#FFFFFF" : palette.textSecondary}
        />
        <Text
          style={[styles.label, focused && styles.labelActive]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const t = useT();

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 8) }]} pointerEvents="box-none">
      <View style={styles.bar}>
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const label = t(TAB_TITLES[route.name] ?? "首页");

          const onPress = () => {
            const event = navigation.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
          };

          return (
            <TabItem
              key={route.key}
              name={route.name}
              label={label}
              focused={focused}
              onPress={onPress}
            />
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <TabBar {...props} />}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="ai" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 24,
  },
  bar: {
    flexDirection: "row",
    height: 64,
    borderRadius: 32,
    backgroundColor: "#FBF9F5",
    borderWidth: 1,
    borderColor: "#EFE8DC",
    padding: 6,
    elevation: 4,
    shadowColor: "#3B2A1A",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
  },
  item: { flex: 1, alignItems: "center", justifyContent: "center" },
  itemPressed: { opacity: 0.65 },
  inner: { alignItems: "center", justifyContent: "center", maxWidth: "100%" },
  inactiveTab: {
    flexDirection: "column",
    gap: 3,
    width: "100%",
    height: 50,
    borderRadius: 20,
    paddingHorizontal: 4,
  },
  activePill: {
    flexDirection: "row",
    gap: 6,
    minWidth: 74,
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 10,
    backgroundColor: ACTIVE_BG,
  },
  label: { fontSize: 11.5, fontWeight: "600", color: palette.textSecondary, flexShrink: 1 },
  labelActive: { color: "#FFFFFF", fontWeight: "700" },
});
