import axios, { AxiosInstance } from "axios";

// The frame's HTTP server is serial: deviceInfo can take ~3s while a cover
// image is transferring, so requests need headroom beyond the idle latency.
const DEVICE_TIMEOUT = 12000;

/**
 * Keepalive is owned solely by DeviceProvider's foreground 30s /whistle timer;
 * a per-request interceptor whistle here only added traffic to the serial
 * server and doubled the queue during album bursts.
 */
export function deviceClient(ip: string, token?: string): AxiosInstance {
  return axios.create({
    baseURL: `http://${ip}`,
    timeout: DEVICE_TIMEOUT,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}