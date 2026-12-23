'use strict';

// Constants, saved setlists and the one mutable `state` object every other screen script reads.

const BLOCK_ORDER = ['nr', 'pre', 'dst', 'ns', 'amp', 'cab', 'eq', 'mod', 'dly', 'rvb'];
const BLOCK_META = {
  nr:  { id: 0, code: 'NR',  color: '#F7B538' },
  pre: { id: 1, code: 'PRE', color: '#38BDF8' },
  dst: { id: 2, code: 'DST', color: '#FF6B35' },
  ns:  { id: 9, code: 'N·S', color: '#C084FC' },
  amp: { id: 3, code: 'AMP', color: '#EF4444' },
  cab: { id: 4, code: 'CAB', color: '#EAB308' },
  eq:  { id: 5, code: 'EQ',  color: '#29D17D' },
  mod: { id: 6, code: 'MOD', color: '#60A5FA' },
  dly: { id: 7, code: 'DLY', color: '#2DD4BF' },
  rvb: { id: 8, code: 'RVB', color: '#818CF8' },
};

const PRESET_COUNT = 54;
const DEVICE_PRESET_COUNT = 100;
const NEW_SONG_PRESETS = [
  { song: 'wave to earth — ride', parts: [{ label: 'Clean', slot: 51 }, { label: 'Lead', slot: 54 }] },
  { song: 'wave to earth — 사랑으로 (love.)', parts: [{ label: 'Clean', slot: 16 }, { label: 'Lead', slot: 53 }] },
  { song: 'Queen — Bohemian Rhapsody', parts: [{ label: 'Solo', slot: 52 }] },
  { song: 'SURL — The Lights Behind You', parts: [{ label: 'Main', slot: 31 }] },
];
const REHEARSAL_SONGS = [
  { song: 'Coldplay — Yellow', parts: [{ label: '리듬', slot: 57, presetName: 'Yellow Rhythm' }] },
  { song: 'Green Day — American Idiot', parts: [{ label: '리듬', slot: 58, presetName: 'American Idiot' }] },
  { song: "My Chemical Romance — I Don't Love You", parts: [
    { label: '클린', slot: 59, presetName: 'IDL You Clean' },
    { label: '코러스', slot: 60, presetName: 'IDL You Chorus' },
  ] },
];
const REHEARSAL_PRESETS = new Map(REHEARSAL_SONGS.flatMap(({ parts }) =>
  parts.map(({ slot, presetName }) => [slot, presetName])));

const DEFAULT_SONG_SETLIST = [
  { song: 'Metallica — Seek & Destroy', parts: [{ label: 'Intro', slot: 45 }, { label: 'Riff', slot: 46 }, { label: 'Solo', slot: 47 }] },
  { song: 'Metallica — Master of Puppets', parts: [{ label: 'Rhythm', slot: 48 }, { label: 'Lead', slot: 49 }] },
  { song: 'Metallica — Fade to Black', parts: [{ label: 'Intro', slot: 50 }] },
  { song: 'wave to earth — bad', parts: [{ label: 'Verse', slot: 13 }, { label: 'Chorus', slot: 2 }, { label: 'Solo', slot: 11 }] },
  ...NEW_SONG_PRESETS,
  ...REHEARSAL_SONGS,
  { song: 'The Poles — Stargazing', parts: [{ label: 'Verse', slot: 21 }, { label: 'Crunch', slot: 5 }, { label: 'Solo', slot: 11 }] },
  { song: 'SURL — Candy', parts: [{ label: 'Clean', slot: 28 }, { label: 'Fuzz', slot: 30 }, { label: 'Lead', slot: 31 }] },
  { song: 'Core Jam', parts: [{ label: 'Clean', slot: 1 }, { label: 'Funk', slot: 3 }, { label: 'Crunch', slot: 5 }, { label: 'Metal', slot: 9 }] },
];
const BASS_SONG_SETLIST = [
  { song: 'Bass Essentials', parts: [{ label: 'Clean DI', slot: 1 }, { label: 'Finger', slot: 2 }, { label: 'Pick', slot: 5 }] },
  { song: 'Soul & Funk', parts: [{ label: 'Vintage', slot: 3 }, { label: 'Slap', slot: 4 }, { label: 'Filter', slot: 10 }] },
  { song: 'Drive & Fuzz', parts: [{ label: 'Grit', slot: 6 }, { label: 'Drive', slot: 7 }, { label: 'Fuzz', slot: 8 }] },
  { song: 'Deep Bass', parts: [{ label: 'Low B', slot: 12 }, { label: 'Dub', slot: 11 }, { label: 'Chorus', slot: 9 }] },
];

