// The landing page. One template, three languages.
const REPO = 'https://github.com/asmodeliy/pedalcue';
const SITE = 'https://asmodeliy.github.io/pedalcue/';
const APK = `${REPO}/releases/latest/download/PedalCue.apk`;

const NAMES = { en: 'English', zh: '简体中文', ko: '한국어' };
const TAGS = { en: 'en', zh: 'zh-CN', ko: 'ko' };
export const LANGS = Object.keys(NAMES);

const TEXT = {
  en: {
    title: 'PedalCue: a stage controller for the Valeton GP-5',
    description: 'An open-source Android app that switches GP-5 presets by song part, over Bluetooth or USB. Try it in the browser with a simulated pedal.',
    skip: 'Skip to content',
    h1: 'One tap per part of the song.',
    lead: 'PedalCue is an Android app for playing live with a Valeton GP-5. Intro, riff and solo are presets on the pedal. The phone switches between them over Bluetooth or USB.',
    download: 'Download the APK',
    source: 'Source on GitHub',
    open: 'Open the demo',
    live: 'This is the app itself, connected to a simulated pedal. Tap a part.',
    phone: 'PedalCue running in the browser',
    shot: 'The stage screen: a song with the parts Intro, Riff and Solo',
    pedal: 'Pedal screen',
    log: 'What the pedal receives',
    idle: 'Nothing yet. Tap a part on the phone.',
    names: { 37: 'Load preset', 41: 'Backing volume', tuner: 'TUNER', cc7: 'Volume', cc86: 'Tuner', cc90: 'BYPASS', 21: 'Turn a knob', 22: 'Block on or off', 32: 'Save preset', other: 'Message' },
    firmwareTitle: 'Which firmware is on your pedal?',
    firmwareText: 'The app asks the pedal when it connects. Stock firmware gives you the stage controls. The rest needs the open firmware, which is based on Frost and comes with each release.',
    columns: ['', 'Stock Valeton', 'Open firmware'],
    rows: [
      ['Switch presets, tuner, solo boost, CTL', 'yes', 'yes'],
      ['Song and part names on the pedal screen', 'no', 'yes'],
      ['Live tone editing and preset storage', 'no', 'yes'],
      ['Amp captures (NAM) and cabinet IRs', 'no', 'yes'],
    ],
    yes: 'Yes',
    no: 'No',
    features: [
      ['edit', 'Turn the knob, hear it', 'Tone changes go to the pedal while you drag. Undo works, and nothing is saved until you say so.', 'Tone editor with an overdrive pedal and its knobs'],
      ['nam', 'Amp captures, converted on the phone', 'Search TONE3000 or open a .nam file. The phone fits the pedal’s smaller amp model to the capture, measures the error, and refuses to save a bad match. The fitting code comes from Frost.', 'Search for amp captures on TONE3000'],
      ['songs', 'A setlist that knows its parts', 'Each song holds its presets in order. Next and previous are large buttons at the bottom, within reach of a thumb.', 'List of songs with their number of parts'],
    ],
    trustTitle: 'It waits for the pedal to agree',
    trustText: 'With the open firmware, a preset is marked as loaded only after the pedal confirms it. If you tap again while a switch is pending, the last tap wins.',
    buildTitle: 'Small enough to read',
    buildText: 'Plain JavaScript for the screens and Java for Bluetooth and USB. There is no Gradle: one shell script runs the tests and signs an APK in about 10 seconds. The simulated pedal on this page is the one the tests use.',
    readBuild: 'Read build.sh',
    readMidi: 'Read the MIDI framing',
    getTitle: 'Get it',
    getText: 'Android 8 or newer, and a GP-5. It is not in any app store, so Android will ask you to allow the install.',
    status: 'I use this with my own pedal. Not every feature has been checked on real hardware, so back up your presets before you use storage or firmware features.',
    also: 'Runs in English, Chinese and Korean.',
    independent: 'PedalCue is an independent project and has no connection to Valeton.',
    license: 'MIT. Includes code from Frost, OpenGP5 and gp5-wc.',
    notices: 'Third-party notices',
  },
  zh: {
    title: 'PedalCue：顽声 VALETON GP-5 的舞台控制器',
    description: '开源安卓应用，按歌曲段落切换顽声 GP-5 综合效果器的预设，支持蓝牙和 USB。可在浏览器中用模拟效果器试用。',
    skip: '跳到正文',
    h1: '歌曲到哪一段，点一下就切。',
    lead: 'PedalCue 是一款配合顽声 VALETON GP-5 现场演奏的安卓应用。前奏、Riff、独奏各对应效果器上的一个预设，手机通过蓝牙或 USB 切换。',
    download: '下载 APK',
    source: 'GitHub 源代码',
    open: '打开演示',
    live: '这就是应用本身，连接的是模拟效果器。点一个段落试试。',
    phone: '在浏览器中运行的 PedalCue',
    shot: '舞台界面：一首歌分为 Intro、Riff、Solo 三段',
    pedal: '效果器屏幕',
    log: '效果器收到的数据',
    idle: '还没有数据。请在手机上点一个段落。',
    names: { 37: '加载预设', 41: '伴奏音量', tuner: 'TUNER', cc7: '音量', cc86: '调音器', cc90: 'BYPASS', 21: '调节旋钮', 22: '开关模块', 32: '保存预设', other: '消息' },
    firmwareTitle: '你的效果器是哪种固件？',
    firmwareText: '连接时应用会自动识别。原厂固件可以使用舞台控制功能，其余功能需要基于 Frost 的开源固件，每个版本都附带。',
    columns: ['', '原厂 Valeton', '开源固件'],
    rows: [
      ['切换预设、调音器、独奏增益、CTL', 'yes', 'yes'],
      ['在效果器屏幕上显示歌名和段落', 'no', 'yes'],
      ['实时编辑音色、管理预设', 'no', 'yes'],
      ['箱头采样（NAM）和箱体 IR', 'no', 'yes'],
    ],
    yes: '支持',
    no: '不支持',
    features: [
      ['edit', '拧旋钮，马上听到', '拖动时音色立即发送到效果器。可以撤销，在你点保存之前不会写入。', '音色编辑界面：过载单块和它的旋钮'],
      ['nam', '在手机上转换箱头采样', '可以搜索 TONE3000，也可以打开 .nam 文件。手机把采样拟合成效果器能运行的小模型，测量误差，差得太多就不保存。拟合代码来自 Frost。', '在 TONE3000 搜索箱头采样'],
      ['songs', '歌单里有每一段', '每首歌按顺序保存各段的预设。上一段和下一段是屏幕底部的大按钮，拇指就能点到。', '歌曲列表和每首歌的段落数'],
    ],
    trustTitle: '效果器确认了才算切换',
    trustText: '使用开源固件时，效果器确认之后，预设才会标记为已加载。切换过程中如果又点了一次，以最后一次为准。',
    buildTitle: '代码不多，读得完',
    buildText: '界面用原生 JavaScript，蓝牙和 USB 用 Java。不需要 Gradle，一个 shell 脚本大约 10 秒就能跑完测试并签名 APK。本页的模拟效果器就是测试用的那一个。',
    readBuild: '查看 build.sh',
    readMidi: '查看 MIDI 分包代码',
    getTitle: '安装',
    getText: '需要 Android 8 或更高版本和一台 GP-5。没有上架应用商店，安装时系统会请你允许。',
    status: '我自己在用这个应用配合效果器。并非每个功能都在真机上验证过，使用存储或固件功能前请先备份预设。',
    also: '支持中文、英文和韩文界面。',
    independent: 'PedalCue 是独立项目，与 Valeton 没有关联。',
    license: 'MIT 许可。包含来自 Frost、OpenGP5 和 gp5-wc 的代码。',
    notices: '第三方声明',
  },
  ko: {
    title: 'PedalCue: Valeton GP-5 무대용 컨트롤러',
    description: '곡의 파트마다 GP-5 프리셋을 바꿔 주는 오픈소스 안드로이드 앱. 블루투스와 USB를 지원하고, 브라우저에서 가상 페달로 써 볼 수 있습니다.',
    skip: '본문으로 건너뛰기',
    h1: '파트가 바뀔 때 한 번만 누르세요.',
    lead: 'PedalCue는 Valeton GP-5로 공연할 때 쓰는 안드로이드 앱입니다. 인트로, 리프, 솔로를 페달 프리셋으로 나눠 두고 폰에서 블루투스나 USB로 바꿉니다.',
    download: 'APK 내려받기',
    source: 'GitHub 소스',
    open: '데모 열기',
    live: '가상 페달에 연결된 실제 앱입니다. 파트를 눌러 보세요.',
    phone: '브라우저에서 실행 중인 PedalCue',
    shot: '연주 화면: Intro, Riff, Solo 파트로 나뉜 곡',
    pedal: '페달 화면',
    log: '페달이 받는 데이터',
    idle: '아직 없습니다. 폰에서 파트를 눌러 보세요.',
    names: { 37: '프리셋 불러오기', 41: '반주 음량', tuner: 'TUNER', cc7: '볼륨', cc86: '튜너', cc90: 'BYPASS', 21: '노브 조절', 22: '블록 켜고 끄기', 32: '프리셋 저장', other: '메시지' },
    firmwareTitle: '페달에 어떤 펌웨어가 있나요?',
    firmwareText: '연결할 때 앱이 알아서 확인합니다. 순정 펌웨어에서는 무대용 기능을 쓸 수 있고, 나머지는 Frost 기반 오픈 펌웨어가 필요합니다. 펌웨어는 릴리스에 함께 올라갑니다.',
    columns: ['', 'Valeton 순정', '오픈 펌웨어'],
    rows: [
      ['프리셋 전환, 튜너, 솔로 부스트, CTL', 'yes', 'yes'],
      ['페달 화면에 곡과 파트 이름 표시', 'no', 'yes'],
      ['실시간 톤 편집과 프리셋 관리', 'no', 'yes'],
      ['앰프 캡처(NAM)와 캐비닛 IR', 'no', 'yes'],
    ],
    yes: '됨',
    no: '안 됨',
    features: [
      ['edit', '돌리는 대로 들립니다', '슬라이더를 움직이는 동안 톤이 페달로 전송됩니다. 되돌릴 수 있고, 저장을 누르기 전에는 기록되지 않습니다.', '오버드라이브 페달과 노브가 있는 톤 편집 화면'],
      ['nam', '앰프 캡처를 폰에서 변환', 'TONE3000에서 찾거나 .nam 파일을 엽니다. 폰이 캡처를 페달용 작은 모델로 맞추고 오차를 재서, 차이가 크면 저장하지 않습니다. 맞추는 코드는 Frost의 것입니다.', 'TONE3000 앰프 캡처 검색'],
      ['songs', '파트까지 들어 있는 셋리스트', '곡마다 프리셋이 순서대로 들어 있습니다. 이전과 다음 버튼은 엄지가 닿는 화면 아래에 크게 있습니다.', '파트 수가 표시된 곡 목록'],
    ],
    trustTitle: '페달이 확인해야 바뀐 것으로 표시합니다',
    trustText: '오픈 펌웨어에서는 페달이 응답한 뒤에만 프리셋을 불러온 것으로 표시합니다. 전환 중에 다시 누르면 마지막에 누른 것으로 갑니다.',
    buildTitle: '다 읽을 수 있는 크기의 코드',
    buildText: '화면은 순수 JavaScript, 블루투스와 USB는 Java입니다. Gradle 없이 셸 스크립트 하나로 테스트부터 APK 서명까지 10초쯤 걸립니다. 이 페이지의 가상 페달은 테스트에 쓰는 것과 같습니다.',
    readBuild: 'build.sh 보기',
    readMidi: 'MIDI 분할 코드 보기',
    getTitle: '설치',
    getText: 'Android 8 이상과 GP-5가 필요합니다. 스토어에 없는 앱이라 설치할 때 허용을 묻습니다.',
    status: '제 페달로 직접 쓰는 앱입니다. 모든 기능을 실제 기기에서 확인한 것은 아니니, 저장이나 펌웨어 기능을 쓰기 전에 프리셋을 백업하세요.',
    also: '한국어, 영어, 중국어를 지원합니다.',
    independent: 'PedalCue는 독립 프로젝트이며 Valeton과 관련이 없습니다.',
    license: 'MIT. Frost, OpenGP5, gp5-wc의 코드가 들어 있습니다.',
    notices: '외부 코드 고지',
  },
};

