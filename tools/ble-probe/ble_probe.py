#!/usr/bin/env python3
"""PC-side BLE probe for the digital photo frame (warptrek firmware).

Mirrors AI-App/src/ble: manufacturer 0x1ADF scan filter, FFF0/FFF1/FFF2,
F000/F001 wake, JSON + CRLF framing.

  python ble_probe.py scan [--timeout 10] [--all]
  python ble_probe.py probe [--address ADDR] [--seconds 5]
  python ble_probe.py wifi-scan [--address ADDR]
  python ble_probe.py connect --ssid SSID [--address ADDR] [--pwd PWD]
"""

import argparse
import asyncio
import codecs
import getpass
import json
import logging
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

from bleak import BleakClient, BleakScanner

MANUFACTURER_ID = 0x1ADF
SERVICE_MAIN = "0000fff0-0000-1000-8000-00805f9b34fb"
CHAR_NOTIFY = "0000fff1-0000-1000-8000-00805f9b34fb"
CHAR_WRITE = "0000fff2-0000-1000-8000-00805f9b34fb"
CHAR_WAKE = "0000f001-0000-1000-8000-00805f9b34fb"
TERM = "\r\n"

LOG_DIR = Path(__file__).resolve().parent / "logs"
log = logging.getLogger("ble-probe")
log_file: Path | None = None


def setup_logging(cmd: str) -> None:
    global log_file
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log_file = LOG_DIR / f"{datetime.now():%Y%m%d-%H%M%S}-{cmd}.log"
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%H:%M:%S")
    log.setLevel(logging.DEBUG)
    stream = logging.StreamHandler(sys.stdout)
    stream.setFormatter(fmt)
    file_handler = logging.FileHandler(log_file, encoding="utf-8")
    file_handler.setFormatter(fmt)
    log.addHandler(stream)
    log.addHandler(file_handler)


def matches_frame(adv) -> bool:
    md = adv.manufacturer_data or {}
    if MANUFACTURER_ID in md:
        return True
    for payload in md.values():
        # same dual-offset probe as src/ble/client.ts matchesManufacturer
        for off in (0, 2):
            if len(payload) >= off + 2:
                if int.from_bytes(payload[off : off + 2], "little") == MANUFACTURER_ID:
                    return True
    return False


def service_hint(adv) -> bool:
    return any(u.lower() == SERVICE_MAIN for u in (adv.service_uuids or []))


def adv_summary(device, adv) -> str:
    md = adv.manufacturer_data or {}
    md_hex = ", ".join(f"0x{k:04X}={v.hex()}" for k, v in md.items()) or "-"
    return (
        f"{device.address}  rssi={adv.rssi:>4}  name={adv.local_name or device.name or '-'!s:<20}"
        f"  frame_id={matches_frame(adv)!s:<5}  fff0={service_hint(adv)!s:<5}  mfr={md_hex}"
    )


async def scan(timeout: float) -> list[tuple[object, object]]:
    log.info(f"扫描 {timeout:.0f}s ...")
    discovered = await BleakScanner.discover(timeout=timeout, return_adv=True)
    rows = sorted(discovered.values(), key=lambda pair: pair[1].rssi, reverse=True)
    return rows


async def pick_address(explicit: str | None) -> str:
    if explicit:
        return explicit
    rows = await scan(10)
    frames = [pair for pair in rows if matches_frame(pair[1])]
    if not frames:
        raise SystemExit(
            "未发现相框：确认相框已开机、Windows 蓝牙已开启；若相框正被手机 App 连接，请先退开。"
        )
    if len(frames) > 1:
        print("\n发现多台候选，请用 --address 指定：")
        for device, adv in frames:
            print("  " + adv_summary(device, adv))
        raise SystemExit(2)
    device, adv = frames[0]
    print("使用设备: " + adv_summary(device, adv))
    return device.address


class FrameStream:
    def __init__(self) -> None:
        self.queue: asyncio.Queue = asyncio.Queue()
        self.decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self.buf = ""

    def on_notify(self, _char, data: bytearray) -> None:
        self.buf += self.decoder.decode(bytes(data))
        while TERM in self.buf:
            line, self.buf = self.buf.split(TERM, 1)
            line = line.strip()
            if not line:
                continue
            try:
                frame = json.loads(line)
            except json.JSONDecodeError:
                log.warning(f"非 JSON 帧: {line!r}")
                continue
            log.info("<- " + json.dumps(frame, ensure_ascii=False))
            self.queue.put_nowait(frame)

    async def next(self, timeout: float):
        return await asyncio.wait_for(self.queue.get(), timeout)


