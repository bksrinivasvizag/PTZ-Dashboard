// The phone page. The app on the computer in the hall serves it (remote.js) and talks to the cameras for it.
import { html, render, Component, ARROW, HOUSE, PAD, SETTINGS, SPEEDS, usualSpeeds, Hold, Measured, Presets, Fit, Icon, Modes, CameraScreen } from '../renderer/parts.js';

const DOWN = 'M6 8 L10 12 L14 8';
const FOUR = 'M4 5 H9 V9 H4 Z M11 5 H16 V9 H11 Z M4 11 H9 V15 H4 Z M11 11 H16 V15 H11 Z';
const ONE = 'M4 5 H16 V12 H4 Z M4 15 H7 M10 15 H13 M16 15 H16.01';
const GAP = 6;
const FINGER = matchMedia('(pointer: coarse)').matches;

// ---- The connection to the app: requests one way, and what is new the other way ----
const key = new URLSearchParams(location.search).get('k') || '';
const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
const link = {
  told: {}, n: 0, heard: 0,
  on(name, fn) { this.told[name] = fn; },
  tell(name, data) { this.told[name]?.(data); },
  async ask(path, options = {}, ms = 8000) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
    try { return await fetch(path, { ...options, headers: { 'x-key': key, ...options.headers }, signal: stop.signal }); } finally { clearTimeout(timer); }
  },
  async call(name, ...args) {
    try {
      const r = await this.ask('call', { method: 'POST', body: JSON.stringify({ id: me, n: ++this.n, name, args }) });
      return await r.json();
    } catch { return { ok: false, error: 'No connection to PTZ Dashboard.' }; }
  },
  open() {
    this.source?.close();
    clearTimeout(this.again);
    this.heard = Date.now();
    const source = this.source = new EventSource(`events?k=${encodeURIComponent(key)}&id=${me}`);
    for (const name of ['start', 'config', 'status', 'ping']) source.addEventListener(name, (e) => { this.heard = Date.now(); this.tell(name, JSON.parse(e.data)); });
    source.onerror = () => this.lost();
  },
  /** Tries again until the app answers, or says that the code is an old one. */
  lost() {
    this.source?.close();
    clearTimeout(this.again);
    this.tell('net', 'lost');
    this.again = setTimeout(async () => {
      const r = await this.ask('check', {}, 4000).catch(() => null);
      if (r?.status === 401) this.tell('net', 'refused'); else if (r?.ok) this.open(); else this.lost();
    }, 1000);
  },
  start() {
    this.open();
    // A phone that slept, or left the Wi-Fi, gets no message about it.
    const look = (ms) => { if (!document.hidden && this.source.readyState !== 2 && Date.now() - this.heard > ms) this.open(); };
    setInterval(() => look(25000), 5000);
    document.addEventListener('visibilitychange', () => look(11000));
  }
};

// ---- Pictures. Each is asked for one at a time, so that a slow connection shows fewer pictures and not old ones. ----
const AT_ONCE = 3; // a browser opens only six connections to one computer, and a command must never wait for one
const LARGE = [1280, 960, 640, 480]; // widths of the large picture: smaller when they take too long
const best = () => (innerWidth > 900 ? 0 : 1); // a phone does not show more than 960
const feed = {
  shots: new Set(), busy: 0, level: best(), took: null,
  add(shot) {
    Object.assign(shot, { busy: 0, last: 0, due: 0, seq: 0, from: 0, stop: new AbortController() });
    this.shots.add(shot);
    this.next();
    return () => { this.shots.delete(shot); shot.stop.abort(); };
  },
  next() {
    clearTimeout(this.timer);
    if (document.hidden) return;
    const now = performance.now();
    const free = () => [...this.shots].filter((s) => s.busy < s.most);
    while (this.busy < AT_ONCE) {
      const late = (s) => (now - s.last) / s.every;
      const shot = free().filter((s) => s.due <= now).sort((a, b) => late(b) - late(a))[0];
      if (!shot) break;
      this.get(shot);
    }
    if (this.busy < AT_ONCE && free().length) this.timer = setTimeout(() => this.next(), Math.max(10, Math.min(...free().map((s) => s.due)) - now));
  },
  async get(shot) {
    const began = shot.last = performance.now();
    const { from } = shot;
    shot.due = began + shot.every;
    if (shot.large) shot.from++;
    shot.busy++; this.busy++;
    try {
      const r = await fetch(`picture/${encodeURIComponent(shot.cam)}?w=${shot.large ? LARGE[this.level] : shot.width}&from=${from}`, { headers: { 'x-key': key }, signal: shot.stop.signal });
      if (!r.ok) throw new Error('no picture');
      const seq = Number(r.headers.get('x-picture')), picture = await r.blob();
      if (shot.large) this.measure(performance.now() - began - Number(r.headers.get('x-waited')));
      if (seq < shot.seq - 10) { shot.seq = 0; shot.from = 0; } // the camera was opened again and counts from the start
      if (shot.large) shot.from = Math.max(shot.from, seq + shot.busy); // the other request that is on its way gets the next one
      if (seq > shot.seq) { shot.seq = seq; await shot.show(picture); }
    } catch { shot.due = performance.now() + 1500; }
    shot.busy--; this.busy--;
    this.next();
  },
  measure(ms) {
    this.took = this.took === null ? ms : this.took * 0.8 + ms * 0.2;
    const to = this.took > 700 ? Math.min(this.level + 1, LARGE.length - 1) : this.took < 300 ? Math.max(this.level - 1, best()) : this.level;
    if (to !== this.level) { this.level = to; this.took = null; }
  }
};
document.addEventListener('visibilitychange', () => feed.next());

