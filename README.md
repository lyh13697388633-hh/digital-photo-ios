# 电子相框 App（digital-photo-frame）

电子相框（warptrek 固件）的配套手机应用。App **免登录、纯本地局域网**管理相框：通过蓝牙（BLE）完成配对与配网，之后在局域网内通过 HTTP 直接控制相框的相册、照片与轮播。

> 本期目标平台：**Android 真机**。iOS、扫码配对、AI 云端生成为后期规划（见文末）。
> `AI-Admin-System/` 为后台管理系统，**本期 App 运行不依赖它**，保留用于后期 AI 创意云端能力。

---

## 仓库结构

```
digital-photo-frame/
├── AI-App/                   # 手机端应用（Expo SDK 55 + React Native 0.83）
│   ├── app/                  # Expo Router 页面（文件系统路由）
│   │   ├── index.tsx         # 入口：有设备 → 首页 Tab，无设备 → 添加设备
│   │   ├── onboarding.tsx    # 添加设备（扫码配对置灰 / 搜索周边设备）
│   │   ├── scan.tsx          # BLE 扫描 → 连接 → 唤醒 → Wi-Fi 配网
│   │   ├── (tabs)/           # 底部 Tab：首页 / AI 创意 / 我的
│   │   ├── album/[name].tsx  # 相册详情（网格 / 多选删除 / 添加图片 / 轮播入口）
│   │   ├── albums.tsx        # 相册管理（新建 / 删除 / 本机中文重命名）
│   │   ├── slideshow.tsx     # 轮播设置（间隔 / 顺序 / 照片子集 / 开始停止）
│   │   ├── devices.tsx       # 设备管理（多设备切换）
│   │   └── device/[sn].tsx   # 设备设置（名称 / 休眠 / 空闲 / 提示音 / 解绑）
│   ├── src/
│   │   ├── ble/              # BLE 协议层（扫描过滤 / MTU / 唤醒 / 分帧 / 拼包）
│   │   ├── device/           # 设备 HTTP 客户端与接口封装（含固件兼容处理）
│   │   ├── store/            # AsyncStorage 设备注册表 / 相册中文名映射
│   │   ├── providers/        # AppProvider（Query+Paper）/ DeviceProvider（当前设备）
│   │   ├── hooks/            # useDeviceData / useNetworkStatus
│   │   ├── components/       # ScreenHeader / DeviceImage / WifiConfigDialog
│   │   ├── theme/            # 暖米色 + 陶土色 MD3 主题（对齐设计稿）
│   │   └── api/queryClient.ts
│   ├── plugins/withCleartext.js  # 本地 config plugin：注入明文 HTTP + 裁剪权限
│   ├── scripts/dev-android.sh    # 真机调试脚本（usbipd / adb reverse / Metro）
│   ├── android/              # prebuild 生成的原生工程（已 gitignore，勿手改）
│   └── app.json              # Expo 配置（权限 / 插件）
├── AI-Admin-System/          # 后台管理系统（Next.js，本期不参与 App 运行）
└── README.md
```

---

## 技术栈

| 层级 | 选型 |
|------|------|
| 框架 | Expo SDK 55 + React Native 0.83（新架构）+ expo-router |
| 原生扩展 | expo-dev-client（Development Build，**不使用 Expo Go**）+ react-native-ble-plx |
| UI | react-native-paper（MD3）+ 自定义暖色主题 |
| 数据请求 | axios（设备 HTTP）+ @tanstack/react-query |
| 图片 | expo-image（磁盘缓存）+ expo-image-picker（多选上传） |
| 本地存储 | @react-native-async-storage/async-storage（设备注册表 / 相册中文名） |
| 语言 | TypeScript 5（strict） |

**为什么不能用 Expo Go**：BLE 是第三方原生模块，Expo Go 不打包；且 Expo Go 的 SDK 55 版本尚未上架。必须使用 Development Build（`expo-dev-client`）。

---

## 架构说明

### 双通道模型

