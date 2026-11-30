import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppProvider } from "../src/providers/AppProvider";

export default function RootLayout() {
  return (
    <AppProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, animation: "slide_from_right" }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="scan" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="album/[name]" />
        <Stack.Screen name="albums" />
        <Stack.Screen name="slideshow" />
        <Stack.Screen name="devices" />
        <Stack.Screen name="device/[sn]" />
      </Stack>
    </AppProvider>
  );
}