class Live extends Component {
  state = { waiting: true };
  at = 0;
  keep = (el) => { this.canvas = el; };
  show = async (picture) => {
    const image = await createImageBitmap(picture);
    const { canvas } = this;
    if (canvas) {
      if (canvas.width !== image.width) { canvas.width = image.width; canvas.height = image.height; }
      canvas.getContext('2d').drawImage(image, 0, 0);
      this.at = Date.now();
      if (this.state.waiting) this.setState({ waiting: false });
    }
    image.close();
  };
  componentDidMount() {
    const { cam, large, every = 1000, width = 320 } = this.props;
    this.close = feed.add(this.shot = { cam, large, width, every: large ? 60 : every, most: large ? 2 : 1, show: this.show });
    this.look = setInterval(() => { if (!document.hidden && !this.state.waiting && Date.now() - this.at > 6000) this.setState({ waiting: true }); }, 1000);
  }
  componentDidUpdate() { this.shot.width = this.props.width || 320; }
  componentWillUnmount() { clearInterval(this.look); this.close(); }
  render({ label }) { return html`<canvas ref=${this.keep} width="16" height="9" role="img" aria-label=${label}></canvas>${this.state.waiting && html`<span class="message soft">Connecting…</span>`}`; }
}

// ---- Arranging the screen ----
/** One large picture with the small ones below it, and the controls below or, when the phone is held sideways, beside them. The controls always fit:
 * when the screen is too low, the small pictures lose their name bar first, and then the large picture gets smaller. */
function layoutOne(box) {
  const n = Number(box.dataset.cams), wide = box.clientWidth > box.clientHeight * 1.15, roomy = wide && box.clientHeight >= 520;
  const set = (name, px) => box.style.setProperty(name, `${Math.floor(px)}px`);
  const rows = n < 2 ? 0 : Math.ceil(n / 6), cols = Math.max(4, Math.ceil(n / Math.max(1, rows)));
  box.classList.toggle('wide', wide);
  box.classList.toggle('roomy', roomy);
  box.classList.remove('tight', 'low');
  const pad = getComputedStyle(box);
  const W = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), H = box.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
  box.style.setProperty('--cols', cols);
  const body = box.querySelector('.body');
  const over = () => (body ? body.scrollHeight - body.clientHeight : 0);
  if (!wide) {
    set('--left', W); set('--big', W * 9 / 16);
    if (over() > 0) box.classList.add('tight');
    if (over() > 0 && H < 620) box.classList.add('low');
    if (over() > 0) set('--big', Math.max(90, W * 9 / 16 - over()));
    return;
  }
  const room = H - (roomy ? 48 : 0);
  let left = W - Math.min(480, Math.max(290, W * 0.34)) - 8;
  for (let i = 0; i < 5; i++) {
    const strip = rows * ((left - (cols - 1) * GAP) / cols * 9 / 16 + 21 + GAP);
    left = Math.min(left, Math.max(200, (room - strip) * 16 / 9));
  }
  set('--left', left); set('--big', left * 9 / 16);
  if (over() > 0) box.classList.add('low');
}