```
手机 ──BLE(GATT)──> 相框        配对 / 唤醒 / 配网 / 扫描 Wi-Fi
手机 ──HTTP(局域网)──> 相框      相册 / 照片 / 轮播 / 设置（http://{设备IP}）
```

- BLE 连接成功后，相框通过 `greet` 通知广播自己的局域网 IP（`data.sip`），App 据此切换到 HTTP 通道并写入本地设备注册表。
- 每台设备一个 `DeviceApi` 实例（`src/device/api.ts`），baseURL 为 `http://{ip}`，超时 8s。

### BLE 协议要点（src/ble/）

| 项 | 值 |
|----|----|
| 扫描过滤 | 厂商 ID `0x1ADF`（兼容 Android/iOS 不同偏移，见 `client.ts`） |
| 主服务 / 通知 / 写入 | `FFF0` / `FFF1` / `FFF2` |
| 硬件服务 / 唤醒 | `F000` / `F001`（写 `0x01` → 等 1ms → 写 `0x00`） |
| MTU | Android 手动协商 240；iOS 自动（按 500 处理） |
| 写帧格式 | JSON 字符串 + `\r\n` 结尾，按 MTU 分片 |
| 收帧 | FFF1 通知按 `\r\n` 切帧；`scanWifi` 结果按 `total/index` 拼包 |
| 关键指令 | `setSSID` / `connWiFi` / `connWiFiAuto` / `scanWifi` / `getInfo` / `changeMode` / `setLog` |

### 设备 HTTP 接口（src/device/api.ts）

| 方法 | 路径 | 用途 |
|------|------|------|
| GET | `/deviceInfo` | 设备名 / 电量 / Wi-Fi / 当前图 / 播放状态 / 固件版本 |
| GET | `/whistle` | 保活（防止空闲断链） |
| GET | `/gallery/list` | 相册目录名列表 |
| GET/PUT/DELETE | `/gallery` | 相册内图片 / 新建相册 / 删除相册 |
| POST | `/image/uploadMulti` | 多图上传（multipart 字段 `image[]`，`override=1`） |
| POST | `/image/delete` | 批量删除图片 |
| GET/PUT | `/playlist` | 读取 / 写入播放列表 |
| POST | `/show` | 开始播放（`play_type` 0 单图 / 1 相册 / 2 列表） |
| POST | `/showNext` | 下一张（**约 50s 后才生效**） |
| POST | `/stop` | 停止轮播（需固件 ≥ 1.8.26） |
| POST | `/settings` | 名称 / 休眠 / 空闲 / 提示音等 |

### 固件兼容要点（已内置到代码，改动时勿破坏）

1. `max_idle` 默认 60s，空闲即断 HTTP → 客户端自动 `/whistle` 保活；GET 失败时 BLE 唤醒后重试一次。
2. `/gallery` 的 `offset/limit` 无效、`total` 不可靠、`thumb` 为空 → 一次取全量、用数组长度计数、用完整路径渲染、App 本地分页。
3. `/image/uploadMulti` 顶层 `status` 不稳定 → 以 `files[].status` 为准。
4. `/playlist` 的 `duration` 返回字符串 → 读取时转数字。
5. 设备目录名仅 ASCII → 中文展示名按 `SN::目录名` 存本机（`src/store/devices.ts`）。
6. `/settings` 的 `name` ≤ 10 字节 → 前端按字节校验。
7. `/stop` 需 ≥ 1.8.26、`changeMode` 需 ≥ 1.7.2 → 按 `version` 做能力开关。
8. `/playList/duationType` 标准固件不保证 → 不依赖（随机播放仅作提示）。

---

## 开发环境搭建（WSL2 / Linux）

### 前置要求

| 工具 | 版本 | 说明 |
|------|------|------|
| Node.js | 20+（本机 24 可用） | nvm 管理；需软链到 `/usr/local/bin/node` 供 Gradle 调用 |
| JDK | 17 | Gradle 构建必需 |
| Android SDK | platform-36 + build-tools 36 + platform-tools | 安装到 `~/android-sdk` |
| usbipd-win | 5.x（Windows 侧） | WSL2 访问 USB 手机的桥梁 |
| Git | 2.x | 版本管理 |

