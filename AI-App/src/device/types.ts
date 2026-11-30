export interface DeviceInfo {
  name: string;
  version: string;
  type: string;
  sn: string;
  bt_mac: string;
  board_model: string;
  screen_model: string;
  battery: number;
  fs_ready: boolean;
  total_size: number;
  free_size: number;
  sleep_duration: number;
  max_idle: number;
  idx_wake_sens: number;
  network_type: number;
  width: number;
  height: number;
  sta_ssid: string;
  sta_ip: string;
  image: string;
  next_time: number;
  gallery: string;
  playlist: string;
  play_type: number;
  play_duration?: number;
  beep_on?: boolean;
  time: number;
}

export interface GalleryImage {
  name: string;
  size: number;
  time: number;
}

export interface UploadFileResult {
  path: string;
  status: string;
  size: number;
}

export interface UploadResponse {
  status: number;
  files: UploadFileResult[];
}

export interface PlaylistItem {
  name: string;
  duration: number;
  time: string;
}

export interface Playlist {
  name: string;
  type: "time" | "duration";
  time_offset: number;
  list: PlaylistItem[];
}

export interface ShowPayload {
  play_type: 0 | 1 | 2;
  image: string;
  gallery?: string;
  playlist?: string;
  duration?: number;
  dither?: number;
}

export interface SettingsPayload {
  name?: string;
  sleep_duration?: number;
  max_idle?: number;
  idx_wake_sens?: number;
  beep_on?: boolean;
  mdns_on?: boolean;
  pushOn?: boolean;
}
