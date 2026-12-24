<h1 align="center"><img src="site/icon.svg" width="56" height="56" alt="" valign="middle">&nbsp; PedalCue</h1>

<p align="center">
  <a href="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml"><img src="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Android-8%2B-3ddc84?logo=android&logoColor=white" alt="Android 8+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 한국어</p>

<h2 align="center">파트가 바뀔 때 한 번만 누르세요.</h2>

<p align="center">Valeton GP-5로 공연할 때 쓰는 안드로이드 앱입니다. 인트로, 리프, 솔로를 페달 프리셋으로 나눠 두고 폰에서 블루투스나 USB로 바꿉니다.</p>

<h3 align="center"><a href="https://asmodeliy.github.io/pedalcue/ko/">브라우저에서 써 보기</a> · <a href="https://github.com/asmodeliy/pedalcue/releases/latest">APK 내려받기</a> · <a href="docs/demo.mp4">영상 보기 (27초)</a></h3>

<p align="center"><a href="docs/demo.mp4"><img src="docs/demo.webp" width="880" alt="PedalCue 데모: 곡 파트 전환, 톤 편집, 튜닝"></a></p>

## 기능

<table>
<tr>
<td width="50%" valign="top">

### 파트로 나뉜 곡

파트를 누르면 페달이 그 프리셋을 불러옵니다. 오픈 펌웨어를 쓰면 페달 화면에 곡과 파트 이름이 뜨고, 앱은 페달이 확인한 뒤에만 불러온 것으로 표시합니다.

</td>
<td width="50%"><img src="docs/stage.webp" width="100%" alt="연주 화면에서 Riff와 Solo를 누르는 모습"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 돌리는 대로 들립니다

슬라이더를 움직이는 동안 톤이 페달로 전송됩니다. 되돌릴 수 있고, 저장을 누르기 전에는 기록되지 않습니다.

</td>
<td width="50%"><img src="docs/tone.webp" width="100%" alt="톤 편집에서 오버드라이브 게인을 올리는 모습"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 앰프 캡처를 폰에서 변환

TONE3000에서 찾거나 `.nam` 파일을 엽니다. 폰이 캡처를 페달용 작은 모델로 맞추고 오차를 재서, 차이가 크면 저장하지 않습니다. 맞추는 코드는 Frost의 것입니다. [`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs)를 보세요.

</td>
<td width="50%"><img src="docs/captures.webp" width="100%" alt="TONE3000 앰프 캡처 검색"></td>
</tr>
<tr>
<td width="50%" valign="top">

### 페달에 있는 튜너

폰에서 켜고, 선 자리에서 음을 읽습니다.

</td>
<td width="50%"><img src="docs/tuner.webp" width="100%" alt="튜너 바늘이 A2에 맞는 모습"></td>
</tr>
</table>

## 그 밖의 기능

- 버튼이 큰 집중 모드, 솔로 부스트, 탭 템포, 바이패스, 반주 음량.
- 프리셋 이름 변경, 복사, 교환, 백업과 복원, 캐비닛 IR 불러오기.
- 연습 플레이어: 속도 조절, A–B 반복, 메트로놈, 정한 시간에 프리셋 전환.
- 한국어, 영어, 중국어를 지원합니다. 루퍼, 풋스위치, 전체 편집기 화면은 Frost에서 온 것이라 영어입니다.

### 펌웨어별로 되는 기능

| | Valeton 순정 펌웨어 | Frost 기반 오픈 펌웨어 |
| --- | --- | --- |
| 프리셋 전환, 튜너, 솔로 부스트, CTL | 됨 | 됨 |
| 블록 하나씩 켜고 끄기 | 됨 | 톤 편집에서 |
| 페달 화면에 곡과 파트 이름 표시 | 안 됨 | 됨 |
| 실시간 톤 편집, 프리셋 관리, 앰프 캡처 | 안 됨 | 됨 |

오픈 펌웨어는 [`firmware/`](firmware/README.ko.md)에 있습니다. Frost에 적용하는 패치, 빌드 스크립트, 설치 방법이 들어 있습니다. 고치지 않은 Frost도 쓸 수 있지만 페달 화면에 곡 이름이 나오지 않습니다.

## 어려웠던 부분

**한 번에 20바이트만 읽는 페달.** 메시지는 CRC-8 체크섬이 붙은 MIDI SysEx이고, 바이트마다 둘로 쪼개 보냅니다. 블루투스에서는 한 번 쓸 때마다 페달의 20바이트 디코더에 맞아야 해서, [`frost-midi.js`](web/frost-midi.js)가 페달이 다시 이어 붙일 수 있는 패킷으로 자릅니다.

**무대에서 믿을 수 있는 전환.** 오픈 펌웨어에서는 페달이 확인 응답을 보낸 뒤에만 프리셋이 바뀐 것으로 표시합니다. 순정 펌웨어에서는 명령을 보내면 바로 새 프리셋을 표시합니다. 전환 중에 또 누르면 마지막에 누른 것만 남깁니다 ([`sysex.js`](web/sysex.js), [`commands.js`](web/commands.js)).

**펌웨어 둘, 앱 하나.** 연결되면 오픈 펌웨어만 답할 수 있는 질문을 먼저 보내고, 답이 없으면 순정 프로토콜로 넘어갑니다.

**폰에서 앰프 모델 변환.** NAM 캡처는 페달에 올리기에 너무 큰 신경망입니다. WebView 안의 워커가 테스트 신호를 통과시키고, 그 결과에 페달의 작은 모델을 맞춘 다음, 학습에 쓰지 않은 소리로 오차를 잽니다 ([`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs)). 맞추는 코드는 Frost 것입니다.