### 一次性安装

```bash
# 1. JDK + 解包工具
sudo apt-get update && sudo apt-get install -y openjdk-17-jdk-headless unzip

# 2. Android SDK
mkdir -p ~/android-sdk/cmdline-tools
curl -fsSL -o /tmp/cmdline.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q /tmp/cmdline.zip -d /tmp/cmdline-extract
mv /tmp/cmdline-extract/cmdline-tools ~/android-sdk/cmdline-tools/latest
yes | ~/android-sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$HOME/android-sdk --licenses
~/android-sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$HOME/android-sdk \
  "platform-tools" "platforms;android-36" "build-tools;36.0.0"

# 3. 环境变量（写入 ~/.bashrc）
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME=$HOME/android-sdk
export PATH=$PATH:$ANDROID_HOME/platform-tools

# 4. node 软链（Gradle 构建会调用 node，nvm 路径不在非交互 PATH）
sudo ln -sf "$(which node)" /usr/local/bin/node

# 5. Gradle 国内镜像（本机级，不污染仓库）
#    ~/.gradle/init.d/mirrors.gradle  → 阿里云 Maven（google/public/central/gradle-plugin）
#    android/gradle/wrapper/gradle-wrapper.properties → 发行版改腾讯镜像
#    （scripts/dev-android.sh 每次运行会自动修复被 prebuild 重置的 wrapper 配置）

# 6. Windows 侧安装 usbipd（WSL2 看不到 USB，必须装）
winget install --exact --id dorssel.usbipd-win
```

### 安装 App 依赖并生成原生工程

```bash
cd AI-App
npm install
npx expo prebuild --platform android --clean --no-install
```

> `android/` 由 prebuild 生成且已 gitignore。**不要手改 `android/` 下的文件**；需要改原生配置时改 `app.json` 或 `plugins/` 下的 config plugin 后重新 prebuild。

---

## 真机调试（Android）

### 第一步：把手机 USB 接入 WSL

```bash
cd AI-App
scripts/dev-android.sh usb        # 列出 Windows 侧 USB 设备，查看 BUSID
```

首次使用需在 **Windows 管理员 PowerShell** 执行一次：

```powershell
usbipd bind --busid <BUSID>
```

之后每次调试在本终端执行：

```bash
usbipd.exe attach --wsl --busid <BUSID>
```

手机需开启「开发者选项 → USB 调试」。

### 第二步：首次安装 dev client

```bash
scripts/dev-android.sh install    # 编译并安装 Development Build 到手机
```

### 第三步：日常开发

```bash
scripts/dev-android.sh            # adb reverse tcp:8081 + 启动 Metro(--localhost)
```

脚本已自动完成：修复 Gradle 镜像配置 → `adb devices` → `adb reverse tcp:8081 tcp:8081` → 启动 Metro。手机上打开 dev client 即加载 JS，**改 JS/TS 代码热更新，无需重装 APK**。

### 何时需要重新 install

- 修改 `app.json`（权限 / 插件）或 `plugins/`
- 增删原生依赖（如新增 expo 模块）
- 执行过 `npx expo prebuild --clean`

仅改 JS/TS/样式 → 热更新即可。

### 验证构建（不连手机）

