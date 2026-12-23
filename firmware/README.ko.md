# PedalCue용 GP-5 펌웨어

[English](README.md) | [简体中文](README.zh-CN.md) | [한국어](README.ko.md)

[`frost-gp5.patch`](frost-gp5.patch)는 Valeton GP-5용 오픈 펌웨어 [Frost](https://github.com/freelender/frost-gp5/tree/565819f)를 고친 것으로, PedalCue의 기능을 모두 쓸 수 있습니다. 둘 다 MIT 라이선스이고 Valeton 코드는 들어 있지 않습니다.

> [!WARNING]
> 설치하면 페달의 펌웨어가 바뀝니다. 먼저 프리셋을 백업하고, 설치 중에는 전원을 끄지 마세요. 설치에 따른 책임은 본인에게 있습니다.

## 패치로 추가한 것

- 앱이 보낸 곡 이름과 파트 이름을 페달 화면에 표시
- 짧은 상태 메시지. 볼륨, 튜너, 프리셋 변경이 앱에 더 빨리 보입니다
- 저장소 전체를 읽지 않고 메시지 몇 개로 프리셋 이름 읽기
- 오버드라이브 3종: NATURL, CLEAR, ZEN
- 사운드체크용 테스트 신호
- 기본 프리셋 54개. 프리셋 저장소가 비어 있을 때만 씁니다
- 프리셋 화면으로 시작, 부팅 시간 단축

## 설치

1. 프리셋을 백업합니다. 순정 프리셋은 Valeton 공식 에디터로 백업하세요.
2. [최신 릴리스](https://github.com/asmodeliy/pedalcue/releases/latest)에서 `PedalCue-GP5-firmware.bin`을 받습니다.
3. 페달을 USB로 연결합니다. PedalCue의 설정 → GP-5 펌웨어나 PC용 크롬·엣지로 연 [Frost Studio](https://freelender.github.io/frost-gp5/)에서 파일을 고릅니다.
4. 페달이 다시 켜질 때까지 90초쯤 기다립니다. 블루투스 목록에는 펌웨어의 예전 이름인 `ron-p5 GP-5`로 나옵니다.

설치가 중간에 끊기면 전원을 뽑고, 풋스위치와 PARA 노브를 누른 채 다시 꽂은 뒤 설치하세요. 순정으로 돌아가려면 Valeton 공식 GP-5 펌웨어를 같은 방법으로 설치하면 됩니다. 다른 경우는 Frost의 [설치 안내](https://github.com/freelender/frost-gp5/blob/565819f/docs/Installation%20Guide.MD)(영어)에 있습니다.

## 빌드

Linux x86_64에 git, Python 3, curl, `libc6-i386`이 필요합니다.

```bash
firmware/build.sh
```

정해진 버전의 Frost, OpenGP5, 컴파일러 두 개, CC0 캐비닛을 받아 패치를 적용하고 `build/firmware/out/`에 결과를 씁니다. [펌웨어 워크플로](../.github/workflows/firmware.yml)가 같은 스크립트와 Frost의 호스트 테스트를 돌리고, 그 결과물이 릴리스에 올라갑니다.

## 상태

릴리스 파일은 CI에서 빌드와 테스트를 거쳤지만 **아직 실제 페달에 설치해 보지 않았습니다.** 제 페달은 같은 패치에 블루투스 음악 재생을 더한 버전으로 돌아갑니다. 그 부분은 칩 제조사 라이브러리를 링크하는데 제가 배포할 권리가 없어서 뺐습니다. 이 빌드는 블루투스 MIDI와 USB 오디오를 지원합니다.
