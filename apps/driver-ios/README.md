# 寻迹车夫 iOS

原生 iPhone 工程，最低系统版本为 iOS 17。SwiftUI 实现车夫控制台，MapKit 显示地图，CoreLocation 采集位置，AVFoundation 处理录音与提问播放。工程只依赖 Apple 系统框架。

## 运行工程

在 Mac 上用 Xcode 15 或更高版本打开 `PathSeekerDriver.xcodeproj`，选择 `PathSeekerDriver` scheme。模拟器可直接选择 iPhone。真机运行时，在目标的 Signing & Capabilities 中选择开发团队，确认团队可使用 Bundle ID `com.pathseeker.driver`，或改为团队自己的标识符。

在本目录执行以下命令可构建模拟器应用。

```sh
xcodebuild -project PathSeekerDriver.xcodeproj -scheme PathSeekerDriver \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

成功后，模拟器应用位于 `build/Build/Products/Debug-iphonesimulator/PathSeekerDriver.app`。

## 车夫操作

1. 使用管理员已授予车夫权限的 C 端账号登录。默认后台为 `https://www.omahaaigc.com/path-seeker/api`，登录页的「连接设置」可切换 HTTPS 后台。令牌保存在设备 Keychain 中。
2. 开房前可在设置中选取与安卓端一致的八种讲话语言。点「创建房间」后，游客可用支付宝扫描邀请二维码加入 A 线，或手动输入八位房间码。重新进入 APP 会核验上次的房间。
3. 允许「使用 App 期间」访问精确位置后，行程开始共享。地图使用 CoreLocation 原始坐标，上报时按项目内的坐标转换逻辑转换为 GCJ-02。「行程」可查看上报时间并单独停止或恢复共享。
4. 「开启麦克风」请求录音授权。收到后台开始确认后，APP 上传 16 kHz 单声道 PCM16 并显示输入音量和转写。暂停后等待后台完成尾段识别。连接中断时最多重试三次。
5. 「游客提问」显示提问译文。收听前 APP 暂停采集并等待后台确认，播放后由车夫手动继续讲解。「结束房间」同时关闭位置共享和讲解。

## 真机验收

工程已声明后台定位和音频模式。锁屏共享、录音中断与恢复、游客扫码和跟随需在 iPhone 和游客端联调。定位会过滤系统标记为模拟的采样，精度超过 500 米或过时的坐标也不参与上报。
