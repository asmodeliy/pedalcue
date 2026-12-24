<h1 align="center"><img src="site/icon.svg" width="56" height="56" alt="" valign="middle">&nbsp; PedalCue</h1>

<p align="center">
  <a href="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml"><img src="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Android-8%2B-3ddc84?logo=android&logoColor=white" alt="Android 8+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · 简体中文 · <a href="README.ko.md">한국어</a></p>

<h2 align="center">歌曲到哪一段，点一下就切。</h2>

<p align="center">一款配合顽声 VALETON GP-5 综合效果器现场演奏的安卓应用。前奏、Riff、独奏各对应效果器上的一个预设，手机通过蓝牙或 USB 切换。</p>

<h3 align="center"><a href="https://asmodeliy.github.io/pedalcue/zh/">在浏览器中试用</a> · <a href="https://github.com/asmodeliy/pedalcue/releases/latest">下载 APK</a> · <a href="docs/demo.mp4">观看视频（27 秒）</a></h3>

<p align="center"><a href="docs/demo.mp4"><img src="docs/demo.webp" width="880" alt="PedalCue 演示：切换歌曲段落、编辑音色、调音"></a></p>

## 功能

<table>
<tr>
<td width="50%" valign="top">

### 按段落演奏

点一下段落，效果器就加载对应的预设。装上开源固件后，效果器屏幕会显示歌名和段落，应用也会等效果器确认后才标记为已加载。

</td>
<td width="50%"><img src="docs/stage.webp" width="100%" alt="在舞台界面点 Riff 和 Solo"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 拧旋钮，马上听到

拖动时音色立即发送到效果器。可以撤销，在你点保存之前不会写入。

</td>
<td width="50%"><img src="docs/tone.webp" width="100%" alt="在音色编辑中加大过载的增益"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 在手机上转换箱头采样

可以搜索 TONE3000，也可以打开 `.nam` 文件。手机把采样拟合成效果器能运行的小模型，测量误差，差得太多就不保存。拟合代码来自 Frost，见 [`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs)。

</td>
<td width="50%"><img src="docs/captures.webp" width="100%" alt="在 TONE3000 搜索箱头采样"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 效果器自带的调音器

在手机上打开，站着就能看清音名。

</td>
<td width="50%"><img src="docs/tuner.webp" width="100%" alt="调音器指针停在 A2"></td>
</tr>
</table>

## 其他功能

- 大按钮的专注模式、独奏增益、打拍定速、旁通和伴奏音量。
- 重命名、复制、交换、备份和恢复预设，导入箱体 IR。
- 练习播放器：变速、A–B 循环、节拍器，到指定时间自动切换预设。
- 支持中文、英文和韩文。循环、脚踏和完整编辑器界面来自 Frost，为英文。

### 不同固件支持的功能

| | Valeton 原厂固件 | 基于 Frost 的开源固件 |
| --- | --- | --- |
| 切换预设、调音器、独奏增益、CTL | 支持 | 支持 |
| 单独开关模块 | 支持 | 在音色编辑中 |
| 在效果器屏幕上显示歌名和段落 | 不支持 | 支持 |
| 实时编辑音色、管理预设、箱头采样 | 不支持 | 支持 |

开源固件在 [`firmware/`](firmware/README.zh-CN.md)：包括针对 Frost 的补丁、编译脚本和安装步骤。未修改的 Frost 也能用，只是效果器屏幕上不显示歌名。

## 难点

**每次只能解码 20 字节的效果器。** 消息是带 CRC-8 校验的 MIDI SysEx，每个字节拆成两半发送。走蓝牙时，每次写入都必须符合效果器的 20 字节解码器，所以 [`frost-midi.js`](web/frost-midi.js) 把消息切成效果器能重新拼接的数据包。

**舞台上的切换必须可靠。** 使用开源固件时，应用收到效果器的确认后才把预设标记为已加载。使用原厂固件时，指令一发出就显示新预设。如果切换未完成时再次点击，只保留最后一次（[`sysex.js`](web/sysex.js)、[`commands.js`](web/commands.js)）。

**两种固件，一个应用。** 连接后，应用先发出只有开源固件才能回答的询问，没有答复就改用原厂协议。

**在手机上转换箱头模型。** NAM 采样是一个神经网络，对效果器来说太大。WebView 里的 worker 让测试信号通过它，用结果拟合效果器的小模型，再用没有参与训练的音频测量误差（[`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs)）。拟合代码来自 Frost。

**不用 Gradle 的构建。** [`build.sh`](build.sh) 直接调用 esbuild、aapt2、javac、d8 和 apksigner。在 M5 MacBook Air 上，跑完测试并生成签名 APK 大约需要 10 秒。

## 运行

需要 Node 22 或更新版本。

```bash
npm ci
```

```bash
npm run demo
```

在 http://127.0.0.1:8055 打开项目页面和浏览器演示。应用连接的是模拟效果器，发给它的消息与发给真机的相同。

构建 APK 还需要 JDK 21 和 Android SDK 36（build-tools 36.0.0）。生成的文件是 `dist/PedalCue.apk`，适用于 Android 8.0 及以上。

```bash
npm run build
```

首次构建会在 `keystore/` 生成签名密钥，git 会忽略它。若要更新已安装的应用，请保留这个密钥。

## 测试

`npm test` 用模拟效果器测试协议、存储和转换代码，并检查每条韩文文案是否都有英文和中文翻译。`npm run ui-check` 用无头 Chrome 以三种语言打开每个界面，出现溢出、文字截断、对比度过低或触摸区域过小时即失败。固件文件编辑器的两项测试需要 Valeton 固件文件，我不能分享它，所以默认跳过。

## 目录

```
web/                   界面与效果器协议，原生 JavaScript
bundles/               为应用封装 Frost 模块的入口
android/java/          蓝牙、USB MIDI、登录、下载、更新
firmware/              针对开源固件的补丁和编译脚本
vendor/frost/          Frost 网页编辑器（MIT）
tests/                 测试与模拟效果器
site/                  三种语言的项目页面
tools/                 资源构建与演示服务器
```

界面用韩文编写，页面变化时由 [`i18n.js`](web/i18n.js) 换成英文或中文。

## 哪些是新写的

演奏、歌单、练习和音色界面，安卓端代码，连接处理，以及转换器外围的安装流程，是本仓库新写的。存储格式、采样转换器、效果列表、效果器图像和完整编辑器来自 [Frost](https://github.com/freelender/frost-gp5)。原厂命令表来自 [gp5-wc](https://github.com/helvecioneto/gp5-wc)。

## 状态

我自己的效果器就在用这个应用。自动测试针对模拟效果器运行，并非每项功能都在真机上验证过。使用存储和固件功能前请先备份。

PedalCue 是独立项目，与 Valeton 没有关系。

## 许可

新写的代码采用 [MIT](LICENSE)，其余部分为 MIT 和 Apache-2.0。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
