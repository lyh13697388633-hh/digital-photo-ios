import React from "react";
import { Image, ImageStyle } from "expo-image";
import { StyleProp, View } from "react-native";

export function DeviceImage({
  url,
  style,
  contentFit = "cover",
  onError,
}: {
  url: string;
  style: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain";
  onError?: () => void;
}) {
  if (!url) return <View style={style} />;
  return (
    <Image
      source={{ uri: url }}
      style={style}
      contentFit={contentFit}
      cachePolicy="disk"
      transition={200}
      onError={onError ? () => onError() : undefined}
    />
  );
}