**Gradle 없는 빌드.** [`build.sh`](build.sh)가 esbuild, aapt2, javac, d8, apksigner를 직접 부릅니다. M5 맥북 에어에서 테스트와 서명된 APK까지 약 10초 걸립니다.

## 실행

Node 22 이상이 필요합니다.

```bash
npm ci
```

```bash
npm run demo
```

http://127.0.0.1:8055 에서 소개 페이지와 브라우저 데모가 열립니다. 앱은 가상 페달에 실제 페달과 같은 메시지를 보냅니다.

APK를 빌드하려면 JDK 21과 Android SDK 36(build-tools 36.0.0)도 필요합니다. 결과물은 `dist/PedalCue.apk`이고 안드로이드 8.0 이상에서 돌아갑니다.

```bash
npm run build
```

첫 빌드 때 `keystore/`에 서명 키가 생깁니다. git에는 올라가지 않습니다. 설치한 앱을 업데이트하려면 이 키를 보관하세요.

## 테스트

`npm test`는 프로토콜, 저장, 변환 코드를 가상 페달로 돌리고, 모든 한국어 문구에 영어와 중국어 번역이 있는지 확인합니다. `npm run ui-check`는 헤드리스 크롬으로 모든 화면을 세 언어로 열어 넘침, 잘린 글자, 낮은 대비, 작은 터치 영역을 찾습니다. 펌웨어 파일 편집기 테스트 두 개는 공유할 수 없는 Valeton 펌웨어 파일이 있어야 해서 기본으로 건너뜁니다.

## 구조

```
web/                   화면과 페달 프로토콜, 순수 JavaScript
bundles/               Frost 모듈을 앱용으로 감싸는 진입점
android/java/          블루투스, USB MIDI, 로그인, 다운로드, 업데이트
firmware/              오픈 펌웨어 패치와 빌드 스크립트
vendor/frost/          Frost 웹 편집기 (MIT)
tests/                 테스트와 가상 페달
site/                  세 언어로 된 소개 페이지
tools/                 에셋 빌드와 데모 서버
```

화면은 한국어로 쓰여 있고, 페이지가 바뀔 때마다 [`i18n.js`](web/i18n.js)가 영어나 중국어로 바꿉니다.

## 새로 만든 것과 가져온 것

연주·셋리스트·연습·톤 화면, 안드로이드 쪽 코드, 연결 처리, 변환기를 감싼 설치 과정은 이 저장소에서 새로 만든 것입니다. 저장 형식, 캡처 변환기, 이펙트 목록, 페달 그림, 전체 편집기는 [Frost](https://github.com/freelender/frost-gp5)에서 왔습니다. 순정 명령 표는 [gp5-wc](https://github.com/helvecioneto/gp5-wc)에서 왔습니다.

## 상태

제 페달에 직접 쓰는 앱입니다. 자동 테스트는 가상 페달로 돌고, 모든 기능을 실물에서 확인하지는 않았습니다. 저장소와 펌웨어 기능은 백업을 해두고 쓰세요.

PedalCue는 독립 프로젝트이며 Valeton과 관계가 없습니다.

## 라이선스

새로 쓴 코드는 [MIT](LICENSE)입니다. 나머지는 MIT와 Apache-2.0입니다. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 보세요.