async def write_char(client: BleakClient, uuid: str, data: bytes) -> None:
    try:
        await client.write_gatt_char(uuid, data, response=True)
    except Exception as exc:
        log.warning(f"with-response 写失败({exc.__class__.__name__})，改用 without-response")
        await client.write_gatt_char(uuid, data, response=False)


async def open_frame(address: str) -> tuple[BleakClient, FrameStream]:
    log.info(f"连接 {address} ...")
    client = BleakClient(address, timeout=20)
    await client.connect()
    mtu = getattr(client, "mtu_size", None)
    log.info(f"已连接  mtu={mtu}")
    for service in client.services:
        if service.uuid.lower() in (SERVICE_MAIN, "0000f000-0000-1000-8000-00805f9b34fb"):
            for char in service.characteristics:
                log.info(f"  char {char.uuid} props={char.properties}")
    stream = FrameStream()
    await client.start_notify(CHAR_NOTIFY, stream.on_notify)
    log.info("FFF1 通知已订阅")
    return client, stream


async def wake(client: BleakClient, delay: float) -> None:
    log.info(f"唤醒 F001: 01 -> {delay * 1000:.0f}ms -> 00")
    await write_char(client, CHAR_WAKE, b"\x01")
    await asyncio.sleep(delay)
    await write_char(client, CHAR_WAKE, b"\x00")


async def send_cmd(client: BleakClient, payload: dict, chunk_size: int = 180) -> None:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + TERM
    data = body.encode("utf-8")
    shown = {k: ("***" if k.lower() in {"pwd", "password"} else v) for k, v in payload.items()}
    log.info(f"-> {json.dumps(shown, ensure_ascii=False)}  ({len(data)} bytes)")
    if len(data) <= chunk_size:
        await write_char(client, CHAR_WRITE, data)
        return
    count = (len(data) + chunk_size - 1) // chunk_size
    log.info(f"超长帧，分 {count} 片写入（每片 {chunk_size} 字节）")
    for offset in range(0, len(data), chunk_size):
        await write_char(client, CHAR_WRITE, data[offset : offset + chunk_size])
        await asyncio.sleep(0.02)


async def cmd_scan(args) -> None:
    rows = await scan(args.timeout)
    if not rows:
        print("没有发现任何 BLE 设备。")
        return
    print(f"\n发现 {len(rows)} 个 BLE 设备：")
    for device, adv in rows:
        if args.all or matches_frame(adv) or service_hint(adv):
            print("  " + adv_summary(device, adv))
        elif args.all:
            print("  " + adv_summary(device, adv))


async def cmd_probe(args) -> None:
    address = await pick_address(args.address)
    client, stream = await open_frame(address)
    try:
        await wake(client, args.wake_delay)
        await send_cmd(client, {"cmd": "getInfo"})
        deadline = time.monotonic() + args.seconds
        greet = None
        while time.monotonic() < deadline:
            try:
                frame = await stream.next(deadline - time.monotonic())
            except (asyncio.TimeoutError, TimeoutError):
                break
            if frame.get("msg") == "greet":
                greet = frame
        if greet:
            data = greet.get("data", {})
            print("\n== greet ==")
            print(json.dumps(greet, ensure_ascii=False, indent=2))
            print(f"sip={data.get('sip')}  ver={data.get('ver')}  board={data.get('board')}  batt={data.get('batt')}")
        else:
            print("\n未收到 greet（getInfo 无回包）")
    finally:
        await client.disconnect()
        log.info("已断开")


async def cmd_wifi_scan(args) -> None:
    address = await pick_address(args.address)
    client, stream = await open_frame(address)
    chunks: dict[int, dict] = {}
    total = None
    merged: list[dict] = []
    try:
        await wake(client, args.wake_delay)
        await send_cmd(client, {"cmd": "scanWifi"})
        deadline = time.monotonic() + args.timeout
        while time.monotonic() < deadline:
            try:
                frame = await stream.next(deadline - time.monotonic())
            except (asyncio.TimeoutError, TimeoutError):
                break
            if frame.get("msg") != "scanWifi":
                continue
            total = frame.get("total", total)
            chunks[frame.get("index", 0)] = frame
            if total and len(chunks) >= total:
                break
        print(f"\n== scanWifi 分页: total={total} 收到={len(chunks)} ==")
        for idx in sorted(chunks):
            for net in chunks[idx].get("list", []):
                merged.append(net)
        merged.sort(key=lambda n: n.get("r", -999), reverse=True)
        for net in merged:
            print(f"  {net.get('r'):>4} dBm  {net.get('s')}")
        print(f"共 {len(merged)} 个网络")
    finally:
        await client.disconnect()
        log.info("已断开")