```bash
cd AI-App/android && ./gradlew assembleDebug
# 产物：AI-App/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 日常开发

### 类型检查

```bash
cd AI-App && npx tsc --noEmit
```

### 添加新页面

1. 在 `AI-App/app/` 下新建 `.tsx`（expo-router 文件路由）；动态参数用 `app/xxx/[param].tsx`
2. 在 `app/_layout.tsx` 的 `Stack` 中注册
3. 页面统一使用 `ScreenHeader` 提供返回栏，颜色取自 `src/theme`

### 添加新设备接口

1. 在 `src/device/types.ts` 定义请求/响应类型
2. 在 `src/device/api.ts` 的 `DeviceApi` 中加方法（注意固件兼容要点）
3. 页面侧用 `@tanstack/react-query` 封装到 `src/hooks/useDeviceData.ts`

### 添加新 BLE 指令

1. 在 `src/ble/constants.ts` 的 `BleCommand` 联合类型中加成员
2. 通过 `FrameConnection.send(cmd)` 发送（自动加 `\r\n` 与 MTU 分片）
3. 设备回包在 `scan.tsx` 的 `handleNotify` 中按 `msg` 分发

### 多设备与本地数据

- 设备注册表、当前设备、`beepOn` 开关：`src/store/devices.ts`（AsyncStorage）
- 相册中文展示名：同文件，键为 `SN::目录名`
- 当前设备与 `DeviceApi` 实例由 `DeviceProvider` 统一提供（`useDevices()`）

---

## 常见问题

**Q: Gradle 报 `A problem occurred starting process 'command 'node''`？**
Gradle 在非交互 shell 找不到 nvm 的 node。执行 `sudo ln -sf "$(which node)" /usr/local/bin/node`。

**Q: 构建报 `drawable/splashscreen_logo not found`？**
`app.json` 中不要只配置 `splash.backgroundColor` 而不给图片（SDK 55 会引用不存在的 logo 资源）。当前已移除 `splash` 配置。

**Q: 手机连不上 Metro？**
确认已执行 `adb reverse tcp:8081 tcp:8081`（脚本自动做），且 Metro 以 `--localhost` 启动；`adb devices` 应能看到设备。

**Q: `adb devices` 为空？**
WSL2 默认看不到 USB。先 `scripts/dev-android.sh usb` 查 BUSID，Windows 管理员 PowerShell 执行 `usbipd bind`，再 `usbipd.exe attach --wsl --busid <ID>`。

**Q: 扫不到相框蓝牙？**
Android 12+ 需授予蓝牙扫描/连接权限且**系统定位服务开启**；确认相框已开机；扫描按厂商 ID `0x1ADF` 过滤。

**Q: 设备 HTTP 请求失败 / 超时？**
手机与相框需在同一 Wi-Fi；设备空闲超过 `max_idle`（默认 60s）会断链，App 已自动保活与唤醒重试；可在设备设置中把「最大空闲时间」调大或设为永不。

**Q: 上传后顶层 status 是失败但图片已在相框里？**
固件 `/image/uploadMulti` 顶层 `status` 不稳定，App 以 `files[].status` 为准，属预期。

**Q: 点了「下一张」画面没立刻变？**
固件 `showNext` 约 50s 后才换图，属固件行为，UI 已做提示。

**Q: prebuild --clean 后 Gradle 下载又变慢？**
prebuild 会重置 wrapper 镜像配置；运行 `scripts/dev-android.sh` 会自动修复，或手动改 `android/gradle/wrapper/gradle-wrapper.properties` 为腾讯镜像。

---

## 后期规划

| 事项 | 说明 |
|------|------|
| iOS 支持 | 需 macOS + Xcode 本地构建，或 EAS Build（Apple Developer 账号）；需补「本地网络」授权引导 |
| 扫码配对 | 等设备方给出二维码 payload（SN / 绑定密钥 / 版本）后启用，当前按钮置灰 |
| AI 创意 | 界面已就绪；生成需自建云端异步任务服务（可落在 `AI-Admin-System`），生成结果经 `uploadMulti` 入相册 |
| 热点模式 | `changeMode`（固件 ≥ 1.7.2）用于离线赠礼场景，待产品流程确定后接入 |

### AI-Admin-System（本期不启用）

如需启动后台（后期 AI 云端 / 账号体系）：

```bash
cd AI-Admin-System
cp .env.example .env
docker compose up -d        # MySQL
npm install
npx prisma migrate dev
npm run dev                 # http://localhost:3000
```

---

## Git 工作流

```bash
git pull origin master
git checkout -b feature/你的功能名
git add .
git commit -m "feat: 描述你的改动"
git push origin feature/你的功能名
# 在 GitHub 创建 Pull Request 合并到 master
```

已忽略：`node_modules/`、`.expo/`、`AI-App/android/`、构建产物、`.env` 等，详见根目录 `.gitignore`。

---

## License

Private
