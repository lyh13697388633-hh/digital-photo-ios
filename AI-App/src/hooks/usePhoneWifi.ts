import { useEffect, useState } from "react";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";

export interface PhoneWifi {
  /** True on Wi-Fi; false on cellular/none; null before the first report. */
  onWifi: boolean | null;
  /** SSID when the OS exposes it (Android needs location on + permission). */
  ssid: string | null;
  /** IPv4 address, used as a fallback when the SSID is redacted. */
  ip: string | null;
}

function read(state: NetInfoState): PhoneWifi {
  const details = state.details as { ssid?: string | null; ipAddress?: string | null } | null;
  const ssid = details?.ssid && details.ssid !== "<unknown ssid>" ? details.ssid : null;
  return {
    onWifi: state.type === "wifi" && state.isConnected === true,
    ssid,
    ip: details?.ipAddress ?? null,
  };
}

export function usePhoneWifi(): PhoneWifi {
  const [wifi, setWifi] = useState<PhoneWifi>({ onWifi: null, ssid: null, ip: null });

  useEffect(() => {
    let alive = true;
    NetInfo.fetch()
      .then((s) => {
        if (alive) setWifi(read(s));
      })
      .catch(() => undefined);
    const unsub = NetInfo.addEventListener((s) => setWifi(read(s)));
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  return wifi;
}

/** Same /24 as the frame ⇒ almost certainly the same LAN. */
export function sameSubnet(a?: string | null, b?: string | null): boolean | null {
  if (!a || !b) return null;
  const pa = a.split(".");
  const pb = b.split(".");
  if (pa.length !== 4 || pb.length !== 4) return null;
  return pa.slice(0, 3).join(".") === pb.slice(0, 3).join(".");
}