const NAMES = 24, BUTTON = 40; // px: a name, and a preset button with the space below it
/** All pictures of a hall. Each has its first presets beside it or below it, or only its name when there is no room for them. */
function arrange(n, w, h) {
  let best = { score: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols), cw = (w - (cols - 1) * GAP) / cols, ch = (h - (rows - 1) * GAP) / rows;
    const take = (kind, width, worth, presets) => { const score = width * width * worth; if (width > 40 && score > best.score) best = { kind, cols, width: Math.floor(width), score, presets }; };
    const beside = Math.min(cw - 124, ch * 16 / 9), below = Math.min(cw, (ch - BUTTON) * 16 / 9);
    if (beside >= 110 && ch >= NAMES + 2 * BUTTON) take('beside', beside, 1.2, Math.floor((Math.min(ch, Math.max(beside * 9 / 16, NAMES + 2 * BUTTON)) - NAMES + 4) / BUTTON));
    if (below >= 220) take('below', below, 1, Math.floor((below - 90) / 88));
    take('plain', Math.min(cw, (ch - NAMES) * 16 / 9), 0.7, 0);
  }
  return best;
}

class Every extends Measured {
  render({ cams, cell }) {
    const { w, h } = this.state;
    const a = arrange(cams.length, w, h);
    return html`<div class="every ${a.kind || ''}" ref=${this.keep} style=${a.kind ? { gridTemplateColumns: a.kind === 'beside' ? `repeat(${a.cols}, minmax(0, 1fr))` : `repeat(${a.cols}, ${a.width}px)`, '--w': `${a.width}px` } : {}}>${a.kind && cams.map((c) => cell(c, a))}</div>`;
  }
}

const KEEP = ['hall', 'cam', 'tab', 'all', 'open', 'speed'];
const kept = () => { try { return JSON.parse(localStorage.getItem('phone')) || {}; } catch { return {}; } };

class Phone extends CameraScreen {
  link = link;
  state = { net: 'connecting', halls: [], cams: [], status: {}, speeds: usualSpeeds(), picks: {}, preset: {}, dialog: null, toast: '', hall: null, cam: null, tab: 'Movement', all: false, open: 'iris', speed: 1, menu: false, ...kept() };

