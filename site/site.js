'use strict';
// On wide screens the picture of the app is swapped for the app, which reports what it sends to the simulated pedal.
(() => {
  const log = document.querySelector('.log ol');
  const names = JSON.parse(log.dataset.names);
  const screen = document.querySelector('.screen');
  const poster = document.querySelector('.poster');
  if (matchMedia('(min-width: 900px)').matches) {
    const shell = document.createElement('div');
    const frame = document.createElement('iframe');
    shell.className = 'phone';
    frame.title = poster.dataset.title;
    frame.src = poster.href;
    shell.append(frame);
    poster.replaceWith(shell);
  }

  const hex = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
  function show({ patch, label, tuner, bypass }) {
    screen.querySelector('b').textContent = `P${String(patch + 1).padStart(2, '0')}`;
    screen.querySelector('span').textContent = tuner ? names.tuner : label[0] || '';
    screen.querySelector('em').textContent = bypass ? names.cc90 : label[1] || '';
  }
  addEventListener('message', ({ origin, data }) => {
    if (origin !== location.origin || !data?.pedal) return;
    show(data.pedal);
    const row = document.createElement('li');
    const title = document.createElement('span');
    const bytes = document.createElement('code');
    title.textContent = names[data.command] ?? names.other;
    bytes.textContent = hex(data.bytes);
    row.append(title, bytes);
    log.querySelector('.idle')?.remove();
    log.prepend(row);
    while (log.children.length > 4) log.lastElementChild.remove();
  });
})();