// Opens the visitor's language, unless they came here from the language links.
const LANGUAGE_REDIRECT = `
<script>
if (!document.referrer.startsWith(location.origin + location.pathname)) {
  const language = navigator.language.slice(0, 2);
  if (language === 'zh' || language === 'ko') location.replace(language + '/');
}
</script>`;

export function page(lang) {
  const t = TEXT[lang];
  const base = lang === 'en' ? '' : '../';
  const demo = `${base}demo/?lang=${lang}`;
  const home = (code) => (code === 'en' ? base || './' : `${base}${code}/`);
  const actions = `<div class="actions"><a class="button" href="${APK}">${t.download}</a><a class="button line" href="${REPO}">${t.source}</a></div>`;
  const shot = (name, alt, lazy = true) => `<img src="${base}media/${name}-${lang}.webp" width="780" height="1688" alt="${alt}"${lazy ? ' loading="lazy"' : ''}>`;
  return `<!doctype html>
<html lang="${TAGS[lang]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title>
<meta name="description" content="${t.description}">
<meta name="theme-color" content="#e87a2c">
<meta property="og:title" content="${t.title}">
<meta property="og:description" content="${t.description}">
<meta property="og:image" content="${SITE}media/social.png">
<meta name="twitter:card" content="summary_large_image">
${LANGS.map((code) => `<link rel="alternate" hreflang="${TAGS[code]}" href="${SITE}${code === 'en' ? '' : `${code}/`}">`).join('\n')}
<link rel="icon" href="${base}icon.svg">${lang === 'en' ? LANGUAGE_REDIRECT : ''}
<link rel="preload" href="${base}fonts/archivo-black-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${base}site.css">
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
<div class="hero">
  <header>
    <span class="brand"><img src="${base}icon.svg" width="36" height="36" alt="">PedalCue</span>
    <nav aria-label="Language">${LANGS.map((code) => `<a href="${home(code)}" lang="${TAGS[code]}"${code === lang ? ' aria-current="page"' : ''}>${NAMES[code]}</a>`).join('')}</nav>
  </header>
  <main id="main" class="opening">
    <div class="words">
      <h1>${t.h1}</h1>
      <p class="lead">${t.lead}</p>
      ${actions}
    </div>
    <div class="wire wide-only">
      <div class="screen" role="img" aria-label="${t.pedal}"><b>P46</b><span></span><em></em></div>
      <div class="log">
        <h2>${t.log}</h2>
        <ol data-names='${JSON.stringify(t.names)}'><li class="idle">${t.idle}</li></ol>
      </div>
    </div>
    <figure class="try">
      <a class="phone poster" href="${demo}" data-title="${t.phone}">${shot('stage', t.shot, false)}</a>
      <figcaption><span class="wide-only">${t.live}</span><a class="narrow-only button line" href="${demo}">${t.open}</a></figcaption>
    </figure>
  </main>
</div>

<section class="firmware" aria-labelledby="firmware">
  <div><h2 id="firmware">${t.firmwareTitle}</h2><p>${t.firmwareText}</p></div>
  <table>
    <thead><tr>${t.columns.map((name) => (name ? `<th scope="col">${name}</th>` : '<td></td>')).join('')}</tr></thead>
    <tbody>${t.rows.map(([name, ...cells]) => `<tr><th scope="row">${name}</th>${cells.map((cell) => `<td class="${cell}">${t[cell]}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>
</section>

<div class="features">
  ${t.features.map(([name, title, text, alt]) => `<section class="feature ${name}">
    <div><h2>${title}</h2><p>${text}</p></div>
    <div class="crop">${shot(name, alt)}</div>
  </section>`).join('\n  ')}
</div>

<section class="trust" aria-labelledby="trust">
  <h2 id="trust">${t.trustTitle}</h2>
  <p>${t.trustText}</p>
</section>

<section class="build" aria-labelledby="build">
  <h2 id="build">${t.buildTitle}</h2>
  <div>
    <p>${t.buildText}</p>
    <p class="links"><a href="${REPO}/blob/main/build.sh">${t.readBuild}</a><a href="${REPO}/blob/main/web/frost-midi.js">${t.readMidi}</a></p>
  </div>
</section>

<section class="get" aria-labelledby="get">
  <div>
    <h2 id="get">${t.getTitle}</h2>
    <p>${t.getText}</p>
    ${actions}
  </div>
  <div class="small"><p>${t.also}</p><p>${t.status}</p></div>
</section>

<footer><p>${t.independent}</p><p>${t.license} <a href="${REPO}/blob/main/THIRD_PARTY_NOTICES.md">${t.notices}</a></p></footer>
<script src="${base}site.js"></script>
</body>
</html>
`;
}
