const { withAndroidManifest } = require("@expo/config-plugins");

const DROP = ["android.permission.RECORD_AUDIO", "android.permission.CAMERA"];

module.exports = function withCleartext(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    // The frame is a plain-HTTP LAN server; SDK 55 no longer injects this from app.json.
    manifest.application[0].$["android:usesCleartextTraffic"] = "true";
    // This app never records audio or uses the camera; drop permissions pulled in by deps.
    manifest["uses-permission"] = (manifest["uses-permission"] ?? []).filter(
      (p) => !DROP.includes(p.$["android:name"]),
    );
    return cfg;
  });
};