function loadBaseSetlist() {
  const defaults = JSON.parse(JSON.stringify(DEFAULT_SONG_SETLIST));
  try {
    const saved = JSON.parse(localStorage.getItem('gp5_m_song_setlist_v3'));
    if (!Array.isArray(saved)) return defaults;
    const usable = saved
      .filter((entry) => entry && typeof entry.song === 'string' && Array.isArray(entry.parts))
      .map((entry) => ({
        ...entry,
        parts: entry.parts
          .filter((part) => Number.isInteger(part?.slot) && part.slot >= 1 && part.slot <= DEVICE_PRESET_COUNT)
          .map((part) => ({ ...part, label: typeof part.label === 'string' && part.label.trim() ? part.label : `P${part.slot}` })),
      }))
      .filter((entry) => entry.parts.length > 0);
    if (localStorage.getItem('gp5_m_complete_bank')) {
      if (!usable.length) return defaults;
      if (localStorage.getItem('gp5_m_songs_54_installed')) return usable;
      const upgraded = usable.map((song) => {
        const entry = defaults.find((preset) => preset.song === song.song && preset.parts.some((part) => part.slot > 52));
        if (!entry) return song;
        const clean = song.parts[0];
        if (song.parts.length === 1 && clean.label === 'Main' && clean.slot === entry.parts[0].slot) return entry;
        const missing = entry.parts.filter((part) => !song.parts.some((saved) => saved.slot === part.slot));
        return { ...song, parts: [...song.parts, ...missing] };
      });
      const additions = defaults.filter((entry) =>
        NEW_SONG_PRESETS.some((preset) => preset.song === entry.song)
        && !upgraded.some((song) => song.song === entry.song)
        && (!localStorage.getItem('gp5_m_songs_52_installed') || entry.song !== 'Queen — Bohemian Rhapsody'));
      return [...upgraded, ...additions];
    }
    return [
      ...defaults.map((entry) => usable.find(({ song }) => song === entry.song) || entry),
      ...usable.filter(({ song }) => !defaults.some((entry) => entry.song === song)),
    ];
  } catch {
    return defaults;
  }
}

function loadMobileSetlist() {
  const songs = loadBaseSetlist();
  try {
    if (localStorage.getItem('gp5_m_rehearsal_installed')) return songs;
  } catch {}
  const missing = REHEARSAL_SONGS.filter(({ song }) => !songs.some((entry) => entry.song === song));
  return [...songs, ...JSON.parse(JSON.stringify(missing))];
}

function loadStageSelection(instrument = 'guitar') {
  try {
    const key = instrument === 'bass' ? 'pedalcue_bass_selection' : 'gp5_m_stage_selection';
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}

function loadFavoriteSongs(instrument = 'guitar') {
  try {
    const key = instrument === 'bass' ? 'pedalcue_bass_favorites' : 'pedalcue_favorite_songs';
    const names = JSON.parse(localStorage.getItem(key));
    return new Set(Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []);
  } catch {
    return new Set();
  }
}

const songSetlist = loadMobileSetlist();
const stageSelection = loadStageSelection();
const startSong = Math.max(0, songSetlist.findIndex(({ song }) => song === stageSelection.song));
const savedParts = songSetlist[startSong].parts;
const startPart = Number.isInteger(stageSelection.part) && savedParts[stageSelection.part]?.slot === stageSelection.slot
  ? stageSelection.part : Math.max(0, savedParts.findIndex(({ slot }) => slot === stageSelection.slot));

const state = {
  sysex: null,
  cc: null,
  mode: 'none', // 'none' | 'ble' | 'usb'
  protocol: 'none', // 'probe' | 'stock-probe' | 'stock' | 'frost' | 'unsupported'
  instrument: 'guitar',
  connectedName: '',
  connectionPhase: 'idle',
  lastBleDevice: null,
  offlineNoticeShown: false,
  mtu: 0,
  txCount: 0,
  rxCount: 0,
  currentPatch: songSetlist[startSong].parts[startPart].slot - 1,
  pendingPatch: null,
  recallStatus: 'idle',
  confirmedPatch: null,
  linkDelayed: false,
  failedRecall: null,
  bank: [],
  bassBank: [],
  patchVolume: 50,
  tunerOn: false,
  soloActive: false,
  soloSaved: null,
  songSetlist,
  slSongIdx: startSong,
  slPartIdx: startPart,
  favoriteSongs: loadFavoriteSongs(),
  favoriteSongsOnly: false,
  stageFocused: false,
  patchCategory: 'all',
  view: 'setlist',
  scrollOffsets: {},
  patchNames: new Array(100).fill(''),
  devicePatchNames: null,
  blocks: {},
  bleDevices: [],
  manualBleScan: false,
  usbDevices: [],
  usbId: null,
  bleScanning: false,
};

const $ = (id) => document.getElementById(id);

function vibrate(ms = 12) {
  try {
    if (window.GP5Native?.vibrate) window.GP5Native.vibrate(ms);
  } catch {}
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function refreshPacketCounts() {
  if (state.view === 'settings' && $('diag-counts').closest('details').open) {
    $('diag-counts').textContent = `${state.txCount} / ${state.rxCount}`;
  }
}

function addLog(line) {
  const box = $('log-box');
  if (!box) return;
  const t = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  const row = document.createElement('div');
  row.textContent = `[${t}] ${line}`;
  box.appendChild(row);
  while (box.children.length > 160) box.removeChild(box.firstChild);
  if (state.view === 'settings' && box.closest('details').open) box.scrollTop = box.scrollHeight;
}
