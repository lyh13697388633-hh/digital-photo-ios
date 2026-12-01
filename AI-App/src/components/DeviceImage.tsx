import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  ImageStyle,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { buildThumb, localThumb } from "../utils/localThumbs";
import { palette } from "../theme";

/** A 502 or a cut-off body is contention on the frame's serial server, and expo-image never
 * retries by itself, so one dropped transfer left the cell grey until the screen reopened.
 * Two retries cover the queue-timeout window the firmware imposes (~10s per round). */
const RETRIES = 2;
const RETRY_DELAY = 1500;

export function DeviceImage({
  url,
  style,
  contentFit = "cover",
  onError,
  variant = "full",
  scope = "",
}: {
  url: string;
  style: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain";
  onError?: () => void;
  /** "thumb" serves the locally downscaled copy and only costs the frame one gated request;
   * "full" streams the panel-sized file as before. */
  variant?: "thumb" | "full";
  /** Device identity (sn): two frames can hold files with the same name. */
  scope?: string;
}) {
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [thumbMissed, setThumbMissed] = useState(false);
  const buildFor = useRef("");

  const box = useMemo(
    () =>
      ({
        ...StyleSheet.flatten(style),
        alignItems: "center",
        justifyContent: "center",
      }) as ViewStyle,
    [style],
  );

  useEffect(() => {
    setTries(0);
    setFailed(false);
    setMade(null);
    setThumbMissed(false);
    buildFor.current = "";
  }, [url, scope, variant]);

  const disk = variant === "thumb" && !thumbMissed ? made ?? localThumb(scope, url) : null;

  useEffect(() => {
    if (variant !== "thumb" || !url || disk || buildFor.current === url) return;
    buildFor.current = url;
    let cancelled = false;
    void buildThumb(scope, url, () => cancelled).then(
      (uri) => {
        if (!cancelled) setMade(uri);
      },
      () => {
        // No manipulator, dead link, or a file the frame will not serve: stream the original.
        if (!cancelled) setThumbMissed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [variant, url, scope, disk]);

  const retry = () => {
    setFailed(false);
    setTries(0);
    setThumbMissed(false);
    buildFor.current = "";
  };

  if (!url) return <View style={style} />;
  if (disk) {
    return (
      <Image
        source={{ uri: disk }}
        style={style}
        contentFit={contentFit}
        transition={200}
        onError={() => {
          // A cache file the OS reclaimed mid-session: the memo still points at it, so stream.
          setThumbMissed(true);
        }}
      />
    );
  }
  if (failed) {
    return (
      <Pressable style={box} onPress={retry} hitSlop={8}>
        <Ionicons name="refresh" size={16} color={palette.textSecondary} />
      </Pressable>
    );
  }
  // A thumb this cell could not build (no manipulator, the frame refused the transfer) falls
  // through to the streaming branch below, which has its own retries.
  if (variant === "thumb" && !thumbMissed) {
    return (
      <View style={box}>
        <ActivityIndicator size="small" color={palette.textSecondary} />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: tries ? `${url}?r=${tries}` : url }}
      style={style}
      contentFit={contentFit}
      cachePolicy="disk"
      transition={200}
      onError={() => {
        if (tries < RETRIES) {
          setTimeout(() => setTries((n) => n + 1), RETRY_DELAY);
          return;
        }
        setFailed(true);
        onError?.();
      }}
    />
  );
}
