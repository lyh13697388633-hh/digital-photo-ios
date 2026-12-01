import { deviceClient } from "./client";
import type {
  DeviceInfo,
  GalleryImage,
  Playlist,
  PlaylistItem,
  SettingsPayload,
  ShowPayload,
  UploadFileResult,
} from "./types";

export function compareVersion(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export interface PickedFile {
  uri: string;
  name: string;
  size: number;
}

/** Older builds cached fitted copies here; kept hidden and never reused. */
export const LEGACY_FIT_CACHE_GALLERY = "appcache";

/** Hidden gallery holding screen-fitted copies pushed by 播放此照片. */
export const FIT_CACHE_GALLERY = "appcache_v2";

/** Dedicated album for AI-generated images; display name resolves to t("AI 创意"). */
export const AI_ALBUM_DIR = "ai";

export function isFitCacheGallery(name: string): boolean {
  return name === LEGACY_FIT_CACHE_GALLERY || name === FIT_CACHE_GALLERY;
}

/** Firmware reports `0.0.0.0` while it is still re-associating; adopting it would poison
 * every image URL built from the record. */
export function pickIp(staIp: string | undefined, fallback: string): string {
  return staIp && staIp !== "0.0.0.0" ? staIp : fallback;
}

export class DeviceApi {
  private http;

  constructor(
    readonly ip: string,
    private token?: string,
  ) {
    this.http = deviceClient(ip, token);
  }

  /**
   * `/gallery` returns directory names decoded (设备1's default album is literally 相册), but the
   * firmware's HTTP parser aborts the connection on raw non-ASCII bytes in the request line
   * (curl: (52) empty reply) and answers the percent-encoded form with 200.
   */
  imageUrl(path: string): string {
    const clean = path.startsWith("/") ? path : `/${path}`;
    return `http://${this.ip}${clean.split("/").map(encodeURIComponent).join("/")}`;
  }

  async deviceInfo(): Promise<DeviceInfo> {
    const { data } = await this.http.get<DeviceInfo>("/deviceInfo");
    return data;
  }

  async whistle(): Promise<void> {
    await this.http.get("/whistle");
  }

  /** Firmware returns [{name:"default"}]; older builds may return plain strings. */
  async galleryList(): Promise<string[]> {
    return (await this.rawGalleryList()).filter((n) => !isFitCacheGallery(n));
  }

  private async rawGalleryList(): Promise<string[]> {
    const { data } = await this.http.get<unknown>("/gallery/list");
    const raw = Array.isArray(data)
      ? data
      : ((data as { data?: unknown[]; galleries?: unknown[]; list?: unknown[] }).data ??
        (data as { galleries?: unknown[] }).galleries ??
        (data as { list?: unknown[] }).list ??
        []);
    return raw
      .map((item) => (typeof item === "string" ? item : (item as { name?: string }).name ?? ""))
      .filter((name) => name.length > 0);
  }

  async ensureGallery(name: string): Promise<void> {
    const list = await this.rawGalleryList();
    if (!list.includes(name)) await this.createGallery(name);
  }

  /** Firmware ignores offset/limit and returns an unreliable total: fetch everything. */
  async gallery(name: string): Promise<GalleryImage[]> {
    const { data } = await this.http.get<{ data?: GalleryImage[] }>("/gallery", {
      params: {
        gallery_name: name,
        offset: 0,
        limit: 10000,
        full: "",
        thumb: "",
        show_full_path: true,
      },
    });
    return data.data ?? [];
  }

  async createGallery(name: string): Promise<void> {
    await this.http.put("/gallery", null, { params: { name } });
  }

  async deleteGallery(name: string): Promise<void> {
    await this.http.delete("/gallery", { params: { name } });
  }

  /**
   * One POST per image, because the frame's HTTP server is serial. A weak link
   * (measured sta_rssi -86) drops individual POSTs rather than the whole batch, so a
   * failed file is retried and then skipped instead of aborting everything behind it.
   * Throws only when nothing at all landed.
   */
  async uploadImages(
    gallery: string,
    files: PickedFile[],
    onProgress?: (done: number, total: number, note?: string) => void,
  ): Promise<{ results: UploadFileResult[]; failed: string[] }> {
    const results: UploadFileResult[] = [];
    const failed: string[] = [];
    let lastError: unknown = null;
    for (let i = 0; i < files.length; i++) {
      let delivered = false;
      // The frame tears its HTTP channel down `max_idle` seconds after the last
      // request, and fitting a batch of files takes longer than that, so later
      // uploads can be waiting on a sleeping device rather than a slow transfer.
      // Nudge it awake per file, with a budget far shorter than the upload's.
      await this.http.get("/whistle", { timeout: 3000 }).catch(() => undefined);
      for (let attempt = 0; attempt < 2 && !delivered; attempt++) {
        // A 60s timeout on a weak link is already conclusive; two attempts keep the
        // worst case per image at about two minutes instead of three.
        onProgress?.(i, files.length, attempt === 0 ? files[i].name : `${files[i].name} 重试中`);
        // A sent FormData is consumed, so each retry rebuilds it.
        const form = new FormData();
        form.append("image[]", {
          uri: files[i].uri,
          name: files[i].name,
          type: "image/jpeg",
        } as unknown as Blob);
        try {
          const { data } = await this.http.post<{ files?: UploadFileResult[] }>(
            "/image/uploadMulti",
            form,
            {
              params: { gallery, override: 1 },
              headers: { "Content-Type": "multipart/form-data" },
              timeout: 60000,
            },
          );
          // top-level status is unstable; per-file status is authoritative
          results.push(...(data.files ?? []));
          delivered = true;
          lastError = null;
        } catch (e) {
          console.warn(`[upload] ${files[i].name} 第 ${attempt + 1} 次失败: ${(e as Error).message}`);
          lastError = e;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 1000));
        }
      }
      if (!delivered) failed.push(files[i].name);
      onProgress?.(i + 1, files.length);
    }
    if (failed.length === files.length && lastError) throw lastError;
    return { results, failed };
  }

  // firmware only honors the first `image` param and expects a bare file name,
  // but gallery names come back as full paths (show_full_path) — strip the dir
  async deleteImages(images: string[], gallery?: string): Promise<void> {
    for (const img of images) {
      const params = new URLSearchParams();
      params.set("image", img.split("/").pop() || img);
      if (gallery) params.set("gallery", gallery);
      await this.http.post(`/image/delete?${params.toString()}`);
    }
  }

  async getPlaylist(name: string): Promise<Playlist> {
    const { data } = await this.http.get<Playlist>("/playlist", { params: { name } });
    return {
      ...data,
      list: (data.list ?? []).map((item) => ({
        ...item,
        // firmware returns duration as a string
        duration: Number(item.duration) || 0,
      })) as PlaylistItem[],
    };
  }

  async putPlaylist(payload: {
    name: string;
    type: "time" | "duration";
    duration_type?: number;
    time_offset?: number;
    list: { name: string; time?: string; duration?: number }[];
  }): Promise<void> {
    await this.http.put("/playlist", payload);
  }

  async show(payload: ShowPayload): Promise<void> {
    await this.http.post("/show", payload);
  }

  /** Firmware takes ~50s to actually switch; callers must not promise instant change. */
  async showNext(): Promise<void> {
    await this.http.post("/showNext");
  }

  async stop(): Promise<void> {
    await this.http.post("/stop");
  }

  /** v1.6.0+: also wipes rotation settings, leaving play_type=0 with no current image. */
  async clearScreen(): Promise<void> {
    await this.http.post("/clearScreen");
  }

  /** v1.7.9+: clears images/playlists and resets Wi-Fi + Bluetooth. */
  async restore(): Promise<void> {
    await this.http.post("/restore");
  }

  async settings(payload: SettingsPayload): Promise<void> {
    await this.http.post("/settings", payload);
  }

  supportsStop(version: string): boolean {
    return compareVersion(version, "1.8.26") >= 0;
  }

  supportsChangeMode(version: string): boolean {
    return compareVersion(version, "1.7.2") >= 0;
  }
}
