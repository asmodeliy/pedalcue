(() => {
  const DEFAULT_GUITARS = [
    { id: 'humbucker', name: 'Humbucker guitar', pickup: 'humbucker', output: 'high', body: 'solid', notes: '' },
    { id: 'single', name: 'Single-coil guitar', pickup: 'single', output: 'low', body: 'solid', notes: '' },
  ];
  const PICKUPS = { single: '싱글코일', humbucker: '험버커', mini: '미니 험버커', p90: 'P-90', other: '기타' };
  const OUTPUT = { low: '낮은 출력', medium: '보통 출력', high: '높은 출력' };
  const bridge = window.GP5Native;
  const namDialog = $('nam-modal');
  const guitarDialog = $('guitar-modal');
  const namSearch = $('nam-search-form');
  const guitarForm = $('guitar-form');
  let guitars = stored('pedalcue_guitars', DEFAULT_GUITARS);
  if (!Array.isArray(guitars) || !guitars.length) guitars = DEFAULT_GUITARS.slice();
  let activeGuitar = stored('pedalcue_active_guitar', 'humbucker');
  if (!guitars.some(({ id }) => id === activeGuitar)) activeGuitar = guitars[0].id;
  let editGuitar = null;
  let account = {};
  let direct = false;
  let catalog = null;
  let localCapture = null;
  let request = 0;
  let searchId = -1;
  let modelId = -1;
  let downloadId = -1;
  let query = null;
  let plan = null;
  let selectedTone = null;
  let modelList = [];
  let loadingModels = false;
  let downloadDraft = null;
  let installDraft = null;
  let convertedCapture = null;
  let pendingNam = stored('pedalcue_pending_nam', null);
  let chatGpt = {};
  let finderSourceView = null;

  function stored(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }

  function saveGuitars() {
    localStorage.setItem('pedalcue_guitars', JSON.stringify(guitars));
    localStorage.setItem('pedalcue_active_guitar', JSON.stringify(activeGuitar));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function action(label, className, callback) {
    const button = element('button', label, className);
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
  }

  function status(message) {
    $('nam-status').textContent = message;
  }

  function modelStatus(message) {
    $('nam-model-status').textContent = message;
  }

  function showChatGpt(connection) {
    chatGpt = connection || {};
    $('chatgpt-account-badge').textContent = chatGpt.sharing ? 'ChatGPT 구독 사용 중'
      : chatGpt.connected ? '계정 연결됨' : '연결 안 됨';
    $('chatgpt-connect').hidden = !!chatGpt.sharing && !chatGpt.signingIn && !chatGpt.canResume;
    $('chatgpt-connect').textContent = chatGpt.signingIn ? '연결 취소'
      : chatGpt.canResume ? '승인 확인 다시 시도' : 'Continue with ChatGPT';
    $('chatgpt-usage').hidden = !chatGpt.connected;
    $('chatgpt-disconnect').hidden = !chatGpt.connected;
    $('chatgpt-change-account').hidden = !!chatGpt.signingIn;
    $('chatgpt-copy-link').hidden = !chatGpt.canCopyLink;
    $('chatgpt-copy-diagnostic').hidden = !chatGpt.canCopyDiagnostic;
    $('chatgpt-check-connection').hidden = !chatGpt.canCopyDiagnostic || !!chatGpt.signingIn;
    $('nam-search').textContent = chatGpt.sharing ? 'ChatGPT에 톤 추천 요청' : '기본 톤 찾기';
    if (chatGpt.message) $('chatgpt-status').textContent = chatGpt.message;
    else if (chatGpt.sharing) $('chatgpt-status').textContent = chatGpt.email || '';
    else if (chatGpt.state !== 'account') $('chatgpt-status').textContent = '';
  }

  function showAccount(next) {
    account = next || {};
    $('btn-nam-accounts').textContent = direct
      ? (account.connected ? 'TONE3000 연결됨' : 'TONE3000 계정 연결') : '추천 및 다운로드 계정';
    $('nam-account-badge').textContent = account.connected ? '연결됨' : '연결 필요';
    $('nam-disconnect').hidden = !account.connected;
    if (account.clientId) $('nam-client-id').value = account.clientId;
  }

  function showAccountStatus(message) {
    $('tone-account-status').textContent = message;
    status(message);
  }

  function setActiveGuitar(id) {
    activeGuitar = id;
    saveGuitars();
    renderGuitarSelect();
  }

  function renderGuitarSelect() {
    const select = $('nam-guitar');
    select.replaceChildren(...guitars.map((guitar) => {
      const option = element('option', guitar.name);
      option.value = guitar.id;
      return option;
    }));
    select.value = activeGuitar;
    $('settings-guitar-name').textContent = select.selectedOptions[0]?.textContent || '';
  }

  function showGuitarForm(guitar) {
    editGuitar = guitar?.id || null;
    $('guitar-name').value = guitar?.name || '';
    $('guitar-pickup').value = guitar?.pickup || 'humbucker';
    $('guitar-output').value = guitar?.output || 'medium';
    $('guitar-body').value = guitar?.body || 'solid';
    $('guitar-notes').value = guitar?.notes || '';
    $('guitar-remove').hidden = !guitar || guitars.length <= 1;
    guitarForm.hidden = false;
    guitarForm.scrollIntoView({ block: 'nearest' });
  }

  function renderGuitars() {
    $('guitar-list').replaceChildren(...guitars.map((guitar) => {
      const row = element('div', '', 'nam-choice');
      const use = action('', 'nam-choice-main', () => {
        setActiveGuitar(guitar.id);
        renderGuitars();
      });
      use.setAttribute('aria-pressed', String(guitar.id === activeGuitar));
      use.append(element('strong', guitar.name), element('small',
        [PICKUPS[guitar.pickup], OUTPUT[guitar.output]].filter(Boolean).join(' · ')));
      const edit = action('편집', 'button small', () => showGuitarForm(guitar));
      edit.setAttribute('aria-label', `${guitar.name} 편집`);
      row.append(use, edit);
      return row;
    }));
  }

  function showPlan() {
    $('nam-plan').hidden = direct || !plan;
    if (direct || !plan) return;
    $('nam-summary').textContent = plan.summary || '';
    $('nam-pickup').textContent = [query?.guitar?.name, plan.pickup].filter(Boolean).join(' · ');
    const settings = plan.settings;
    const eq = settings.eq;
    $('nam-settings').textContent =
      `딜레이 ${Math.min(settings.delayMs, 800)}ms / ${settings.delayMix}% · 리버브 ${settings.reverbMix}% · EQ 저역 ${eq.bass} / 중역 ${eq.mid} / 고역 ${eq.treble} dB`;
    const storedPart = matchingSongPart();
    $('nam-preview').textContent = storedPart
      ? `저장된 ${storedPart.label} 톤으로 연주` : `${patchCode(plan.previewSlot - 1)} 기본 톤으로 연주`;
    $('nam-save-preview').hidden = !!storedPart;
  }

  function matchingSongPart() {
    if (!query || state.instrument === 'bass') return null;
    const title = searchText(query.title);
    const artist = searchText(query.artist || '');
    const matches = state.songSetlist.filter(({ song }) => {
      const names = splitSong(song);
      return searchText(names.title) === title && (!artist || searchText(names.artist) === artist);
    });
    if (matches.length !== 1) return null;
    const labels = { lead: /^(lead|solo)$/i, clean: /^(clean|intro)$/i, rhythm: /^(rhythm|riff|verse|main)$/i };
    const candidates = matches[0].parts.filter(part => !part.tone?.model);
    return query.part === 'auto' ? candidates[0] : candidates.find(part => labels[query.part]?.test(part.label));
  }

  function clearResults() {
    searchId = modelId = downloadId = -1;
    catalog = localCapture = query = null;
    $('nam-more').hidden = true;
    $('nam-browse').disabled = false;
    $('nam-download').hidden = $('nam-open-tone').hidden = false;
    $('nam-local-label').hidden = $('nam-target').hidden = true;
    $('nam-local-gear').value = '';
    plan = null;
    selectedTone = null;
    modelList = [];
    loadingModels = false;
    $('nam-search').disabled = false;
    $('nam-results').replaceChildren();
    $('nam-models').hidden = true;
    modelStatus('');
    showPlan();
  }

  function setMode(isDirect) {
    direct = isDirect;
    clearResults();
    $('nam-direct').hidden = !direct;
    namSearch.hidden = direct;
    $('nam-mode-direct').setAttribute('aria-pressed', String(direct));
    $('nam-mode-song').setAttribute('aria-pressed', String(!direct));
    showAccount(account);
    status('');
  }

  function openFinder(saved, isDirect = !!saved?.query?.direct) {
    finderSourceView = null;
    $('btn-return-nam').hidden = true;
    setMode(isDirect);
    $('nam-keywords').value = '';
    const start = saved?.query || { part: 'auto', architecture: 2 };
    $('nam-song').value = start.title || '';
    $('nam-artist').value = start.artist || '';
    $('nam-part').value = start.part || 'auto';
    $('nam-catalog-format').value = $('nam-architecture').value = String(start.architecture || 2);
    renderGuitarSelect();
    if (saved?.query?.guitar?.id && guitars.some((guitar) => guitar.id === saved.query.guitar.id)) {
      $('nam-guitar').value = saved.query.guitar.id;
    }
    query = saved?.query || null;
    plan = saved?.plan || null;
    $('nam-resume').hidden = !pendingNam || saved === pendingNam;
    if (saved?.model) {
      const connection = saved.slot ? `${patchCode(saved.slot - 1)}에 연결됨` : 'NAM 파일 저장됨';
      const quality = Number.isFinite(saved.registration?.melDb)
        ? `원본 NAM 대비 변환 모델의 평균 주파수 대역 차이 ${saved.registration.melDb} dB` : '';
      status(saved.tone?.local ? `${saved.model.name} · ${connection} · 다시 적용하려면 .nam 파일을 여세요.`
        : [saved.model.name, saved.tone?.creator || 'TONE3000', connection, quality].filter(Boolean).join(' · '));
    } else {
      status(saved ? 'GP-5 기본 톤으로 저장된 설정입니다.' : '');
    }
    showPlan();
    if (saved?.tone && !saved.tone.local) {
      renderTones([saved.tone]);
    }
    if (!namDialog.open) namDialog.showModal();
    namDialog.scrollTop = 0;
    if (saved?.model && saved.tone && !saved.tone.local) {
      selectedTone = saved.tone;
      $('nam-tone-name').textContent = selectedTone.title;
      $('nam-models').hidden = false;
      renderModels([saved.model]);
      $('nam-models').scrollIntoView({ block: 'nearest' });
    }
  }

  function showNamAccountSettings() {
    finderSourceView = state.view;
    namDialog.close();
    $('btn-return-nam').hidden = false;
    switchView('settings');
    const settings = $('settings-tones');
    if (direct || !account.connected) $('nam-account-settings').open = true;
    (direct ? $('nam-account-settings') : settings).scrollIntoView({ block: 'start' });
    $('btn-return-nam').focus({ preventScroll: true });
  }

  function renderTones(tones) {
    $('nam-results').replaceChildren(...tones.map((tone) => {
      const button = action('', 'nam-choice-main nam-candidate', () => chooseTone(tone));
      button.dataset.toneId = String(tone.id);
      button.toggleAttribute('data-selected', selectedTone?.id === tone.id);
      const gear = tone.gear === 'amp-cab' ? '앰프 + 캐비닛' : '앰프 헤드';
      button.append(element('strong', tone.title), element('small',
        [tone.creator, gear, tone.license].filter(Boolean).join(' · ')));
      return button;
    }));
  }

  function selectDirectTone(tone, architecture) {
    // A direct capture is neutral. P02 supplies the cabinet only for head-only models.
    query = { direct: true, title: tone.title, artist: '', architecture, part: 'auto',
      guitar: { ...guitars.find(guitar => guitar.id === activeGuitar) } };
    plan = { source: 'direct', partLabel: 'NAM', previewSlot: 2, settings: {} };
  }

  function browse(page) {
    if (installDraft) return;
    if (page === 1) {
      clearResults();
      const parsed = FrostNamStorage.catalogInput($('nam-keywords').value);
      if (!parsed) return status('앰프 이름이나 https://www.tone3000.com/tones/ 링크를 입력하세요.');
      if (!bridge?.browseTones) return status('톤 검색은 Android 앱에서 사용할 수 있습니다.');
      if (!account.connected) {
        status('검색하려면 TONE3000 계정을 연결하세요. 받은 .nam 파일은 바로 열 수 있습니다.');
        return;
      }
      catalog = { ...parsed, architecture: Number($('nam-catalog-format').value), tones: new Map(), page: 0 };
    }
    if (!catalog) return;
    searchId = ++request;
    $('nam-more').disabled = $('nam-browse').disabled = true;
    status('TONE3000에서 톤을 찾는 중…');
    bridge.browseTones(searchId, catalog.keywords, catalog.toneId, page, catalog.architecture);
  }

  function directResults(event) {
    $('nam-more').disabled = $('nam-browse').disabled = false;
    if (event.state === 'find_error') return status(event.message);
    catalog.page++;
    for (const tone of event.tones) catalog.tones.set(tone.id, tone);
    const tones = [...catalog.tones.values()];
    renderTones(tones);
    $('nam-more').hidden = !event.more;
    status(tones.length ? `A${catalog.architecture} · ${tones.length}개 톤` : '이 형식에서 일치하는 TONE3000 후보가 없습니다.');
    if (tones.length === 1 && !event.more && namDialog.open) chooseTone(tones[0]);
    else if (namDialog.open && catalog.page === 1) $('nam-results').scrollIntoView({ block: 'start' });
  }

  async function loadLocal(file) {
    clearResults();
    const id = searchId = ++request;
    status('NAM 파일을 확인하는 중…');
    try {
      if (!/\.nam$/i.test(file.name) || !file.size || file.size > 16 * 1024 * 1024) {
        return status('16MB 이하의 A2 .nam 파일을 선택하세요. ZIP은 먼저 압축을 풀어 주세요.');
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      FrostNamStorage.parseCapture(bytes);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (id !== searchId) return;
      const key = 'local-' + Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
      const title = file.name.slice(0, -4).trim().slice(0, 100) || 'NAM';
      localCapture = { bytes, key };
      selectedTone = { id: key, title, local: true, gear: '' };
      $('nam-catalog-format').value = '2';
      selectDirectTone(selectedTone, 2);
      $('nam-tone-name').textContent = title;
      $('nam-open-tone').hidden = $('nam-download').hidden = true;
      $('nam-models').hidden = $('nam-local-label').hidden = false;
      renderModels([{ id: key, name: title, size: 'A2' }]);
      status('캡처 종류를 선택하세요.');
      $('nam-models').scrollIntoView({ block: 'nearest' });
    } catch {
      if (id === searchId) status('지원하지 않는 파일입니다. NAM A2 WaveNet 캡처를 선택하세요.');
    }
  }

  function chooseTone(tone) {
    if (installDraft) return;
    if (direct && catalog) selectDirectTone(tone, catalog.architecture);
    if (!query || !plan) return;
    if (!account.connected) {
      status('추천 및 다운로드 계정에서 TONE3000에 로그인하세요.');
      $('btn-nam-accounts').scrollIntoView({ block: 'nearest' });
      return;
    }
    if (selectedTone?.id === tone.id && (loadingModels || modelList.length)) {
      $('nam-models').scrollIntoView({ block: 'nearest' });
      return;
    }
    selectedTone = tone;
    $('nam-results').querySelectorAll('.nam-candidate').forEach((button) => {
      button.toggleAttribute('data-selected', Number(button.dataset.toneId) === tone.id);
    });
    modelList = [];
    $('nam-tone-name').textContent = tone.title;
    $('nam-model').replaceChildren();
    $('nam-models').hidden = false;
    $('nam-download').disabled = true;
    updateInstallButton();
    modelStatus('캡처 목록을 읽는 중…');
    loadingModels = true;
    modelId = ++request;
    bridge.listNamModels(modelId, tone.id, query.architecture);
    $('nam-models').scrollIntoView({ block: 'nearest' });
  }

  function renderModels(models) {
    loadingModels = false;
    modelList = models;
    const matching = { clean: /clean/i, crunch: /crunch|edge/i, lead: /lead|solo|drive/i, high: /high.gain|metal|lead/i };
    const toneFamily = matching[plan.gain];
    const best = toneFamily ? models.find((model) => toneFamily.test(model.name)) : null;
    const select = $('nam-model');
    select.replaceChildren(...models.map((model) => {
      const option = element('option', [model.name, model.size].filter(Boolean).join(' · '));
      option.value = model.id;
      return option;
    }));
    if (best) select.value = String(best.id);
    $('nam-download').disabled = !models.length;
    updateInstallButton();
    modelStatus(models.length ? '' : '선택한 NAM 형식으로 받을 수 있는 캡처가 없습니다.');
  }

  function savePart(slot, model, registration = null) {
    if (!query || !plan || !Number.isInteger(slot) || slot < 1 || slot > DEVICE_PRESET_COUNT) return;
    const fullName = [query.artist, query.title].filter(Boolean).join(' — ');
    let index = state.songSetlist.findIndex((entry) => entry.song === fullName);
    if (index < 0) {
      index = state.songSetlist.length;
      state.songSetlist.push({ song: fullName, parts: [] });
    }
    const song = state.songSetlist[index];
    const tone = { query, plan, slot, model, tone: model ? selectedTone : null, registration };
    const previous = song.parts.findIndex((part) => part.tone?.query?.guitar?.id === query.guitar.id
      && part.tone?.query?.part === query.part && (part.tone?.model?.id ?? null) === (model?.id ?? null));
    const variant = song.parts.some((part, idx) => idx !== previous && (part.label === plan.partLabel
      || part.label.startsWith(plan.partLabel + ' · ')));
    const variantLabel = model?.name || query.guitar.name;
    const part = { label: variant ? `${plan.partLabel} · ${variantLabel}` : plan.partLabel, slot, tone };
    const partIndex = previous < 0 ? song.parts.length : previous;
    song.parts[partIndex] = part;
    saveMobileSetlist();
    if (model && model.id === pendingNam?.model?.id) {
      pendingNam = null;
      localStorage.removeItem('pedalcue_pending_nam');
    }
    namDialog.close();
    switchView('setlist');
    activateMobileSongPart(index, partIndex);
    renderMobileSetlist();
    if (registration?.lowVolume) toast('새 톤을 불러왔습니다. GP-5 본체 VOL이 낮습니다.');
    else if (registration) toast(`${patchCode(slot - 1)}에 저장하고 새 톤을 불러왔습니다.`);
    else toast('곡의 톤 설정을 저장했습니다.');
  }

  function updateInstallButton() {
    const button = $('nam-install');
    $('nam-target').hidden = false;
    $('nam-target').textContent = query?.architecture === 1 ? 'A1은 파일로만 저장할 수 있습니다.'
      : '모델 저장 후 연주를 누르면 현재 소리만 바뀌고 프리셋은 유지됩니다. 프리셋에 저장하면 셋리스트에도 추가됩니다.';
    button.hidden = query?.architecture !== 2;
    button.disabled = !modelList.length || !!installDraft || !bridge?.downloadNamForInstall
      || (selectedTone?.local && !selectedTone.gear);
    button.textContent = savedCapture(selectedTone?.local ? localCapture?.key : Number($('nam-model').value))
      ? 'GP-5 톤 다시 맞추기' : '프리셋에 저장';
    $('nam-play').hidden = button.hidden;
    $('nam-play').disabled = button.disabled;
  }

  function savedCapture(id) {
    if (!query || !id) return null;
    return state.songSetlist.flatMap(song => song.parts).find(({ tone }) => tone?.registration &&
      tone.model?.id === id && tone.query?.title === query.title && tone.query?.artist === query.artist &&
      tone.query?.part === query.part && tone.query?.guitar?.id === query.guitar.id) || null;
  }

  function installBusy(busy) {
    $('btn-close-nam').disabled = busy;
    for (const control of ['nam-model', 'nam-song', 'nam-artist', 'nam-part', 'nam-guitar', 'nam-architecture',
      'nam-search', 'nam-download', 'nam-open-tone', 'btn-nam-accounts', 'nam-resume', 'nam-preview', 'nam-save-preview']) {
      $(control).disabled = busy;
    }
    $('nam-results').inert = $('nam-direct').inert = busy;
    for (const control of ['nam-mode-direct', 'nam-mode-song', 'nam-local-gear', 'nam-more']) {
      $(control).disabled = busy;
    }
    bridge?.setNamInstallAwake?.(busy);
    updateInstallButton();
  }

  function readDownload(id, size) {
    if (!(size > 0 && size <= 16 * 1024 * 1024)) throw new Error('변환에 필요한 NAM 파일을 읽지 못했습니다.');
    const bytes = new Uint8Array(size);
    try {
      for (let offset = 0; offset < size; offset += 32768) {
        const chunk = atob(bridge.namInstallChunk(id, offset));
        if (chunk.length !== Math.min(32768, size - offset)) throw new Error('NAM 파일 전송이 끊겼습니다.');
        for (let i = 0; i < chunk.length; i++) bytes[offset + i] = chunk.charCodeAt(i);
      }
    } finally {
      bridge.releaseNamInstall(id);
    }
    return bytes;
  }

  function convertCapture(id, size, name) {
    const bytes = localCapture ? localCapture.bytes.slice() : readDownload(id, size);
    const source = bridge.namWorkerSource();
    if (!source) throw new Error('변환에 필요한 NAM 파일을 읽지 못했습니다.');
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const worker = new Worker(url);
      return new Promise((resolve, reject) => {
        const close = () => { clearTimeout(timer); worker.terminate(); };
        const timer = setTimeout(() => {
          close();
          reject(new Error('이 캡처를 폰에서 변환하는 데 너무 오래 걸립니다.'));
        }, namPrecise() ? 2700000 : 360000);
        worker.onmessage = ({ data }) => {
          if (data.stage === 'done') { close(); resolve(data); return; }
          if (data.stage === 'error' || data.stage === 'quality_rejected') {
            close();
            reject(new Error(data.stage === 'quality_rejected'
              ? '원본 NAM과 차이가 크거나 출력이 작아 저장을 건너뛰었습니다. 다른 캡처나 기본 톤을 들어보세요.'
              : '이 A2 캡처를 GP-5 모델로 변환하지 못했습니다. 다른 캡처를 선택하세요.'));
            return;
          }
          const label = { rendering: '원본 NAM을 분석하는 중', fitting: data.retry ? '앰프 모델을 한 번 더 정밀하게 맞추는 중' : 'GP-5용 앰프 모델을 만드는 중', checking: '원본 NAM과 음색·출력 레벨을 비교하는 중' }[data.stage];
          if (label) modelStatus(`${label}${data.percent == null ? '' : ` · ${data.percent}%`}…`);
        };
        worker.onerror = () => { close(); reject(new Error('폰에서 NAM 변환을 실행하지 못했습니다.')); };
        worker.postMessage({ bytes, name, precise: namPrecise() }, [bytes.buffer]);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function finishInstall(error) {
    installDraft = null;
    installBusy(false);
    if (error) modelStatus(error.message || 'GP-5에 적용하지 못했습니다.');
  }

  async function applyCapture(draft, size) {
    let installed;
    try {
      const toneName = asciiName(draft.model.name, `NAM${draft.model.id}`, 15);
      const presetName = asciiName(`${query.title} ${plan.partLabel}`, `NAM ${draft.model.id}`, 16);
      const converted = convertedCapture?.modelId === draft.model.id
        ? convertedCapture : { ...await convertCapture(draft.id, size, toneName), modelId: draft.model.id };
      convertedCapture = converted;
      const ask = draft.ask;
      if (state.tunerOn) setTuner(false);
      const previous = savedCapture(draft.model.id);
      const reserved = new Set(state.songSetlist.flatMap(song => song.parts)
        .filter(part => part !== previous).map(part => part.slot - 1));
      installed = await FrostNamStorage.installCapture(ask, {
        preset: plan.previewSlot - 1, name: presetName, record: converted.record, level: converted.level,
        fullCapture: selectedTone.gear === 'amp-cab', settings: plan.settings, reserved,
        replace: previous?.tone.registration, modelOnly: draft.modelOnly,
      }, modelStatus);
      modelStatus('GP-5 DSP에서 저장한 모델을 불러오는 중…');
      if (draft.modelOnly) {
        await FrostUi.previewCapture(ask, installed, modelStatus);
        const { lowVolume } = await FrostNamStorage.verifyCapture(ask, installed);
        namDialog.close();
        finishInstall();
        await FrostUi.openPreview(presetName, installed.model, lowVolume);
        return;
      }
      const { lowVolume } = await FrostNamStorage.verifyCapture(ask, installed,
        FrostMidi.recall(installed.patch, { song: query.title, part: plan.partLabel }));
      convertedCapture = null;
      finishInstall();
      savePart(installed.patch + 1, draft.model, { ...installed, rollback: undefined, lowVolume, melDb: +converted.perceptualError.toFixed(1) });
    } catch (error) {
      try { await installed?.rollback?.(); } catch { /* A lost GP-5 connection can be retried after reconnecting. */ }
      if (installed?.preview) {
        finishInstall(new Error(`MODEL ${installed.model} 저장됨 · ${error.message} 프리셋을 다시 선택하면 원래 소리로 돌아갑니다.`));
      } else finishInstall(error);
    }
  }

  function asciiName(value, fallback, length) {
    return (String.fromCharCode(...FrostMidi.label(value, length)) || fallback).slice(0, length);
  }

  window.frostNamWriting = () => !!installDraft;
  namDialog.addEventListener('cancel', event => { if (installDraft) event.preventDefault(); });

  $('btn-tone3000').addEventListener('click', () => openFinder(null, true));
  $('nam-mode-direct').addEventListener('click', () => { if (!direct) setMode(true); });
  $('nam-mode-song').addEventListener('click', () => { if (direct) setMode(false); });
  $('nam-site').addEventListener('click', () => bridge?.openToneCatalog?.());
  $('nam-import').addEventListener('click', () => $('nam-local').click());
  $('nam-local').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file && !installDraft) loadLocal(file);
  });
  $('nam-local-gear').addEventListener('change', event => {
    if (!selectedTone?.local) return;
    selectedTone.gear = event.target.value;
    status(selectedTone.gear ? '' : '캡처 종류를 선택하세요.');
    updateInstallButton();
  });
  $('nam-catalog').addEventListener('submit', event => {
    event.preventDefault();
    $('nam-keywords').blur();
    browse(1);
  });
  $('nam-more').addEventListener('click', () => browse(catalog.page + 1));
  for (const id of ['nam-keywords', 'nam-catalog-format']) {
    $(id).addEventListener('input', () => { clearResults(); status(''); });
  }
  $('btn-nam-finder').addEventListener('click', () => openFinder(null, true));
  $('btn-nam-accounts').addEventListener('click', showNamAccountSettings);
  $('btn-return-nam').addEventListener('click', () => {
    if (!finderSourceView) return;
    switchView(finderSourceView);
    finderSourceView = null;
    $('btn-return-nam').hidden = true;
    namDialog.showModal();
  });
  $('nam-resume').addEventListener('click', () => openFinder(pendingNam));
  $('btn-saved-tone').addEventListener('click', () => {
    openFinder(state.songSetlist[state.slSongIdx]?.parts[state.slPartIdx]?.tone);
  });
  $('btn-close-nam').addEventListener('click', () => namDialog.close());
  namDialog.addEventListener('close', () => {
    if (!finderSourceView && !namDialog.open && !installDraft) clearResults();
  });
  $('chatgpt-connect').addEventListener('click', () => {
    if (chatGpt.signingIn) bridge?.cancelChatGptSignIn?.();
    else bridge?.connectChatGpt?.(false);
  });
  $('chatgpt-copy-link').addEventListener('click', () => bridge?.copyChatGptSignInLink?.());
  $('chatgpt-copy-diagnostic').addEventListener('click', () => bridge?.copyChatGptDiagnostic?.());
  $('chatgpt-check-connection').addEventListener('click', () => bridge?.checkChatGptConnection?.());
  $('chatgpt-change-account').addEventListener('click', () => bridge?.connectChatGpt?.(true));
  $('chatgpt-disconnect').addEventListener('click', () => {
    $('chatgpt-status').textContent = '';
    bridge?.disconnectChatGpt?.();
  });
  $('chatgpt-usage').addEventListener('click', () => bridge?.openChatGptUsage?.());
  $('btn-guitar-library').addEventListener('click', () => {
    guitarForm.hidden = true;
    renderGuitars();
    guitarDialog.showModal();
  });
  $('btn-close-guitar').addEventListener('click', () => guitarDialog.close());
  $('btn-new-guitar').addEventListener('click', () => showGuitarForm(null));
  $('guitar-remove').addEventListener('click', () => {
    if (guitars.length <= 1 || !editGuitar) return;
    guitars = guitars.filter((guitar) => guitar.id !== editGuitar);
    if (activeGuitar === editGuitar) activeGuitar = guitars[0].id;
    editGuitar = null;
    guitarForm.hidden = true;
    saveGuitars();
    renderGuitarSelect();
    renderGuitars();
  });
  guitarForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('guitar-name').value.trim();
    if (!name) return;
    const id = editGuitar || (crypto.randomUUID?.() ?? `guitar-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const guitar = { id, name,
      pickup: $('guitar-pickup').value, output: $('guitar-output').value,
      body: $('guitar-body').value, notes: $('guitar-notes').value.trim() };
    const at = guitars.findIndex(({ id }) => id === guitar.id);
    if (at < 0) guitars.push(guitar);
    else guitars[at] = guitar;
    setActiveGuitar(guitar.id);
    guitarForm.hidden = true;
    renderGuitars();
  });

  $('nam-account-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (bridge?.connectNam) bridge.connectNam($('nam-client-id').value.trim());
    else showAccountStatus('TONE3000 계정 연결은 Android 앱에서 사용할 수 있습니다.');
  });
  $('nam-open-settings').addEventListener('click', () => bridge?.openNamSettings?.());
  $('nam-disconnect').addEventListener('click', () => bridge?.disconnectNam?.());
  $('nam-guitar').addEventListener('change', () => setActiveGuitar($('nam-guitar').value));
  namSearch.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = $('nam-song').value.trim();
    const guitar = guitars.find(({ id }) => id === $('nam-guitar').value);
    if (!title || !guitar) return;
    if (!bridge?.findNam) {
      status('톤 검색은 Android 앱에서 사용할 수 있습니다.');
      return;
    }
    clearResults();
    const artist = $('nam-artist').value.trim();
    const part = $('nam-part').value;
    const architecture = Number($('nam-architecture').value);
    setActiveGuitar(guitar.id);
    query = { title, artist, part, architecture, guitar: { ...guitar } };
    searchId = ++request;
    status('곡과 기타에 맞는 톤을 찾는 중…');
    $('nam-search').disabled = true;
    bridge.findNam(searchId, JSON.stringify({ title, artist, part, guitar }), architecture);
  });
  $('nam-open-tone').addEventListener('click', () => {
    if (selectedTone) bridge?.openNamTone?.(selectedTone.url);
  });
  $('nam-model').addEventListener('change', updateInstallButton);
  $('nam-download').addEventListener('click', () => {
    const model = modelList.find(({ id }) => id === Number($('nam-model').value));
    if (!model || downloadDraft) return;
    if (!account.connected) {
      status('다시 받으려면 추천 및 다운로드 계정에서 TONE3000에 연결하세요.');
      $('btn-nam-accounts').scrollIntoView({ block: 'nearest' });
      return;
    }
    downloadId = ++request;
    downloadDraft = { id: downloadId, query, plan, model, tone: selectedTone };
    $('nam-download').disabled = true;
    modelStatus('TONE3000에서 NAM 파일을 받는 중…');
    bridge?.downloadNam?.(downloadId, model.id, query.architecture);
  });
  function startInstall(modelOnly) {
    const model = modelList.find(({ id }) => String(id) === $('nam-model').value);
    if (selectedTone?.local && (!selectedTone.gear || model?.id !== localCapture?.key)) return;
    if (!model || installDraft || query?.architecture !== 2) return;
    if (state.protocol !== 'frost' || state.instrument !== 'guitar' || state.mode === 'none') {
      modelStatus('오픈 펌웨어를 실행 중인 GP-5를 먼저 연결하세요.');
      return;
    }
    if (!localCapture && !account.connected && convertedCapture?.modelId !== model.id) {
      modelStatus('캡처를 받으려면 TONE3000 계정을 연결하세요.');
      return;
    }
    if (state.recallStatus === 'loading' || FrostUi.editing()) {
      modelStatus('프리셋 적용이 끝난 뒤 다시 시도하세요.');
      return;
    }
    if (FrostUi.unsaved() && !window.confirm('저장하지 않은 편집 내용이 사라집니다. 계속할까요?')) return;
    installDraft = { id: ++request, model, modelOnly, ask: frostStorageSession() };
    installBusy(true);
    if (localCapture || convertedCapture?.modelId === model.id) applyCapture(installDraft);
    else {
      modelStatus('TONE3000에서 A2 캡처를 받는 중…');
      bridge.downloadNamForInstall(installDraft.id, model.id);
    }
  }
  $('nam-play').addEventListener('click', () => startInstall(true));
  $('nam-install').addEventListener('click', () => startInstall(false));
  $('nam-preview').addEventListener('click', () => {
    const storedPart = matchingSongPart();
    if (storedPart) selectPatch(storedPart.slot - 1, DEVICE_PRESET_COUNT, { song: query.title, part: storedPart.label });
    else if (plan) selectPatch(plan.previewSlot - 1);
    namDialog.close();
  });
  $('nam-save-preview').addEventListener('click', () => {
    if (plan) savePart(plan.previewSlot, null);
  });
  window.__namEvent = (event) => {
    if (installDraft && event.id === installDraft.id) {
      if (event.state === 'install_downloaded') applyCapture(installDraft, event.size);
      else if (event.state === 'install_error') finishInstall(new Error(event.message));
      return;
    }
    if (downloadDraft && event.id === downloadDraft.id
        && ['downloaded', 'download_error', 'download_cancelled'].includes(event.state)) {
      if (event.state === 'downloaded') {
        const saved = { ...downloadDraft, id: undefined };
        pendingNam = saved;
        localStorage.setItem('pedalcue_pending_nam', JSON.stringify(saved));
        $('nam-resume').hidden = false;
      }
      downloadDraft = null;
    }
    if (event.state === 'account') {
      showAccount(event.account);
      if (!account.connected) $('nam-client-id').value = account.clientId || '';
      showAccountStatus(account.connected ? 'TONE3000 계정이 연결됐습니다.' : 'TONE3000 연결을 해제했습니다.');
      return;
    }
    if (event.state === 'auth_error') {
      showAccountStatus(event.message);
      return;
    }
    if (event.id === searchId) {
      if (direct && catalog) {
        directResults(event);
        return;
      }
      if (event.state === 'plan') {
        plan = event.plan;
        showPlan();
        const source = plan.source === 'chatgpt' ? `ChatGPT 구독 · ${plan.model}` : '기본 톤 추천';
        status([source, plan.aiError].filter(Boolean).join(' · '));
        if (namDialog.open) $('nam-plan').scrollIntoView({ block: 'nearest' });
      } else if (event.state === 'catalog' || event.state === 'find_error') {
        $('nam-search').disabled = false;
        if (event.tones?.length) {
          renderTones(event.tones);
          if (namDialog.open) chooseTone(event.tones[0]);
        } else {
          status([plan?.aiError, event.message || '이 형식에서 일치하는 TONE3000 후보가 없습니다.'].filter(Boolean).join(' '));
        }
      }
    } else if (event.id === modelId) {
      if (event.state === 'models' && selectedTone?.id === event.toneId) renderModels(event.models);
      if (event.state === 'models_error') {
        loadingModels = false;
        modelStatus(event.message);
      }
    } else if (event.id === downloadId) {
      downloadId = -1;
      $('nam-download').disabled = false;
      if (event.state === 'downloaded') modelStatus('NAM 파일을 저장했습니다.');
      else if (event.state === 'download_error') modelStatus(event.message);
      else modelStatus('저장을 취소했습니다.');
    }
  };

  try { showAccount(JSON.parse(bridge?.namAccount?.() || '{}')); }
  catch { showAccount({}); }
  window.__chatGptEvent = showChatGpt;
  try { showChatGpt(JSON.parse(bridge?.chatGptAccount?.() || '{}')); }
  catch { showChatGpt({}); }
  renderGuitarSelect();
})();
