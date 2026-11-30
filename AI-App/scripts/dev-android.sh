#!/bin/bash
# 电子相框 App · Android 真机调试（USB + adb reverse）
#
# 用法:
#   scripts/dev-android.sh usb       # 查看/接入 USB 设备到 WSL（usbipd）
#   scripts/dev-android.sh install   # 首次：编译并安装 dev client 到手机
#   scripts/dev-android.sh           # 日常：adb reverse + 启动 Metro，手机打开 dev client 即热更新
set -e
cd "$(dirname "$0")/.."

export JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}
export ANDROID_HOME=${ANDROID_HOME:-$HOME/android-sdk}
export PATH=$PATH:$ANDROID_HOME/platform-tools

# prebuild --clean 会把 wrapper 重置回官方源，这里自愈为国内镜像
sed -i 's|services.gradle.org/distributions|mirrors.cloud.tencent.com/gradle|' \
  android/gradle/wrapper/gradle-wrapper.properties
sed -i 's|networkTimeout=10000|networkTimeout=120000|' \
  android/gradle/wrapper/gradle-wrapper.properties

if [ "$1" = "usb" ]; then
  echo "== Windows 侧 USB 设备（需手机已开 USB 调试并连到 Windows）=="
  usbipd.exe list
  echo
  echo "首次使用，在 Windows【管理员】PowerShell 执行一次:"
  echo "    usbipd bind --busid <上表中的 BUSID>"
  echo "之后每次调试，在本终端执行:"
  echo "    usbipd.exe attach --wsl --busid <BUSID>"
  exit 0
fi

echo "== 已连接设备 =="
adb devices

echo "== adb reverse: 手机 localhost:8081 -> 本机 Metro =="
adb reverse tcp:8081 tcp:8081

if [ "$1" = "install" ]; then
  echo "== 编译并安装 dev client =="
  npx expo run:android
else
  echo "== 启动 Metro（--localhost 配合 adb reverse）=="
  npx expo start --localhost
fi
