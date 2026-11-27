# 千问大小姐桌宠

把千问大小姐请到电脑桌面和手机上，并和千问工作助理实时联动：记账时她掏小本子吐槽，明天有雨她递伞，到点下班她跑过来拦住你。

| 目录 | 内容 |
|---|---|
| [`desktop/`](./desktop) | 电脑版（Windows / macOS，Electron），可与千问工作助理本机联动 |
| [`android/`](./android) | 安卓版（悬浮窗桌宠，Android 7.0+） |

- 电脑版的安装、联动和功能说明见 [desktop/README.md](./desktop/README.md)，交给千问自动部署的说明书是 [desktop/QWEN_SETUP.md](./desktop/QWEN_SETUP.md)。
- 安卓版的功能和编译方法见 [android/README.md](./android/README.md)。

## 隐私

API Key、账本、聊天记录和设置都只存在本机，不在仓库里。本机联动服务只监听 `127.0.0.1`。

## 许可

代码采用 [Apache License 2.0](./LICENSE)。角色形象与素材不在 Apache 2.0 授权范围内，见 [desktop/LICENSE-ASSETS.md](./desktop/LICENSE-ASSETS.md) 和 [android/LICENSE-ASSETS.md](./android/LICENSE-ASSETS.md)。