def http_get(ip: str, path: str) -> None:
    opener = build_opener(ProxyHandler({}))
    url = f"http://{ip}{path}"
    started = time.monotonic()
    try:
        with opener.open(Request(url), timeout=8) as resp:
            body = resp.read(2000).decode("utf-8", "replace")
            cost = (time.monotonic() - started) * 1000
            print(f"\nGET {url} -> {resp.status}  {cost:.0f}ms")
            print(body[:1200])
    except (URLError, TimeoutError, OSError) as exc:
        cost = (time.monotonic() - started) * 1000
        print(f"\nGET {url} -> 失败 {cost:.0f}ms: {exc}")


async def cmd_connect(args) -> None:
    address = await pick_address(args.address)
    ssid = args.ssid
    pwd = args.pwd
    if pwd is None:
        pwd = os.environ.get("FRAME_WIFI_PWD")
        if pwd is not None:
            log.info(f"密码来自环境变量 FRAME_WIFI_PWD（{len(pwd)} 字符）")
    if pwd is None:
        pwd = getpass.getpass(f"Wi-Fi「{ssid}」密码: ")
    log.info(f"目标 {address}，凭据就绪，开始连接")
    client, stream = await open_frame(address)
    try:
        await wake(client, args.wake_delay)
        await send_cmd(client, {"cmd": "connWiFi", "ssid": ssid, "pwd": pwd})
        deadline = time.monotonic() + args.timeout
        sip = None
        while time.monotonic() < deadline:
            try:
                frame = await stream.next(deadline - time.monotonic())
            except (asyncio.TimeoutError, TimeoutError):
                break
            if frame.get("msg") == "greet":
                sip = frame.get("data", {}).get("sip")
                if sip and sip != "0.0.0.0":
                    print(f"\n配网成功 sip={sip}")
                    break
        if not sip or sip == "0.0.0.0":
            print(f"\n{args.timeout:.0f}s 内未拿到有效 IP（sip={sip}），检查 SSID/密码/2.4GHz")
            return
        if not args.no_http:
            for path in ("/deviceInfo", "/whistle", "/gallery/list"):
                http_get(sip, path)
    finally:
        await client.disconnect()
        log.info("已断开")


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="电子相框 BLE 配网探测（复刻 App 协议）")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_scan = sub.add_parser("scan", help="扫描 BLE 设备")
    p_scan.add_argument("--timeout", type=float, default=10)
    p_scan.add_argument("--all", action="store_true", help="显示全部设备，不只相框候选")
    p_scan.set_defaults(func=cmd_scan, name="scan")

    p_probe = sub.add_parser("probe", help="连接、唤醒并读取 getInfo")
    p_probe.add_argument("--address")
    p_probe.add_argument("--seconds", type=float, default=5)
    p_probe.add_argument("--wake-delay", type=float, default=0.05)
    p_probe.set_defaults(func=cmd_probe, name="probe")

    p_wifi = sub.add_parser("wifi-scan", help="让相框扫描附近 Wi-Fi")
    p_wifi.add_argument("--address")
    p_wifi.add_argument("--timeout", type=float, default=10)
    p_wifi.add_argument("--wake-delay", type=float, default=0.05)
    p_wifi.set_defaults(func=cmd_wifi_scan, name="wifi-scan")

    p_conn = sub.add_parser("connect", help="下发 Wi-Fi 凭据并验证 HTTP")
    p_conn.add_argument("--address")
    p_conn.add_argument("--ssid", required=True)
    p_conn.add_argument("--pwd", help="不传则读 FRAME_WIFI_PWD 环境变量，再不行才交互输入")
    p_conn.add_argument("--timeout", type=float, default=25)
    p_conn.add_argument("--wake-delay", type=float, default=0.05)
    p_conn.add_argument("--no-http", action="store_true")
    p_conn.set_defaults(func=cmd_connect, name="connect")

    args = parser.parse_args()
    setup_logging(args.name)
    log.info(f"日志文件: {log_file}")
    try:
        asyncio.run(args.func(args))
    except KeyboardInterrupt:
        print("\n已中断")
    finally:
        print(f"日志: {log_file}")


if __name__ == "__main__":
    main()
