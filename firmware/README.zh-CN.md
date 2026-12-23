# PedalCue 的 GP-5 固件

[English](README.md) | [简体中文](README.zh-CN.md) | [한국어](README.ko.md)

[`frost-gp5.patch`](frost-gp5.patch) 基于 [Frost](https://github.com/freelender/frost-gp5/tree/565819f)（顽声 VALETON GP-5 的开源固件）修改而来，与 PedalCue 配合时功能最全。两者都采用 MIT 许可证，不含任何 Valeton 代码。

> [!WARNING]
> 安装会替换效果器原有的固件。请先备份预设，安装过程中不要断电。风险需自行承担。

## 补丁增加的内容

- 在效果器屏幕上显示应用发送的歌名和段落名
- 更短的状态消息，应用能更快看到音量、调音器和预设的变化
- 用几条消息读取全部预设名，不必读取整个存储区
- 三款过载：NATURL、CLEAR、ZEN
- 试音用的测试信号
- 54 个初始预设，只在预设存储为空时写入
- 开机直接进入预设界面，启动时间更短

## 安装

1. 备份预设。原厂预设请用 Valeton 官方编辑器备份。
2. 从[最新版本](https://github.com/asmodeliy/pedalcue/releases/latest)下载 `PedalCue-GP5-firmware.bin`。
3. 用 USB 连接效果器。在 PedalCue 中打开「设置 → GP-5 固件」，或在电脑版 Chrome、Edge 中打开 [Frost Studio](https://freelender.github.io/frost-gp5/)，选择该文件。
4. 等待约 90 秒，直到效果器重启。蓝牙列表中的名称是 `ron-p5 GP-5`，这是固件以前的名字。

如果安装中断，请拔掉电源，按住脚踏开关和 PARA 旋钮再接通电源，然后重新安装。想恢复原厂固件，用同样的方法安装 Valeton 官方 GP-5 固件即可。更多情况见 Frost 的[安装指南](https://github.com/freelender/frost-gp5/blob/565819f/docs/Installation%20Guide.MD)（英文）。

## 编译

需要 Linux x86_64，以及 git、Python 3、curl 和 `libc6-i386`：

```bash
firmware/build.sh
```

脚本会下载固定版本的 Frost、OpenGP5、两套编译器和 CC0 箱体脉冲，打上补丁，结果写入 `build/firmware/out/`。[固件工作流](../.github/workflows/firmware.yml)运行同一脚本和 Frost 的主机测试，发布页附带的就是它的产物。

## 现状

发布的文件由 CI 编译并通过测试，**但还没有在真机上安装过**。我自己的效果器运行的是同一个补丁，另外多了蓝牙音乐播放。那部分要链接芯片厂商的库，我无权分发，所以这里没有。这个版本支持蓝牙 MIDI 和 USB 音频。