  componentDidMount() {
    link.on('net', (net) => this.setState({ net }));
    link.on('start', ({ config, status }) => { this.active = null; this.setState({ net: 'ok', status: Object.fromEntries(status.map((s) => [s.id, s])) }); this.setConfig(config); });
    link.on('config', (c) => this.setConfig(c));
    link.on('status', (s) => this.setState((st) => ({ status: { ...st.status, [s.id]: s } })));
    if (key) link.start(); else this.setState({ net: 'refused' });
  }
  componentDidUpdate(_props, before) {
    const active = (this.state.net === 'ok' && !this.state.all && this.controlled()?.id) || null;
    if (active !== this.active) { this.active = active; if (this.state.net === 'ok') link.call('camera:active', active); }
    if (KEEP.some((k) => this.state[k] !== before[k])) { try { localStorage.setItem('phone', JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, this.state[k]])))); } catch { /* it then starts at the first hall */ } }
  }
  setConfig({ halls, cams, speeds }) {
    this.setState((s) => {
      const has = (h) => cams.some((c) => c.hall === h.id);
      const known = (s.hall === 'all' && halls.length > 1) || halls.some((h) => h.id === s.hall && has(h));
      return { halls, cams, speeds: usualSpeeds(speeds), hall: known ? s.hall : (halls.find(has) || halls[0]).id };
    });
  }
  shown() { const { halls, cams, hall } = this.state; return halls.filter((h) => hall === 'all' || h.id === hall).flatMap((h) => cams.filter((c) => c.hall === h.id)); }
  controlled() { const list = this.shown(); return list.find((c) => c.id === this.state.cam) || list[0]; }

  // ---- Pictures ----
  picture(cam, props, small) {
    const st = this.state.status[cam.id];
    if (st?.online) return html`<${Live} key=${cam.id} cam=${cam.id} label=${`Live picture from ${cam.name}`} ...${props} />`;
    if (!st || st.online === null) return html`<span class="message soft">Connecting…</span>`;
    if (small) return html`<span class="message soft">${st.needLogin ? 'Login' : 'Offline'}</span>`;
    return html`<div class="message"><strong>${st.needLogin ? 'This camera needs a login' : 'Camera not answering'}</strong><span class="soft">${st.needLogin ? 'Enter it in PTZ Dashboard on the computer.' : 'Check its power and network cable.'}</span>${!st.needLogin && html`<button type="button" class="outline" onClick=${() => this.call('camera:retry', cam.id)}>Try again</button>`}</div>`;
  }
  head() {
    const { hall, halls, all } = this.state;
    const name = hall === 'all' ? 'All cameras' : halls.find((h) => h.id === hall)?.name;
    return html`<header>${halls.length > 1 ? html`<button type="button" class="hall" aria-haspopup="menu" onClick=${() => this.setState({ menu: true })}><span class="clip">${name}</span><${Icon} path=${DOWN} /></button>` : html`<h1 class="hall clip">${name}</h1>`}
      ${this.shown().length > 1 && html`<button type="button" class="outline views" onClick=${() => this.setState({ all: !all })}><${Icon} path=${all ? ONE : FOUR} /><span>${all ? 'One picture' : 'All pictures'}</span></button>`}</header>`;
  }
  control = (cam) => this.setState({ cam: cam.id, all: false });

  everyScreen(cams) {
    const cell = (c, a) => {
      const st = this.state.status[c.id], off = !st?.online || this.state.net !== 'ok';
      return html`<section class="cell" key=${c.id} aria-label=${c.name}><button type="button" class="shot-picture" aria-label=${`Control ${c.name}`} onClick=${() => this.control(c)}>${this.picture(c, { width: Math.min(960, a.width * Math.min(devicePixelRatio, 1.5)), every: 250 }, true)}</button>
        <div class="side"><b class="clip">${c.name}</b>${(st?.state?.presets || []).slice(0, a.presets).map((p) => html`<button type="button" key=${p.n} disabled=${off} class=${this.state.preset[c.id] === p.n ? 'on' : ''} onClick=${() => this.recall(c.id, p.n)}><span>${p.name}</span></button>`)}</div></section>`;
    };
    return html`<div class="page"><div class="top">${this.head()}</div><${Every} cams=${cams} cell=${cell} /></div>`;
  }

  // ---- One camera ----
  oneScreen(cams) {
    const s = this.state;
    const cam = this.controlled(), st = s.status[cam.id], c = this.camState(cam.id);
    const off = !st?.online || s.net !== 'ok';
    return html`<${Fit} cls="page" layout=${layoutOne} cams=${cams.length} content=${[cams.length, cam.id, !!c, s.tab, s.open, c?.wb?.mode, c?.shutter?.mode, c?.presets.length].join()}>
      <div class="top">${this.head()}</div>
      <div class="big">${this.picture(cam, { large: true })}${st?.online && html`<span class="badge num clip">${cam.name}${c ? `, zoom ${c.zoom.percent}%` : ''}</span>`}</div>
      ${cams.length > 1 && html`<div class="strip">${cams.map((x) => html`<button type="button" key=${x.id} class="shot ${x === cam ? 'picked' : ''}" aria-label=${x.name} aria-pressed=${x === cam} onClick=${() => this.control(x)}><span class="shot-picture">${this.picture(x, {}, true)}</span><b class="clip">${x.name}</b></button>`)}</div>`}
      <div class="controls" role="region" aria-label=${`Controls for ${cam.name}`}>
        <${Modes} label="Controls" value=${s.tab} options=${['Movement', 'Presets', 'Settings'].map((t) => [t, t])} pick=${(tab) => this.setState({ tab })} />
        <div class="body" key=${`${cam.id} ${s.tab}`}>${c ? this[`tab${s.tab}`]?.(cam.id, c, off) : html`<p class="soft">${st?.online === false ? 'The controls appear when this camera answers.' : 'Connecting…'}</p>`}</div>
      </div><//>`;
  }
  tabMovement(id, c, off) {
    const { speed, speeds } = this.state;
    const move = (x, y) => () => { this.moved(id); this.send(id, 'move', { x, y, speed: speeds.move[speed] }); };
    const zoom = (dir, sign, label) => html`<${Hold} label=${label} disabled=${off} onStart=${() => { this.moved(id); this.send(id, 'zoom', { dir, speed: speeds.zoom[Math.min(speed, 2)] }); }} onStop=${() => this.send(id, 'zoom', { dir: 0 })}>${sign}<//>`;
    return html`<div class="move"><div class="pad">${PAD.map((d) => (d ? html`<${Hold} key=${d[0]} label=${d[0]} disabled=${off} onStart=${move(d[1], d[2])} onStop=${() => this.send(id, 'stopMove')}><${Icon} path=${ARROW} turn=${d[3]} /><//>`
      : html`<button type="button" key="home" aria-label="Home position" disabled=${off} onClick=${() => { this.moved(id); this.send(id, 'home'); }}><${Icon} path=${HOUSE} /></button>`))}</div>
      <div class="zoom">${zoom(1, '+', 'Zoom in')}<span class="soft">Zoom</span>${zoom(-1, '−', 'Zoom out')}</div></div>
      <div class="speeds" role="group" aria-label="Speed">${SPEEDS.move.names.map((name, i) => html`<button type="button" key=${name} class=${speed === i ? 'on' : ''} aria-pressed=${speed === i} onClick=${() => this.setState({ speed: i })}>${name}</button>`)}</div>`;
  }
  tabPresets(id, c, off) {
    return html`<div class="between"><b>Presets <span class="soft num">${c.presets.length || ''}</span></b><button type="button" class="link" disabled=${off || !c.freeSlot} onClick=${() => this.askPreset(id)}>Save this position</button></div>
      ${c.presets.length ? html`<${Presets} list=${c.presets} current=${this.state.preset[id]} off=${off} pick=${(n) => this.recall(id, n)} save=${(n) => this.askPreset(id, n)} />` : html`<p class="soft">No presets saved on this camera.</p>`}
      ${c.presets.length > 0 && html`<p class="soft hint">${FINGER ? 'Hold a preset' : 'Right-click a preset'} to save the present position in it.</p>`}`;
  }
  tabSettings(id, c, off) {
    const list = SETTINGS.filter(([k]) => c[k]);
    const [open, title] = list.find(([k]) => k === this.state.open) || list[0] || [];
    if (!open) return html`<p class="soft">This camera has no settings to change here.</p>`;
    return html`<div class="cells n${list.length}">${list.map(([k, name]) => html`<button type="button" key=${k} class=${k === open ? 'open' : ''} aria-pressed=${k === open} onClick=${() => this.setState({ open: k })}><small>${name}</small><b class="num">${this.settingText(k, c)}</b></button>`)}</div>
      <section class="opened" aria-label=${title}><div class="between"><b>${title}</b><b class="num">${this.settingText(open, c)}</b></div>${this.setting(open, title, id, c, off)}</section>`;
  }

  // ---- On top of the screen ----
  // A tap beside it closes it. The finger that opened it by holding a preset is lifted there too, and must not.
  sheet(title, body) { return html`<div class="cover" onPointerDown=${(e) => { this.beside = e.target === e.currentTarget; }} onClick=${(e) => { if (e.target === e.currentTarget && this.beside) this.setState({ dialog: null, menu: false }); this.beside = false; }}><div class="sheet" role="dialog" aria-modal="true" aria-label=${title}>${body}</div></div>`; }
  hallMenu() {
    const { halls, cams, hall } = this.state;
    const row = (id, name, n) => html`<button type="button" key=${id} class=${hall === id ? 'on' : ''} onClick=${() => this.setState({ hall: id, menu: false, cam: null })}><span class="clip">${name}</span><span class="num">${n}</span></button>`;
    return this.sheet('Halls', html`<div class="rows">${halls.map((h) => row(h.id, h.name, cams.filter((c) => c.hall === h.id).length))}${row('all', 'All cameras', cams.length)}</div>`);
  }
  presetSheet() {
    const d = this.state.dialog;
    return this.sheet('Save preset', html`<form onSubmit=${this.savePreset}><h2>Save preset</h2>${this.presetFields(d)}<div class="error" role="alert">${d.error}</div>
      <div class="actions"><button type="button" class="outline" onClick=${() => this.setState({ dialog: null })}>Cancel</button><button type="submit" class="main-action" disabled=${d.busy}>${d.busy ? 'Saving…' : 'Save'}</button></div></form>`);
  }
  render() {
    const s = this.state;
    if (s.net === 'refused') return html`<div class="empty"><h1>${key ? 'This code does not work any more' : 'A code is needed'}</h1><p class="soft">On the computer in the hall, open PTZ Dashboard, choose <strong>Phone control</strong>, and scan the code shown there.</p></div>`;
    const ready = s.halls.length > 0, cams = ready ? this.shown() : [];
    const lost = s.net === 'lost' && html`<div class="lost" role="alert"><strong>No connection to PTZ Dashboard</strong><span>Is the app open on the computer in the hall, and is this phone on the same network? Trying again…</span></div>`;
    if (!ready) return html`<div class="empty">${lost || html`<p class="soft">Connecting…</p>`}</div>`;
    return html`${cams.length ? (s.all && cams.length > 1 ? this.everyScreen(cams) : this.oneScreen(cams)) : html`<div class="page"><div class="top">${this.head()}</div><div class="empty"><p class="soft">No cameras in this hall yet.</p></div></div>`}
      ${lost}${s.menu && this.hallMenu()}${s.dialog && this.presetSheet()}<div role="status">${s.toast && html`<div class="toast">${s.toast}</div>`}</div>`;
  }
}

render(html`<${Phone} />`, document.getElementById('app'));
