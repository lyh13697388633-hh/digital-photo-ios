import { FRAME_TERMINATOR } from "./constants";
import type { BleNotification, CmdReply, ScanWifiChunk } from "./constants";

export function encodeFrame(payload: unknown): string {
  return JSON.stringify(payload) + FRAME_TERMINATOR;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function fromBase64(b64: string): string {
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Slices raw bytes rather than strings: decoding each chunk on its own turns any
 * multi-byte character that straddles a boundary (a Chinese SSID, an MTU of 23)
 * into U+FFFD, and the frame then carries a password the frame cannot match.
 */
export function chunkByMtu(text: string, mtu: number): Uint8Array[] {
  const maxBytes = Math.max(20, mtu - 3);
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += maxBytes) {
    chunks.push(bytes.slice(offset, offset + maxBytes));
  }
  return chunks;
}

/** Never let a Wi-Fi passphrase reach logcat, even inside a debug echo. */
export function redactSecrets(text: string): string {
  return text.replace(/"(pwd|password)"\s*:\s*"[^"]*"/g, '"$1":"***"');
}

/**
 * FFF1 notifications arrive as \r\n-terminated JSON frames that may be split
 * across MTU-sized chunks, so buffer partial data until a terminator shows up.
 */
export class FrameBuffer {
  private pending = "";

  push(raw: string): BleNotification[] {
    this.pending += raw;
    const out: BleNotification[] = [];
    let idx: number;
    while ((idx = this.pending.indexOf(FRAME_TERMINATOR)) !== -1) {
      const frame = this.pending.slice(0, idx);
      this.pending = this.pending.slice(idx + FRAME_TERMINATOR.length);
      const trimmed = frame.trim();
      if (!trimmed) continue;
      try {
        out.push(JSON.parse(trimmed) as BleNotification);
      } catch (e) {
        console.warn(`[ble] 丢弃无法解析的帧: ${(e as Error).message} · ${redactSecrets(trimmed).slice(0, 160)}`);
      }
    }
    return out;
  }

  reset() {
    this.pending = "";
  }
}

/** scanWifi results are paginated by the firmware; merge until all indices arrive. */
export class ScanWifiAssembler {
  private chunks = new Map<number, ScanWifiChunk>();
  private total = 0;
  private lastChunkAt = 0;

  feed(chunk: ScanWifiChunk): { s: string; r: number }[] | null {
    this.total = chunk.total;
    this.chunks.set(chunk.index, chunk);
    this.lastChunkAt = Date.now();
    if (this.chunks.size < this.total) return null;
    const merged = this.collect();
    this.reset();
    return merged;
  }

  /**
   * Whatever has arrived so far. A dropped chunk used to mean the whole scan was
   * thrown away and the user watched a spinner time out.
   */
  snapshot(): { list: { s: string; r: number }[]; complete: boolean; idleMs: number } {
    return {
      list: this.collect(),
      complete: this.total > 0 && this.chunks.size >= this.total,
      idleMs: this.lastChunkAt ? Date.now() - this.lastChunkAt : 0,
    };
  }

  private collect(): { s: string; r: number }[] {
    const merged: { s: string; r: number }[] = [];
    for (let i = 0; i < this.total; i++) {
      const part = this.chunks.get(i);
      if (part) merged.push(...part.list);
    }
    return merged;
  }

  reset() {
    this.chunks.clear();
    this.total = 0;
    this.lastChunkAt = 0;
  }
}

export function isGreet(n: BleNotification): n is import("./constants").GreetPayload {
  return (n as { msg?: string }).msg === "greet";
}

export function isScanWifi(n: BleNotification): n is ScanWifiChunk {
  return (n as { msg?: string }).msg === "scanWifi";
}

/**
 * The frame answers commands out of band, e.g. connWiFi replies with
 * `{"msg":"connWiFi","result":"wifi_timeout"}` about 7s after the write. Treating
 * that as an unknown notification loses the only real failure reason we get.
 */
export function isCmdReply(n: BleNotification): n is CmdReply {
  const reply = n as CmdReply;
  return typeof reply.result === "string" && reply.msg !== "greet";
}
