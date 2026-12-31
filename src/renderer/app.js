import { html, render, Component, ARROW, HOUSE, PAD, SETTINGS, SPEEDS, usualSpeeds, valueText, hint, Hold, Measured, Presets, Fit, Icon, Slide, Modes, CameraScreen } from './parts.js';

const ptz = window.ptz;
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const GRIP = 'M7 5 H7.01 M13 5 H13.01 M7 10 H7.01 M13 10 H13.01 M7 15 H7.01 M13 15 H13.01';
const MAC = /Mac/.test(navigator.userAgent);
const WINDOWS = /Windows/.test(navigator.userAgent);
const FOLD = 'M12 5 L7 10 L12 15';
const SWAP = 'M4 7 H16 M13 4 L16 7 L13 10 M16 13 H4 M7 10 L4 13 L7 16';
const GEAR = `M${Array.from({ length: 32 }, (_, i) => { const r = i % 4 < 2 ? 8.2 : 6, a = (i - 0.5) * Math.PI / 16; return `${(10 + r * Math.cos(a)).toFixed(1)} ${(10 + r * Math.sin(a)).toFixed(1)}`; }).join(' L')} Z M10 7.4 a2.6 2.6 0 1 0 .01 0`;

// How the app is set up on this computer: whether "With controls" is in use, which cameras were added to or left out of
// each hall there, how they are arranged, the width of the side panel, the sides of presets and movement, and the speeds.
const VIEW_KEY = 'with-controls';
const savedView = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY)) || {}; } catch { return {}; } };
const TEXT_MOST = 4; // px that the text of the controls can be made smaller or larger by hand
const textSize = (v) => Math.max(-TEXT_MOST, Math.min(TEXT_MOST, Math.round(Number(v)) || 0));
const VIEW_PARTS = ['size', 'chosen', 'layouts', 'side', 'hidden', 'share', 'text', 'moveLeft', 'speeds'];
const viewOf = ({ size, chosen, layouts, side, hidden, share, text, moveLeft, speeds }) => ({ on: size === 'desk', chosen, layouts, side, hidden, share, text, moveLeft, speeds });
const fromView = (v) => ({ chosen: v.chosen || {}, layouts: v.layouts || {}, side: Number(v.side) || SIDE, hidden: !!v.hidden, share: Number(v.share) || null, text: textSize(v.text), moveLeft: !!v.moveLeft, speeds: usualSpeeds(v.speeds), ...(v.on ? { size: 'desk' } : {}) });
const PASSWORD_LEAST = 8; // also in backup.js
const camerasText = (n) => `${n} camera${n === 1 ? '' : 's'}`;

// The side panel: any width that leaves REST for the pictures (also in style.css). Below SLIM it shows short names and buttons.
const SIDE = 190, SLIM = 140, SLIMMEST = 70, WIDEST = 420, REST = 540;
const sideWidth = (w) => Math.round(Math.max(SLIMMEST, Math.min(w, WIDEST, Math.max(SIDE, innerWidth - REST))));

// ---- Arranging pictures. All of them are 16:9, with a bar below. ----
const GAP = 6, NAME = 22; // px between pictures, and the name bar under each one
const LINE = 30; // px, the line with name and presets under a picture in the hall view
const widthIn = (cols, rows, w, h, bar) => Math.floor(Math.min((w - (cols - 1) * GAP) / cols, ((h - (rows - 1) * GAP) / rows - bar) * 16 / 9));
/** The number of columns that gives n pictures the most width in an area. `bar` is the height of the bar under each one. */
function bestFit(n, w, h, bar = NAME) {
  let best = { cols: n, width: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const width = widthIn(cols, Math.ceil(n / cols), w, h, bar);
    if (width > best.width) best = { cols, width };
  }
  return best;
}
/** One large picture, and the others in columns beside it, together as high as the large one. */
function largeFit(n, w, h) {
  let best = null;
  for (let cols = 1; cols < n; cols++) {
    const rows = Math.ceil((n - 1) / cols);
    // The height at which the pictures are exactly as wide as the area.
    const full = (w * 9 / 16 + NAME * (1 + cols) + cols * GAP * ((rows - 1) / rows - 9 / 16)) / (1 + cols / rows);
    const high = Math.min(h, full);
    const large = Math.floor((high - NAME) * 16 / 9), small = Math.floor(((high - (rows - 1) * GAP) / rows - NAME) * 16 / 9);
    const area = large ** 2 + (n - 1) * small ** 2;
    if (small > 40 && area > (best?.area || 0)) best = { cols, rows, large, small, area };
  }
  return best;
}
// The choices under "Layout". Each drawing is a list of boxes: x, y, width, height.
const LAYOUTS = [
  ['auto', 'Automatic', 'largest pictures', [[1, 1, 22, 14]]],
  ['1', 'One row', '', [[1, 5, 4, 6], [7, 5, 4, 6], [13, 5, 4, 6], [19, 5, 4, 6]]],
  ['2', 'Two rows', '', [[3, 1, 8, 6], [13, 1, 8, 6], [3, 9, 8, 6], [13, 9, 8, 6]]],
  ['3', 'Three rows', '', [[6, 0, 5, 4], [13, 0, 5, 4], [6, 6, 5, 4], [13, 6, 5, 4], [6, 12, 5, 4], [13, 12, 5, 4]]],
  ['large', 'One large', 'the camera you control', [[1, 1, 15, 14], [18, 1, 5, 4], [18, 6, 5, 4], [18, 11, 5, 4]]]
];

/** A live picture. The stream is closed when the picture leaves the screen. */
class Live extends Component {
  state = { n: 0, waiting: true };
  retry = null;
  restart = () => { clearTimeout(this.retry); this.setState((s) => ({ n: s.n + 1, waiting: true })); };
  failed = () => { clearTimeout(this.retry); this.setState({ waiting: true }); this.retry = setTimeout(this.restart, 2500); };
  keep = (el) => { if (this.img && this.img !== el) this.img.src = BLANK; this.img = el; };
  componentDidUpdate(old) { if (old.nonce !== this.props.nonce) this.restart(); }
  componentWillUnmount() { clearTimeout(this.retry); if (this.img) this.img.src = BLANK; }
  render({ address, video, alt }) {
    const src = `http://${address}/-wvhttp-01-/video.cgi?v=${video || 'jpg:1280x720'}`;
    return html`<img key=${`${src}#${this.state.n}`} ref=${this.keep} src=${src} alt=${alt} draggable=${false} onLoad=${() => this.setState({ waiting: false })} onError=${this.failed} />
      ${this.state.waiting && html`<span class="message soft">Connecting…</span>`}`;
  }
}

// The picture and all its options are always on screen together. Only a long list of presets scrolls.

/** All pictures of a hall on one screen. When they get too small for preset buttons, only the name stays below them. */
class Pictures extends Measured {
  render({ n, big, children }) {
    const { w, h } = this.state;
    let { cols, width } = bestFit(n, w, h, LINE);
    const slim = width < (big ? 240 : 190);
    if (slim) ({ cols, width } = bestFit(n, w, h));
    if (!big && width > w * 0.28) { width = Math.floor(w * 0.28); cols = Math.floor((w + GAP) / (width + GAP)); }
    return html`<div class="grid ${slim ? 'slim' : ''}" ref=${this.keep} style=${{ gridTemplateColumns: `repeat(${cols}, ${width}px)` }}>${children}</div>`;
  }
}

const MOST = 1.35; // controls become this much larger, when there is room that the pictures can't use
/** Sets the largest scale between `least` and `most` that is ok, in steps of 0.03. The style sheet uses it as `zoom: var(--s)`. Returns it, or 0 when none is ok. */
function scale(box, name, least, most, ok) {
  const works = (s) => { box.style.setProperty(name, s.toFixed(3)); return ok(); };
  if (works(most)) return most;
  if (!works(least)) return 0;
  let bad = most, good = least;
  while (bad - good > 0.03) { const s = (bad + good) / 2; if (works(s)) good = s; else bad = s; }
  // A scroll bar that just came up takes room too, so make sure that it is gone.
  while (!works(good) && good > least) good = Math.max(least, good - 0.03);
  return good;
}
const heightOf = (el) => el?.getBoundingClientRect().height || 0;
const whole = (el) => !el || (el.scrollHeight <= el.clientHeight + 1 && el.offsetWidth === el.clientWidth); // the widths differ by a scroll bar
const notWider = (el) => [el, ...el.querySelectorAll('.panel, .bar button, .modes, .speeds, .line, .between, .choices button')].every((e) => e.scrollWidth <= e.clientWidth + 1);

/** Gives the presets the height that nothing else uses, so that fewer of them have to be scrolled to. The arrows beside them grow with it. */
function morePresets(box, spare, zoom, most) {
  const list = box.querySelector('.presets');
  if (!list || spare <= 1) return;
  const need = Math.max(most, Math.ceil(list.dataset.count / Math.max(1, Math.floor((list.clientWidth - 4) / 74))) * 32);
  box.style.setProperty('--presets', `${Math.min(need, list.clientHeight + Math.floor(spare / zoom) - 1)}px`);
}

/** The side list: first rows closer together, then only the cameras of the open hall, and smaller text last. */
function layoutNav(box) {
  const ok = () => whole(box.querySelector('.halls')) && whole(box.querySelector('.fresh'));
  for (const [close, short, least] of [[false, false, 0.88], [true, false, 0.8], [true, true, 0.4]]) {
    box.classList.toggle('close', close); box.classList.toggle('short', short);
    if (scale(box, '--s', least, 1, ok)) return;
  }
}

const PAD_LEAST = 124, SPEEDS_LEAST = 292; // px: the arrows, and the speeds beside them
/** The arrows are as high as the box they are in. This makes them as wide as they are high, when the speeds leave the room. */
function widenPad(box) {
  const pad = box.querySelector('.pad');
  if (pad) box.style.setProperty('--pad', `${Math.max(PAD_LEAST, Math.min(pad.clientHeight, pad.parentElement.clientWidth - 12 - SPEEDS_LEAST))}px`);
}

/** Makes the text of the controls `text` px smaller or larger. Nothing else changes: it stops where the smallest text would be under 9 px,
 * or where a word would no longer fit in its button. Returns what it could do. */
function setText(box, text) {
  const controls = box.querySelector('.controls .inner'), smallest = box.querySelector('.bar small');
  const set = (px) => box.style.setProperty('--more', `${px}px`);
  if (!controls || !smallest || !text) return;
  if (text < 0) return set(Math.max(text, Math.min(0, Math.ceil(9 - parseFloat(getComputedStyle(smallest).fontSize) * smallest.currentCSSZoom))));
  const parts = [...controls.querySelectorAll('.panel, .bar button, .speeds, .speeds button, .line, .between, .choices, .choices button, .name, .value, .pairs, .move-side, .presets button span')];
  const full = () => parts.filter((e) => e.scrollWidth > e.clientWidth + 1 || (!e.classList.contains('between') && e.scrollHeight > e.clientHeight + 1) || e.offsetHeight > e.parentElement.clientHeight + 1).length;
  const height = heightOf(controls), before = full();
  for (let px = text; px >= 0; px--) { set(px); if (heightOf(controls) <= height + 0.5 && full() <= before) return; }
}

/** Pictures above, controls below. The pictures get at least one full row, or 60% of the height. What they can't use makes the controls larger.
 * `share` is the part of the height that was given to the controls by hand, or null. `text` is how much smaller or larger the text was made by hand.
 * `bar` is the height of the name under a picture. */
const layoutDesk = (layout, share, text, bar = NAME) => (box) => {
  const strip = box.querySelector('.strip'), controls = box.querySelector('.controls');
  const n = strip.children.length, w = box.clientWidth, h = box.clientHeight - (box.querySelector('.divide')?.offsetHeight || 0);
  const rows = Math.min(n, Number(layout) || 1);
  const across = Math.ceil(n / rows);
  const full = !Number(layout) ? h : rows * (((w - (across - 1) * GAP) / across) * 9 / 16 + bar) + (rows - 1) * GAP;
  const kept = Math.min(full, h * 0.6);
  const fits = (room) => () => !controls || (heightOf(controls) <= room && notWider(controls));
  box.style.setProperty('--presets', '0px'); box.style.setProperty('--pad', `${PAD_LEAST}px`); box.style.setProperty('--more', '0px');
  // Not smaller by hand than is easy to read, unless the window is too narrow for that.
  let s = (share && scale(box, '--s', 0.78, 2, fits(h * share))) || scale(box, '--s', 0.4, share ? 0.78 : 1, fits(share ? h * 0.7 : h - kept));
  if (share) morePresets(box, h * share - heightOf(controls), s, 180);
  const room = h - heightOf(controls);
  const big = layout === 'large' && n > 1 && largeFit(n, w, room);
  const even = Number(layout) ? { cols: across, width: widthIn(across, rows, w, room, bar) } : bestFit(n, w, room, bar);
  strip.classList.toggle('one-large', !!big);
  strip.style.setProperty('--rows', big ? big.rows : 1);
  strip.style.gridTemplateColumns = big ? `${big.large}px repeat(${big.cols}, ${big.small}px)` : `repeat(${even.cols}, ${Math.max(even.width, 20)}px)`;
  if (s) s = scale(box, '--s', s, Math.max(s, MOST), fits(h - heightOf(strip)));
  morePresets(box, h - heightOf(strip) - heightOf(controls), s || 0.4, 320);
  widenPad(box);
  setText(box, text);
};

/** A window on top: smaller when it would not fit. */
const layoutDialog = (box) => scale(box, '--s', 0.45, 1, () => heightOf(box.firstElementChild) <= box.clientHeight - 16);

class App extends CameraScreen {
  link = ptz;
  state = { ready: false, halls: [], cams: [], status: {}, view: 'grid', hall: null, cam: null, tab: 'controls', size: 'big', speeds: usualSpeeds(), speed: { move: 1, zoom: 1 }, open: null, editing: false, dialog: null, toast: '', picks: {}, preset: {}, nonce: {}, canonFailed: false, from: null, chosen: {}, scan: { running: false, at: null, found: [] }, drag: null, over: null, unlocking: false, update: { status: 'idle' }, side: SIDE, hidden: false, share: null, text: 0, moveLeft: false, layouts: {}, menu: false, phone: null };
  active = null;

  async componentDidMount() {
    ptz.on('config', (c) => this.setConfig(c));
    ptz.on('status', (s) => this.setState((st) => {
      const back = st.status[s.id]?.online === false && s.online;
      return { status: { ...st.status, [s.id]: s }, nonce: back ? { ...st.nonce, [s.id]: (st.nonce[s.id] || 0) + 1 } : st.nonce };
    }));
    ptz.on('unlocking', (unlocking) => this.setState({ unlocking }));
    ptz.on('scan', (scan) => this.setScan(scan));
    ptz.on('update', (update) => this.setUpdate(update));
    ptz.on('update-open', this.openUpdates);
    ptz.on('phone', (phone) => this.setState({ phone }));
    ptz.on('phone-open', () => { if (!this.state.dialog) this.openPhone(); });
    ptz.on('backup-open', (what) => { if (!this.state.dialog) this[what === 'save' ? 'startBackup' : 'startRestore'](); });
    ptz.on('need-login', (id) => { if (!this.state.dialog && id === this.controlled()?.id) this.editCamera(id, 'This camera asks for a login.'); });
    ptz.on('canon-failed', () => this.setState({ canonFailed: true }));
    window.addEventListener('resize', this.placeCanon);
    window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyB' && !e.repeat && !this.state.dialog) this.toggleSide(); if (e.key !== 'Escape') return; if (this.state.dialog || this.state.menu) this.setState({ dialog: null, menu: false }); else this.closeOptions(); });
    window.addEventListener('pointerdown', (e) => { if (this.state.menu && !e.target.closest?.('.menu-box')) this.setState({ menu: false }); }, true);
    const r = await ptz.call('start');
    if (!r.ok) return;
    this.setState({ ready: true, unlocking: r.value.unlocking, update: r.value.update, phone: r.value.phone, ...fromView(savedView()), status: Object.fromEntries(r.value.status.map((s) => [s.id, s])) });
    this.setConfig(r.value.config);
    this.setScan(r.value.scan);
    if (r.value.problem) this.say(r.value.problem, 12000);
  }
  componentDidUpdate(_props, before) {
    this.placeCanon();
    // The camera being controlled is read more often.
    const active = this.controlled()?.id || null;
    if (active !== this.active) { this.active = active; ptz.call('camera:active', active); }
    if (VIEW_PARTS.some((k) => this.state[k] !== before[k])) localStorage.setItem(VIEW_KEY, JSON.stringify(viewOf(this.state)));
    if (this.state.speeds !== before.speeds) ptz.call('speeds', this.state.speeds); // phones use the same
    // Only when a dialog opens. Doing this on every redraw would pull the cursor out of the box being typed in.
    if (this.state.dialog && !before.dialog) document.querySelector(this.state.dialog.kind === 'update' ? '.dialog .outline' : '.dialog input')?.focus();
  }

  setConfig({ halls, cams }) {
    this.setState((s) => {
      const hall = s.hall === 'all' || halls.some((h) => h.id === s.hall) ? s.hall : halls[0].id;
      const lost = s.view === 'cam' && !cams.some((c) => c.id === s.cam);
      return { halls, cams, hall, ...(lost ? { view: 'grid', cam: null } : {}) };
    });
  }
  /** Cameras found on the network that are not in the list yet. */
  fresh(found = this.state.scan.found) { const known = new Set(this.state.cams.map((c) => c.address)); return found.filter((f) => !known.has(f.address)); }
  setScan(scan) {
    this.setState({ scan });
    if (scan.running || !scan.at) return;
    // Only cameras that appear while the app is open are announced. The first scan just fills the list.
    const news = this.lastFound ? this.fresh(scan.found).filter((f) => !this.lastFound.has(f.address)).length : 0;
    this.lastFound = new Set(scan.found.map((f) => f.address));
    if (news && !this.state.dialog) this.say(`${news} new camera${news > 1 ? 's' : ''} found. Drag ${news > 1 ? 'them' : 'it'} onto a hall.`, 6000);
  }
  /** A new version that waits for the user: downloaded, or only on the download page when this copy can't replace itself. */
  waiting() { const u = this.state.update; return u.status === 'ready' || (u.manual && u.next) ? u.next : null; }
  updateText() {
    const u = this.state.update;
    if (this.waiting()) return u.manual ? `Version ${u.next} is out. This copy of the app can’t replace itself: download the new version and install it over this one. Your cameras and settings stay.` : `Version ${u.next} is ready. It is installed when you close the app.`;
    return { checking: 'Checking for a new version…', latest: 'This is the newest version.', downloading: `Version ${u.next} is being downloaded. You can keep working.`, error: 'Getting the new version did not work. Is this computer connected to the internet?' }[u.status] || '';
  }
  setUpdate(u) {
    this.setState({ update: u }, () => {
      // Found by itself: only the button in the side panel appears, nothing gets in the way.
      if (u.asked && this.state.dialog?.kind !== 'update' && this.updateText()) this.say(this.updateText(), 6000);
    });
  }
  openUpdates = () => { if (!this.state.dialog) this.setState({ dialog: { kind: 'update', error: '' } }); };
  takeUpdate = (e) => {
    e.preventDefault();
    if (!this.waiting()) return this.call('update:check');
    this.setState({ dialog: null });
    this.call(this.state.update.manual ? 'update:page' : 'update:restart');
  };
  // ---- Moving around ----
  openHall(hall) { this.leaveCamera(); this.setState((s) => ({ view: 'grid', open: null, hall, size: s.size === 'desk' ? 'desk' : hall === 'all' ? 'small' : 'big' })); }
  openCam(cam) {
    if (this.state.editing) return this.editCamera(cam.id);
    if (this.desk()) {
      const hall = [this.state.hall, cam.hall].find((h) => this.shown(h).includes(cam));
      if (hall) return this.control(cam, hall);
    }
    this.openLarge(cam);
  }
  openLarge(cam, tab = 'controls') {
    this.leaveCamera();
    this.setState((s) => ({ view: 'cam', open: null, cam: cam.id, hall: cam.hall, from: this.desk() ? s.hall : cam.hall, tab, canonFailed: false }));
  }
  leaveCamera() { ptz.call('stop-all'); ptz.call('canon:hide'); }

  // ---- "With controls": several pictures, and the controls of the one that was clicked ----
  desk() { return this.state.view === 'grid' && this.state.size === 'desk'; }
  shown(hall) {
    const { halls, cams, chosen } = this.state;
    return halls.flatMap((h) => cams.filter((c) => c.hall === h.id)).filter((c) => chosen[hall]?.[c.id] ?? (hall === 'all' || c.hall === hall));
  }
  /** The camera whose controls are on screen, if any. */
  controlled() {
    const { view, cams, cam, hall } = this.state;
    if (view === 'cam') return cams.find((c) => c.id === cam);
    if (!this.desk()) return undefined;
    const list = this.shown(hall);
    return list.find((c) => c.id === cam) || list[0];
  }
  control(cam, hall = this.state.hall) {
    if (cam.id === this.controlled()?.id && hall === this.state.hall) return;
    ptz.call('stop-all');
    this.setState({ cam: cam.id, hall });
  }
  chooseCameras = () => this.setState({ dialog: { kind: 'choose', picked: Object.fromEntries(this.shown(this.state.hall).map((c) => [c.id, true])), error: '' } });
  saveChosen = (e) => {
    e.preventDefault();
    const { cams, hall, dialog: { picked } } = this.state;
    if (!cams.some((c) => picked[c.id])) return this.patchDialog({ error: 'Choose at least one camera.' });
    // Only differences from the hall's own list are kept, so a camera added to the hall later shows up by itself.
    const diff = Object.fromEntries(cams.filter((c) => !!picked[c.id] !== (hall === 'all' || c.hall === hall)).map((c) => [c.id, !!picked[c.id]]));
    this.setState((s) => ({ dialog: null, chosen: { ...s.chosen, [hall]: diff } }));
  };
  placeCanon = () => {
    const { view, tab, dialog, cam, canonFailed } = this.state;
    const wanted = view === 'cam' && tab === 'canon' && !dialog && !canonFailed && this.canonBox;
    if (!wanted) { if (this.canonShown) { this.canonShown = null; ptz.call('canon:hide'); } return; }
    const r = this.canonBox.getBoundingClientRect();
    const key = [cam, r.x, r.y, r.width, r.height].join();
    if (key === this.canonShown) return;
    this.canonShown = key;
    ptz.call('canon:show', cam, { x: r.x, y: r.y, width: r.width, height: r.height });
  };

  // ---- Camera and hall forms ----
  addCamera = () => this.startAdding();
  startAdding(f) {
    const hall = this.state.hall === 'all' ? this.state.halls[0].id : this.state.hall;
    this.setState({ dialog: { kind: 'camera', isNew: true, form: { name: f ? this.nameFor(f, hall) : '', address: f?.address || '', model: f?.model || '', hall, username: '', password: '' }, found: null, error: '', confirmed: false, newHall: null } });
    this.find();
  }
  editCamera = (id, error = '') => {
    const c = this.state.cams.find((x) => x.id === id);
    if (c) this.setState({ dialog: { kind: 'camera', isNew: false, form: { ...c, password: '' }, error, confirmed: true, newHall: null } });
  };
  editHall = (h) => this.setState({ dialog: { kind: 'hall', form: { ...h }, error: '' } });
  async find() {
    // Keeps looking for about 30 seconds: the first try finds nothing while Windows Firewall is still asking.
    const mine = this.search = (this.search || 0) + 1;
    this.patchDialog({ found: this.fresh().length ? this.state.scan.found : null, looking: true });
    for (let n = 1; n <= 10; n++) {
      const r = await ptz.call('camera:find');
      if (mine !== this.search || !this.state.dialog?.isNew) return;
      const found = r.ok ? r.value : [];
      const looking = n < 10 && found.every((f) => this.state.cams.some((c) => c.address === f.address));
      this.patchDialog({ found, looking });
      if (!looking) return;
    }
  }
  nextName(hall) {
    const used = new Set(this.state.cams.filter((c) => c.hall === hall).map((c) => c.name));
    let n = 1;
    while (used.has(`Camera ${n}`)) n++;
    return `Camera ${n}`;
  }
  /** The name set in the camera itself, or the next free number. */
  nameFor(f, hall) { return f.name && !this.state.cams.some((c) => c.hall === hall && c.name === f.name) ? f.name : this.nextName(hall); }

  // ---- Backup: everything in one file, locked with a password, for another computer ----
  startBackup = () => this.setState({ dialog: { kind: 'backup', form: { password: '', again: '' }, error: '' } });
  saveBackup = async (e) => {
    e.preventDefault();
    const { password, again } = this.state.dialog.form;
    if (password.length < PASSWORD_LEAST) return this.patchDialog({ error: `Use at least ${PASSWORD_LEAST} characters.` });
    if (password !== again) return this.patchDialog({ error: 'The two passwords are not the same.' });
    this.patchDialog({ error: '', busy: true });
    const r = await ptz.call('backup:save', password, viewOf(this.state));
    this.patchDialog({ busy: false, error: r.ok ? '' : r.error });
    if (!r.ok || !r.value) return; // refused, or no file was chosen
    this.setState({ dialog: null, editing: false });
    const { cams, without } = r.value;
    this.say(`Backup saved, with ${camerasText(cams)}.${without.length ? ` Without the login of ${without.join(', ')}: it could not be read here.` : ''}`, without.length ? 12000 : 5000);
  };
  startRestore = async () => {
    const r = await this.call('backup:choose');
    if (r.ok && r.value) this.setState({ dialog: { kind: 'restore', file: r.value, form: { password: '' }, error: '' } });
  };
  restoreBackup = async (e) => {
    e.preventDefault();
    this.patchDialog({ error: '', busy: true });
    const r = await ptz.call('backup:restore', this.state.dialog.form.password);
    if (!r.ok) return this.patchDialog({ busy: false, error: r.error });
    this.setState({ dialog: null, editing: false, cam: null, ...(r.value.view ? { size: 'big', ...fromView(r.value.view), hidden: false } : {}) });
    this.openHall(this.state.halls[0].id);
    this.say(`${camerasText(r.value.cams)} restored.`, 5000);
  };

  // ---- New cameras: found on the network, and dragged onto a hall ----
  scanNow = async () => { const r = await this.call('camera:find'); if (r.ok && !this.fresh(r.value).length) this.say('No new cameras found.'); };
  // The screen changes just after the drag has started. Changing it at once would cancel the drag.
  dragStart = (e, f) => { this.dragged = f; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', f.address); setTimeout(() => this.setState({ drag: this.dragged ? f.address : null })); };
  dragEnd = () => { this.dragged = null; this.setState({ drag: null, over: null }); };
  /** What makes an element accept a dragged camera. `hall` is a hall's id, or 'new'. */
  dropOn(hall) {
    const accept = (e) => { if (!this.dragged) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (this.state.over !== hall) this.setState({ over: hall }); };
    return {
      onDragEnter: accept, onDragOver: accept,
      onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) this.setState((s) => (s.over === hall ? { over: null } : null)); },
      onDrop: (e) => { const f = this.dragged; if (!f) return; e.preventDefault(); this.dragEnd(); this.addFound(f, hall); }
    };
  }
  async addFound(f, target) {
    const { halls, cams } = this.state;
    let hall = target;
    let hallName = halls.find((h) => h.id === target)?.name;
    if (target === 'new') {
      let n = halls.length + 1;
      while (halls.some((h) => h.name.toLowerCase() === `hall ${n}`)) n++;
      hallName = `Hall ${n}`;
      const h = await this.call('hall:save', { name: hallName });
      if (!h.ok) return;
      hall = h.value;
    }
    const name = this.nameFor(f, hall);
    const r = await this.call('camera:save', { name, address: f.address, model: f.model, hall });
    if (!r.ok) return;
    // The screen stays where it is, so adding a camera never takes the controls away. Only an empty screen moves on.
    if (!cams.length) this.openHall(hall);
    if (target === 'new') this.editHall({ id: hall, name: hallName });
    this.say(`${name} added to ${hallName}`);
  }
  saveCamera = async (e) => {
    e.preventDefault();
    const d = this.state.dialog;
    const form = { ...d.form };
    if (d.newHall !== null) {
      const h = await ptz.call('hall:save', { name: d.newHall });
      if (!h.ok) return this.patchDialog({ error: h.error });
      form.hall = h.value;
      this.patchDialog({ newHall: null, form });
    }
    if (!d.confirmed) {
      this.patchDialog({ error: 'Checking the camera…' });
      const t = await ptz.call('camera:test', form.address);
      if (t.ok) form.model = t.value.model;
      else if (t.code === 'offline') return this.patchDialog({ confirmed: true, form, error: `This camera did not answer. ${t.help || 'Check the address, or add it anyway.'}` });
    }
    const r = await ptz.call('camera:save', form);
    if (!r.ok) return this.patchDialog({ error: r.error });
    this.setState({ dialog: null });
    if (d.isNew) this.openHall(form.hall);
    this.say(d.isNew ? `${form.name} added` : `${form.name} saved`);
  };
  removeCamera = async () => {
    const d = this.state.dialog;
    if (!d.sure) return this.patchDialog({ sure: true });
    await this.call('camera:remove', d.form.id);
    this.setState({ dialog: null });
    this.say(`${d.form.name} removed`);
  };
  saveHall = async (e) => {
    e.preventDefault();
    const r = await ptz.call('hall:save', this.state.dialog.form);
    if (r.ok) this.setState({ dialog: null }); else this.patchDialog({ error: r.error });
  };
  removeHall = async () => {
    const r = await ptz.call('hall:remove', this.state.dialog.form.id);
    if (r.ok) this.setState({ dialog: null }); else this.patchDialog({ error: r.error });
  };

  // ---- Screens ----
  render() {
    const s = this.state;
    if (!s.ready) return null;
    const cam = s.view === 'cam' && s.cams.find((c) => c.id === s.cam);
    return html`<div class="shell">
      ${!s.hidden && this.sidebar(cam)}
      ${this.sideBar()}
      <main>${s.unlocking && html`<div class="notice" role="status"><strong>macOS is asking for this Mac’s password, for the last time.</strong> Enter it in the window from macOS and choose <strong>Always Allow</strong>. PTZ Dashboard then keeps your camera logins itself. Everything else works meanwhile.</div>`}${cam ? this.cameraScreen(cam) : s.cams.length ? this.gridScreen() : this.emptyScreen()}</main>
      ${s.dialog && this.dialog()}
      <div role="status">${s.toast && html`<div class="toast">${s.toast}</div>`}</div>
    </div>`;
  }

  sidebar(open) {
    const s = this.state;
    const grid = !open;
    const desk = this.desk() && this.controlled();
    const fresh = this.fresh();
    const { at, running } = s.scan;
    const target = (id) => (s.drag ? `target ${s.over === id ? 'over' : ''}` : '');
    const here = open?.hall || s.hall;
    const side = s.editing ? Math.max(SIDE, s.side) : s.side; // the buttons for changing the list need the full width
    const narrow = side < SLIM;
    const brief = side < 180; // short names on the buttons
    const next = this.waiting();

    return html`<${Fit} as="nav" label="Halls and cameras" cls=${narrow ? 'narrow' : ''} width=${side} layout=${layoutNav} content=${[s.halls.length, s.cams.length, fresh.length, here, s.editing, !!s.drag, narrow, next].join()}>
      ${!narrow && html`<button type="button" class="app-name" title="Version and updates" onClick=${this.openUpdates}>PTZ Dashboard${!brief && html` <span class="num">${s.update.version}</span>`}</button>`}
      <div class="halls">
      <button type="button" class="row hall ${grid && s.hall === 'all' ? 'on' : ''}" aria-pressed=${grid && s.hall === 'all'} onClick=${() => this.openHall('all')}><span class="clip">All cameras</span></button>
      ${s.halls.map((h) => {
        const cams = s.cams.filter((c) => c.hall === h.id);
        const on = grid && s.hall === h.id;
        return html`<div key=${h.id} class="${h.id === here ? 'here' : ''} ${target(h.id)}" ...${this.dropOn(h.id)}>
          <button type="button" class="row hall ${on ? 'on' : ''}" title=${narrow ? h.name : null} aria-pressed=${on} onClick=${() => (s.editing ? this.editHall(h) : this.openHall(h.id))}><span class="clip">${h.name}</span><span class="num">${s.editing ? 'Edit' : cams.length}</span></button>
          ${cams.map((c) => {
            const st = s.status[c.id];
            const sel = open && open.id === c.id;
            const below = desk && desk.id === c.id;
            const state = !st || st.online === null ? 'wait' : st.online ? '' : 'off';
            return html`<div class="cam-line" key=${c.id}>
              <button type="button" class="row cam ${sel ? 'on' : below ? 'below' : ''}" title=${narrow ? `${c.name}${state === 'off' ? (st.needLogin ? ': login needed' : ': offline') : ''}` : null} aria-pressed=${!!(sel || below)} onClick=${() => this.openCam(c)}><span class="dot ${state}"></span><span class="clip">${c.name}</span>${state === 'off' && !s.editing && html`<span class="state">${st.needLogin ? 'Login' : 'Offline'}</span>`}</button>
              ${s.editing && html`<button type="button" class="step" aria-label=${`Move ${c.name} up`} onClick=${() => this.call('camera:order', c.id, -1)}>↑</button><button type="button" class="step" aria-label=${`Move ${c.name} down`} onClick=${() => this.call('camera:order', c.id, 1)}>↓</button>`}
            </div>`;
          })}
        </div>`;
      })}
      ${s.drag && html`<div class="new-hall ${target('new')}" ...${this.dropOn('new')}>New hall</div>`}
      </div>
      ${fresh.length > 0 && narrow && html`<button type="button" class="outline news" title="Show the new cameras" onClick=${() => this.setSide(SIDE)}>${fresh.length} new</button>`}
      ${fresh.length > 0 && !narrow && html`<section class="fresh" aria-label="New cameras">
        <div class="fresh-head"><h2>New cameras</h2><span class="soft">Drag to a hall</span></div>
        ${fresh.map((f) => html`<button type="button" key=${f.address} class="fresh-cam ${s.drag === f.address ? 'dragged' : ''}" draggable="true" title="Drag onto a hall, or click to add"
          onDragStart=${(e) => this.dragStart(e, f)} onDragEnd=${this.dragEnd} onClick=${() => this.startAdding(f)}><${Icon} path=${GRIP} /><span class="clip"><b class="clip">${f.name || f.model}</b><span class="soft num clip">${f.name ? `${f.model}, ` : ''}${f.address}</span></span></button>`)}
      </section>`}
      ${s.editing ? html`<div class="scan"><div class="scan-line"><button type="button" class="outline" onClick=${this.startBackup}>Back up</button><button type="button" class="outline" onClick=${this.startRestore}>Restore</button></div>
        <span class="soft">Halls, cameras and logins</span></div>` : html`<div class="scan"><div class="scan-line"><button type="button" class="outline" disabled=${running} aria-label=${running ? 'Scanning…' : 'Scan for new cameras'} title=${brief || next ? 'Scan for new cameras' : null} onClick=${this.scanNow}>${running ? (brief || next ? 'Scan…' : 'Scanning…') : brief || next ? 'Scan' : 'Scan for new cameras'}</button>${next && html`<button type="button" class="outline news" aria-label=${`Update to version ${next}`} title=${`Update to version ${next}`} onClick=${this.openUpdates}>Update</button>`}</div>
        <span class="soft num">${at ? `Last scan ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, every 10 min` : 'Scans every 10 min'}</span></div>`}
      <div class="nav-foot"><button type="button" class="outline" aria-label="Phone control" title=${s.phone?.on ? 'Phone control is on' : 'Control the cameras from a phone'} onClick=${this.openPhone}>${brief ? 'Phone' : 'Phone control'}${s.phone?.on && html`<span class="dot"></span>`}</button></div>
      <div class="nav-foot"><button type="button" class="outline" aria-label="Add camera" title=${brief ? 'Add camera' : null} onClick=${this.addCamera}>${brief ? 'Add' : 'Add camera'}</button><button type="button" class="outline" aria-label=${s.editing ? 'Done' : 'Edit list'} title=${brief ? 'Edit list' : null} aria-pressed=${s.editing} onClick=${() => this.setState({ editing: !s.editing })}>${s.editing ? 'Done' : brief ? 'Edit' : 'Edit list'}</button></div>
    <//>`;
  }

  emptyScreen() {
    const n = this.fresh().length;
    if (n) return html`<div class="empty"><h1>${n} camera${n > 1 ? 's' : ''} found</h1><p class="soft">Drag ${n > 1 ? 'them' : 'it'} from the bottom left onto a hall.</p><button type="button" class="outline" onClick=${this.startRestore}>Restore a backup</button></div>`;
    return html`<div class="empty"><h1>Add your first camera</h1><p class="soft">The app looks for Canon cameras on your network. You can also type a camera’s IP address.</p><div class="line"><button type="button" class="outline" onClick=${this.startRestore}>Restore a backup</button><button type="button" class="main-action" onClick=${this.addCamera}>Add camera</button></div></div>`;
  }

  picture(cam, label) {
    const st = this.state.status[cam.id];
    if (st && st.online === false) {
      return html`<div class="message"><strong>${st.needLogin ? 'This camera needs a login' : 'Camera not answering'}</strong><span class="soft">${st.needLogin ? st.error : st.help || 'Check its power and network cable.'}</span>
        <div class="line"><button type="button" class="outline" onClick=${(e) => { e.stopPropagation(); if (st.needLogin) this.editCamera(cam.id); else this.call('camera:retry', cam.id); }}>${st.needLogin ? 'Enter login' : 'Try again'}</button>${!st.needLogin && html`<button type="button" class="outline" onClick=${(e) => { e.stopPropagation(); this.editCamera(cam.id); }}>Edit camera</button>`}</div></div>`;
    }
    if (!st || st.online === null) return html`<span class="message soft">Connecting…</span>`;
    return html`<${Live} address=${cam.address} video=${st.state?.video} nonce=${this.state.nonce[cam.id] || 0} alt=${label} />`;
  }
  reading(cam) {
    const st = this.state.status[cam.id];
    if (!st || st.online === null) return '';
    if (!st.online) return st.needLogin ? 'Login needed' : 'Offline';
    const c = this.camState(cam.id);
    const gain = valueText('gain', c.gain);
    return [c.iris && (valueText('iris', c.iris) === 'Auto' ? 'Auto iris' : valueText('iris', c.iris)), c.shutter && (valueText('shutter', c.shutter) === 'Auto' ? 'Auto shutter' : valueText('shutter', c.shutter)), gain && (gain === 'Auto' ? 'Auto gain' : gain)].filter(Boolean).join('  ·  ');
  }

  gridScreen() {
    const s = this.state;
    const all = s.hall === 'all';
    const hallName = (id) => s.halls.find((h) => h.id === id)?.name;
    const cams = all ? s.halls.flatMap((h) => s.cams.filter((c) => c.hall === h.id)) : s.cams.filter((c) => c.hall === s.hall);
    const desk = s.size === 'desk' && this.controlled();
    return html`<header class=${desk ? 'desk-head' : ''}><h1>${all ? 'All cameras' : hallName(s.hall)}</h1><${Modes} label="Picture size" value=${s.size} options=${[['big', 'Large pictures', 'Large'], ['small', 'Small pictures', 'Small'], ['desk', 'With controls', 'Controls']]} pick=${(size) => { ptz.call('stop-all'); this.setState({ size }); }} />${s.size === 'desk' && s.cams.length > 1 && html`<button type="button" class="outline" aria-label="Choose cameras" onClick=${this.chooseCameras}><span class="long">Choose cameras</span><span class="brief">Cameras</span></button>`}${s.size === 'desk' && this.shown(s.hall).length > 1 && this.layoutMenu()}${desk && html`<button type="button" class="outline push" aria-label="Large picture" title=${`Show only ${desk.name}`} onClick=${() => this.openLarge(desk)}><span class="long">Large picture</span><span class="brief">Large</span></button><button type="button" class="outline" aria-label="All settings" title=${`Canon’s own page for ${desk.name}`} disabled=${!s.status[desk.id]?.online} onClick=${() => this.openLarge(desk, 'canon')}><span class="long">All settings</span><span class="brief">Settings</span></button>`}</header>
      ${s.size === 'desk' && this.shown(s.hall).length ? this.deskScreen() : html`${cams.length === 0 && html`<div class="empty"><p class="soft">No cameras in this hall yet.</p><button type="button" class="main-action" onClick=${this.addCamera}>Add camera</button></div>`}
      ${cams.length > 0 && html`<${Pictures} n=${cams.length} big=${s.size !== 'small'}>${cams.map((c) => {
        const st = s.status[c.id];
        const presets = (st?.state?.presets || []).slice(0, s.size === 'small' ? 3 : 4);
        const inside = html`${this.picture(c, '')}${st?.online && html`<span class="badge num">${this.reading(c)}</span>`}`;
        return html`<section class="tile" key=${c.id} aria-label=${c.name}>
          ${st?.online ? html`<button type="button" class="picture" aria-label=${`Open ${c.name}`} onClick=${() => this.openCam(c)}>${inside}</button>` : html`<div class="picture">${inside}</div>`}
          <div class="tile-foot"><span class="tile-name clip">${all ? `${hallName(c.hall)}, ${c.name}` : c.name}</span>
          ${presets.length > 0 && html`<div class="quick">${presets.map((p) => html`<button type="button" key=${p.n} title=${hint(p)} disabled=${!st.online} class=${s.preset[c.id] === p.n ? 'on' : ''} aria-pressed=${s.preset[c.id] === p.n} onClick=${() => this.recall(c.id, p.n)} onContextMenu=${(e) => { e.preventDefault(); this.askPreset(c.id, p.n); }}><span>${p.name}</span></button>`)}</div>`}</div>
        </section>`;
      })}<//>`}`}`;
  }

  // ---- The options of one setting, or the speeds, in the place of the presets ----
  toggleOptions(open) { this.setState((s) => ({ open: s.open === open ? null : open })); }
  closeOptions = () => {
    const { open } = this.state;
    if (!open) return;
    this.setState({ open: null });
    document.querySelector(`[data-opens=${open}]`)?.focus();
  };
  speedOf(what) { return this.state.speeds[what][this.state.speed[what]]; }
  setSpeed(what, i, v) { this.setState(({ speeds }) => ({ speeds: { ...speeds, [what]: speeds[what].map((old, x) => (x === i ? v : old)) } })); }

  // ---- The size of the side panel, and of the controls ----
  /** Follows the mouse until its button is let go. Without the first line, a new camera that comes under the mouse would be dragged instead. */
  drag(e, move) {
    const bar = e.currentTarget;
    bar.onmousedown = (m) => m.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('dragging');
    bar.onpointermove = move;
    bar.onlostpointercapture = () => { bar.onpointermove = null; bar.classList.remove('dragging'); };
  }
  setShare = (share) => this.setState({ share: Math.min(0.7, Math.max(0.1, share)) });
  /** The bar between the pictures and the controls: up makes the controls larger, down makes the pictures larger. */
  divider() {
    const part = (el, y = el.nextElementSibling.getBoundingClientRect().top) => { const box = el.parentElement.getBoundingClientRect(); return (box.bottom - y) / (box.height - el.offsetHeight); };
    const start = (e) => { if (e.button !== 0) return; const el = e.currentTarget, from = e.clientY - el.nextElementSibling.getBoundingClientRect().top; this.drag(e, (m) => this.setShare(part(el, m.clientY - from))); };
    const keys = (e) => { const by = { ArrowUp: 0.03, ArrowDown: -0.03 }[e.key]; if (by) { e.preventDefault(); this.setShare(part(e.currentTarget) + by); } };
    return html`<div class="divide" role="separator" aria-orientation="horizontal" aria-label="Size of the controls" aria-valuenow=${Math.round((this.state.share || 0) * 100)} tabindex="0" title="Drag up for larger controls, down for larger pictures. Double-click for the automatic size" onPointerDown=${start} onDblClick=${() => this.setState({ share: null })} onKeyDown=${keys}></div>`;
  }
  setSide = (w) => this.setState({ side: sideWidth(w) });
  toggleSide = () => this.setState((s) => ({ hidden: !s.hidden, editing: false }));
  dragSide = (e) => {
    if (e.button !== 0 || this.state.hidden || e.target.closest('button')) return;
    const from = e.clientX - e.currentTarget.offsetLeft;
    this.drag(e, (m) => this.setSide(m.clientX - from));
  };
  sideKeys = (e) => { const by = { ArrowLeft: -10, ArrowRight: 10 }[e.key]; if (by && !this.state.hidden) { e.preventDefault(); this.setSide(e.currentTarget.offsetLeft + by); } };
  /** The bar beside the side panel: drag it to change the width. Its arrow hides the panel, and brings it back. */
  sideBar() {
    const { hidden, side } = this.state;
    const say = hidden ? 'Show the side panel' : 'Hide the side panel';
    return html`<div class="edge ${hidden ? 'alone' : ''}" onPointerDown=${this.dragSide} onDblClick=${(e) => { if (!hidden && !e.target.closest('button')) this.setSide(SIDE); }} onKeyDown=${this.sideKeys}>
      ${!hidden && html`<div class="grab" role="separator" aria-orientation="vertical" aria-label="Width of the side panel" aria-valuenow=${side} aria-valuemin=${SLIMMEST} aria-valuemax=${WIDEST} tabindex="0" title="Drag to change the width. Double-click for the usual width"></div>`}
      <button type="button" aria-label=${say} aria-expanded=${!hidden} title=${`${say} (${MAC ? '⌘B' : 'Ctrl+B'})`} onClick=${this.toggleSide}><${Icon} path=${FOLD} turn=${hidden ? 180 : 0} /></button>
    </div>`;
  }

  /** How the pictures are arranged in "With controls", for each hall. */
  layoutMenu() {
    const { menu, layouts, hall } = this.state;
    const n = this.shown(hall).length;
    const now = layouts[hall] || 'auto';
    const pick = (id) => this.setState({ layouts: { ...layouts, [hall]: id }, menu: false });
    return html`<div class="menu-box"><button type="button" class="outline" aria-haspopup="menu" aria-expanded=${menu} onClick=${() => this.setState({ menu: !menu })}>Layout</button>
      ${menu && html`<div class="menu" role="menu" aria-label="Layout">${LAYOUTS.filter(([id]) => id !== '3' || n > 4 || now === '3').map(([id, name, note, boxes]) => html`<button type="button" key=${id} role="menuitemradio" aria-label=${name} aria-checked=${now === id} class=${now === id ? 'on' : ''} onClick=${() => pick(id)}>
        <svg width="36" height="24" viewBox="0 0 24 16" fill=${id === 'auto' ? 'none' : 'currentColor'} stroke=${id === 'auto' ? 'currentColor' : 'none'} stroke-width="1.5" aria-hidden="true">${boxes.map(([x, y, w, h]) => html`<rect x=${x} y=${y} width=${w} height=${h} rx="1" />`)}</svg><span><b>${name}</b>${note && html`<span class="note">${note}</span>`}</span></button>`)}</div>`}</div>`;
  }

  deskScreen() {
    const s = this.state;
    const cams = this.shown(s.hall);
    const cam = this.controlled();
    const c = this.camState(cam.id);
    const st = s.status[cam.id];
    const off = !st?.online;
    const n = cams.length;
    const layout = s.layouts[s.hall] || 'auto';
    const name = (x) => (x.hall === s.hall ? x.name : `${s.halls.find((h) => h.id === x.hall)?.name}, ${x.name}`);
    return html`<${Fit} cls="desk" layout=${layoutDesk(layout, s.share, s.text)} content=${`${n} ${cam.id} ${!!c} ${layout} ${s.share} ${s.text} ${s.open} ${c?.presets.length}`}>
      <div class="strip">${cams.map((x) => {
        const on = x.id === cam.id;
        const inside = this.picture(x, '');
        return html`<section class="shot ${on ? 'picked' : ''}" key=${x.id} aria-label=${name(x)}>
          ${s.status[x.id]?.online ? html`<button type="button" class="picture" tabindex="-1" aria-label=${`Control ${name(x)}`} onClick=${() => this.control(x)}>${inside}</button>` : html`<div class="picture">${inside}</div>`}
          <button type="button" class="shot-name" aria-pressed=${on} onClick=${() => this.control(x)}><span class="clip">${name(x)}</span></button>
        </section>`;
      })}</div>
      ${c ? this.controls(cam, name(cam), c, off) : html`<div class="controls"><p class="soft">${st?.online === false ? 'The controls appear when this camera answers.' : 'Connecting…'}</p></div>`}
    <//>`;
  }

  cameraScreen(cam) {
    const s = this.state;
    const st = s.status[cam.id];
    const c = this.camState(cam.id);
    const off = !st?.online;
    const back = s.halls.find((h) => h.id === s.from);
    return html`<header><button type="button" class="outline" onClick=${() => this.openHall(back?.id || 'all')}>← ${back?.name || 'All cameras'}</button><h1>${cam.name}</h1><span class="soft num about">${[cam.model, cam.address].filter(Boolean).join(', ')}</span>
        <${Modes} label="Camera screen" value=${s.tab} options=${[['controls', 'Controls'], ['canon', 'All settings', 'Settings']]} pick=${(tab) => { ptz.call('stop-all'); this.setState({ tab, canonFailed: false }); }} />${(!off || s.tab === 'canon') && html`<button type="button" class="outline" onClick=${() => this.editCamera(cam.id)}>Edit camera</button>`}</header>
      ${s.tab === 'canon' ? html`<div class="canon" ref=${(el) => { this.canonBox = el; }}><div class="message">${s.canonFailed ? html`<strong>Canon’s page did not open</strong><button type="button" class="outline" onClick=${() => this.setState({ canonFailed: false })}>Try again</button>` : html`<span class="soft">Opening Canon’s page…</span>`}</div></div>`
      : html`<${Fit} cls="desk" key=${cam.id} layout=${layoutDesk('1', s.share, s.text, 0)} content=${`${!!c} ${s.unlocking} ${s.share} ${s.text} ${s.open} ${c?.presets.length}`}>
        <div class="strip"><div class="lone"><div class="picture" key=${cam.id}>${this.picture(cam, `Live picture from ${cam.name}`)}
          ${!off && html`<button type="button" class="corner" onClick=${() => this.setState({ nonce: { ...s.nonce, [cam.id]: (s.nonce[cam.id] || 0) + 1 } })}>Restart picture</button>`}</div></div></div>
        ${c && this.controls(cam, cam.name, c, off)}
      <//>`}`;
  }

  /** Everything for one camera: a line of settings, and below it presets on the left and movement on the right, or the other way round. An opened setting takes the place of the presets. */
  controls(cam, name, c, off) {
    const { open, moveLeft } = this.state;
    const options = this.options(cam.id, name, c, off);
    const sides = [html`<div class="slot ${options ? 'covered' : ''}" key="slot">${this.presets(cam.id, c, off)}${options}</div>`, this.swapper(), this.movement(cam.id, c, off)];
    return html`${this.divider()}<div class="controls" role="region" aria-label=${`Controls for ${name}`}><div class="inner" key=${cam.id}>
      <div class="bar">${SETTINGS.filter(([k]) => c[k]).map(([k, title]) => { const text = this.settingText(k, c); return html`<button type="button" key=${k} data-opens=${k} disabled=${off} class=${open === k ? 'open' : ''} aria-label=${`${title}: ${text}`} aria-expanded=${open === k} onClick=${() => this.toggleOptions(k)}><small>${title}</small><b class="num">${text}</b></button>`; })}</div>
      <div class="lower ${moveLeft ? 'move-left' : ''}">${moveLeft ? sides.reverse() : sides}</div>
    </div></div>`;
  }

  /** From the size that is on screen now. In a small window that can be less than was asked for in a large one. */
  changeText(by) {
    const now = () => parseFloat(document.querySelector('.desk').style.getPropertyValue('--more')) || 0;
    const from = now(), before = this.state.text;
    this.setState({ text: textSize(from + by) }, () => {
      if (now() !== from) return;
      this.setState({ text: before });
      this.say(by < 0 ? 'This is the smallest text here.' : 'This is the largest text that fits here.');
    });
  }
  /** Between presets and movement: the size of the text, and a button that swaps their sides. That puts the button in its place again, so it needs the focus back. */
  swapper() {
    const swap = (e) => { const button = e.currentTarget; this.setState((s) => ({ moveLeft: !s.moveLeft }), () => button.focus()); };
    const text = (name, by) => html`<button type="button" aria-label=${name} title=${name} onClick=${() => this.changeText(by)}><svg class="letter" viewBox="0 0 12 22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${`M2 10 L6 1 L10 10 M3.6 7 H8.4 M2.8 17 H9.2${by > 0 ? ' M6 13.8 V20.2' : ''}`} /></svg></button>`;
    return html`<div class="swap" key="swap"><div class="tools">${text('Larger text', 1)}<button type="button" aria-label="Swap presets and movement" title="Swap the sides of Presets and Movement" onClick=${swap}><${Icon} path=${SWAP} /></button>${text('Smaller text', -1)}</div></div>`;
  }

  movement(id, c, off) {
    const { speed, open } = this.state;
    const zoomTo = (percent) => { this.moved(id); this.choose(id, 'zoom', percent); this.send(id, 'zoomTo', { percent }); };
    const zoom = (dir) => ({ onStart: () => { this.moved(id); this.send(id, 'zoom', { dir, speed: this.speedOf('zoom') }); }, onStop: () => this.send(id, 'zoom', { dir: 0 }) });
    const speeds = (what, name) => html`<div class="line"><span class="soft name">${name}</span>
      <div class="speeds" role="group" aria-label=${name}>${SPEEDS[what].names.map((n, i) => html`<button type="button" key=${n} class=${speed[what] === i ? 'on' : ''} aria-pressed=${speed[what] === i} title=${`${this.state.speeds[what][i]}${SPEEDS[what].unit}`} onClick=${() => this.setState({ speed: { ...speed, [what]: i } })}>${n}</button>`)}</div>
      <button type="button" class="gear" data-opens=${what} aria-label=${`Change the ${SPEEDS[what].title.toLowerCase()}`} title=${`Change the ${SPEEDS[what].title.toLowerCase()}`} aria-expanded=${open === what} onClick=${() => this.toggleOptions(what)}><${Icon} path=${GEAR} /></button></div>`;
    return html`<section class="panel" key="movement" aria-label="Movement">
      <div class="move">
        <div class="pad">${PAD.map((d) => (d
          ? html`<${Hold} key=${d[0]} label=${d[0]} disabled=${off} onStart=${() => { this.moved(id); this.send(id, 'move', { x: d[1], y: d[2], speed: this.speedOf('move') }); }} onStop=${() => this.send(id, 'stopMove')}><${Icon} path=${ARROW} turn=${d[3]} /><//>`
          : html`<button type="button" key="home" aria-label="Home position" title="Home position" disabled=${off} onClick=${() => { this.moved(id); this.send(id, 'home'); }}><${Icon} path=${HOUSE} /></button>`))}</div>
        <div class="move-side">
          <div class="between"><h2>Movement</h2><span class="soft num">${c.pan === null ? '' : `Pan ${(c.pan / 100).toFixed(1)}°  Tilt ${(c.tilt / 100).toFixed(1)}°`}</span></div>
          <div>${speeds('move', 'Move speed')}</div>
          <div class="rule"><div class="line"><span class="soft name">Zoom</span>
            <${Hold} label="Zoom out" cls="step" disabled=${off} ...${zoom(-1)}>−<//>
            <input type="range" aria-label="Zoom" min="0" max="100" value=${c.zoom.percent} disabled=${off} onInput=${(e) => zoomTo(Number(e.target.value))} />
            <${Hold} label="Zoom in" cls="step" disabled=${off} ...${zoom(1)}>+<//>
          </div></div>
          <div>${speeds('zoom', 'Zoom speed')}</div>
        </div>
      </div>
    </section>`;
  }

  presets(id, c, off) {
    const n = c.presets.length;
    return html`<section class="panel" aria-label="Presets">
      <div class="between"><h2>Presets${n > 0 && html` <span class="soft num">${n}</span>`}</h2><button type="button" class="link" aria-label="Save this position" disabled=${off || !c.freeSlot} title="Save to a new preset. To replace one, right-click it" onClick=${() => this.askPreset(id)}><span class="long">Save this position</span><span class="brief">Save new</span></button></div>
      ${n ? html`<${Presets} list=${c.presets} current=${this.state.preset[id]} off=${off} pick=${(x) => this.recall(id, x)} save=${(x) => this.askPreset(id, x)} />` : html`<p class="soft">No presets saved on this camera.</p>`}
    </section>`;
  }

  /** What is open in the place of the presets, or null. */
  options(id, name, c, off) {
    const { open } = this.state;
    const frame = (title, note, body, extra) => html`<section class="panel options" key=${open} aria-label=${title}>
      <div class="between"><h2>${title}</h2><span class="soft num clip">${note}</span>${extra}<button type="button" class="link shut" aria-label=${`Close ${title}`} title="Back to the presets" onClick=${this.closeOptions}>✕</button></div>${body}</section>`;
    if (SPEEDS[open]) {
      const { title, names, usual, unit, values } = SPEEDS[open];
      // Nothing above what this camera can do. Only movement is measured in the same unit as the camera's own limit.
      const most = open === 'move' ? Math.max(c.speeds.pan.max, c.speeds.tilt.max) / 100 : 100;
      const own = { values: values.filter((v) => v <= most) };
      return frame(title, 'all cameras', html`<div class="pairs">${names.map((n, i) => { const v = this.state.speeds[open][i]; return html`<div key=${n}><span class="name">${n}</span><${Slide} name=${`${n} speed`} value=${v} choices=${own} set=${(x) => this.setSpeed(open, i, x)} text=${`${v}${unit}`} /></div>`; })}</div>`,
        html`<button type="button" class="link" title=${`Back to ${usual.join(', ')}${unit}`} onClick=${() => this.setState(({ speeds }) => ({ speeds: { ...speeds, [open]: usual } }))}>Reset</button>`);
    }
    const title = SETTINGS.find(([k]) => k === open)?.[1];
    if (!title || !c[open]) return null;
    return frame(title, name, this.setting(open, title, id, c, off));
  }

  // ---- Dialogs ----
  // ---- Phone control ----
  openPhone = async () => {
    const r = await this.call('phone:get'); // the networks can have changed
    if (r.ok) this.setState({ phone: r.value, dialog: { kind: 'phone', error: '' } });
  };
  setPhone = async (change) => { this.patchDialog({ busy: true, sure: false }); const r = await this.call('phone:set', change); this.patchDialog({ busy: false }); if (r.ok) this.setState({ phone: r.value }); };
  newCode = () => (this.state.phone.phones && !this.state.dialog.sure ? this.patchDialog({ sure: true }) : this.setPhone({ renew: true }));
  copyLink = async () => { const r = await this.call('phone:copy'); if (r.ok) this.say('Link copied. Whoever has it can control the cameras.', 4000); };

  dialog() {
    const d = this.state.dialog;
    const close = () => this.setState({ dialog: null });
    const wide = d.kind === 'choose' ? this.state.cams.length > 6 : d.kind === 'camera' && this.fresh(d.found || []).length > 2;
    const frame = (title, submit, body, actions, does = 'Save', not = 'Cancel', busy = false) => html`<${Fit} cls="cover" layout=${layoutDialog} content=${d.kind === 'update' ? this.updateText() : d.kind === 'phone' ? this.state.phone : d}><form class="dialog ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label=${title} onSubmit=${submit}><h2>${title}</h2>${body}<div class="error" role="alert">${d.error}</div><div class="actions">${actions}${not && html`<button type="button" class="outline" onClick=${close}>${not}</button>`}<button type="submit" class="main-action" disabled=${busy}>${d.kind === 'camera' && d.isNew ? (d.confirmed ? 'Add anyway' : 'Add camera') : does}</button></div></form><//>`;

    if (d.kind === 'update') {
      const { version, manual, auto, status } = this.state.update;
      const next = this.waiting();
      return frame(`PTZ Dashboard ${version}`, this.takeUpdate, html`
        <p role="status">${this.updateText()}${next && !manual && html` With <strong>Restart now</strong>, the app closes and opens again in a few seconds. The cameras stay as they are, but you can’t control them from here meanwhile.`}</p>
        <label class="check"><input type="checkbox" checked=${auto} onChange=${(e) => this.call('update:auto', e.target.checked)} /><span>${manual ? 'Look for new versions automatically' : 'Install new versions automatically'}<span class="note">${manual ? 'When the app opens and every 4 hours.' : 'Downloads in the background, and installs when you close the app.'}</span></span></label>`,
      null, !next ? 'Check now' : manual ? 'Open download page' : 'Restart now', next ? 'Later' : 'Close', !next && ['checking', 'downloading'].includes(status));
    }

    if (d.kind === 'phone') {
      const { on, error, phones, networks, network, qr } = this.state.phone;
      return frame('Phone control', (e) => { e.preventDefault(); close(); }, html`
        <label class="phone-line">Allow phones and other computers<input type="checkbox" class="switch" role="switch" checked=${on} disabled=${!!d.busy} onChange=${(e) => this.setPhone({ on: e.target.checked })} /></label>
        ${error && html`<p class="error">${error}</p>`}
        ${!on && !error && html`<p class="soft">See and control the cameras from a phone, a tablet or another computer, in its web browser. No app is needed there. This computer and PTZ Dashboard must be on.</p>`}
        ${on && networks.length > 0 && html`<label class="phone-line">Network<select value=${network} onChange=${(e) => this.setPhone({ network: e.target.value })}>${networks.map((n) => html`<option key=${n.id} value=${n.id}>${n.name}, ${n.address}</option>`)}</select></label>`}
        ${on && !qr && html`<p>This computer is not on a network now.</p>`}
        ${on && qr && html`<div class="code"><svg viewBox=${`-4 -4 ${qr.size + 8} ${qr.size + 8}`} role="img" aria-label="Code to scan with a phone" shape-rendering="crispEdges"><path d=${qr.path} /></svg>
          <div><p>Scan this with the phone’s camera. The phone must be on the same network.${WINDOWS && ' If Windows asks about the network, choose Allow.'}</p><p class="soft">Whoever has this code can control the cameras. “New code” shuts out everyone who has the old one.</p>
          <p role="status"><span class="dot ${phones ? '' : 'wait'}"></span>${phones ? `${phones} connected now` : 'No phone connected'}</p></div></div>`}`,
      on && html`<span class="first"><button type="button" class="outline" disabled=${!!d.busy} onClick=${this.newCode}>${d.sure ? 'Shut out everyone?' : 'New code'}</button><button type="button" class="outline" disabled=${!qr} onClick=${this.copyLink}>Copy link</button></span>`, 'Done', null);
    }

    if (d.kind === 'backup') return frame('Back up', this.saveBackup, html`
      <p>Saves everything in one file: all halls and cameras with their user names and passwords, and how this app is set up. Open the file on another computer with <strong>Restore</strong>.</p>
      <div class="two"><label>Password for this file<input type="password" autocomplete="off" placeholder=${`At least ${PASSWORD_LEAST} characters`} value=${d.form.password} onInput=${this.setForm('password')} /></label><label>The same again<input type="password" autocomplete="off" value=${d.form.again} onInput=${this.setForm('again')} /></label></div>
      <p class="soft">Keep this password. Without it, nobody can open the backup.</p>`, null, d.busy ? 'Saving…' : 'Save backup', 'Cancel', d.busy);
    if (d.kind === 'restore') {
      const have = this.state.cams.length;
      return frame('Restore', this.restoreBackup, html`
        <p>${d.file.name}${!d.file.locked && html`<br />${camerasText(d.file.cams)}. This file has no camera logins.`}</p>
        ${d.file.locked && html`<label>Password of this backup<input type="password" autocomplete="off" value=${d.form.password} onInput=${this.setForm('password')} /></label>`}
        ${have > 0 && html`<p>This replaces the halls and cameras on this computer (${camerasText(have)}).</p>`}`, null, d.busy ? 'Restoring…' : have ? 'Replace and restore' : 'Restore', 'Cancel', d.busy);
    }
    if (d.kind === 'hall') return frame('Edit hall', this.saveHall, html`<label>Hall name<input type="text" maxlength="40" value=${d.form.name} onInput=${this.setForm('name')} /></label>`, html`<button type="button" class="outline away" onClick=${this.removeHall}>Remove hall</button>`);
    if (d.kind === 'preset') return frame('Save preset', this.savePreset, this.presetFields(d));

    if (d.kind === 'choose') return frame('Choose cameras', this.saveChosen, html`<div class="choose">${this.state.halls.map((h) => {
      const cams = this.state.cams.filter((c) => c.hall === h.id);
      return cams.length > 0 && html`<fieldset key=${h.id}><legend>${h.name}</legend>${cams.map((c) => html`<label key=${c.id} class="check"><input type="checkbox" checked=${!!d.picked[c.id]} onChange=${(e) => this.patchDialog({ error: '', picked: { ...d.picked, [c.id]: e.target.checked } })} /><span class="clip">${c.name}</span></label>`)}</fieldset>`;
    })}</div>`);

    const known = new Set(this.state.cams.map((c) => c.address));
    const fresh = d.found?.filter((f) => !known.has(f.address));
    const use = (f) => this.patchDialog({ error: '', confirmed: false, form: { ...d.form, address: f.address, model: f.model, name: d.form.name || this.nameFor(f, d.form.hall) } });
    return frame(d.isNew ? 'Add camera' : 'Edit camera', this.saveCamera, html`
      ${d.isNew && html`<div class="label founds"><span>Found on the network</span>
        ${d.found === null ? html`<span class="soft">Looking for cameras…</span>` : fresh.length ? fresh.map((f) => html`<button type="button" key=${f.address} class="outline found" onClick=${() => use(f)}><span class="num clip">${f.name ? `${f.name}, ` : ''}${f.model}, ${f.address}</span><b>Use this</b></button>`) : d.looking ? html`<span class="soft">No new cameras yet. Still looking…</span>` : html`<div class="line"><span class="soft clip">No new cameras found.</span><button type="button" class="outline" onClick=${() => this.find()}>Look again</button></div>`}</div>`}
      <div class="two"><label>Camera name<input type="text" maxlength="40" value=${d.form.name} onInput=${this.setForm('name')} /></label><label>IP address<input type="text" value=${d.form.address} onInput=${this.setForm('address', { confirmed: !d.isNew })} /></label></div>
      <div class="label">Hall<div class="picks">${this.state.halls.map((h) => html`<button type="button" key=${h.id} class=${d.newHall === null && d.form.hall === h.id ? 'on' : ''} aria-pressed=${d.newHall === null && d.form.hall === h.id} onClick=${() => this.patchDialog({ newHall: null, form: { ...d.form, hall: h.id } })}>${h.name}</button>`)}<button type="button" class=${d.newHall !== null ? 'on' : 'outline'} aria-pressed=${d.newHall !== null} onClick=${() => this.patchDialog({ newHall: `Hall ${this.state.halls.length + 1}` })}>New hall</button></div>
        ${d.newHall !== null && html`<input type="text" aria-label="New hall name" maxlength="40" value=${d.newHall} onInput=${(e) => this.patchDialog({ newHall: e.target.value, error: '' })} />`}</div>
      <div class="two"><label>Camera user name<input type="text" autocomplete="off" placeholder="Only if it asks" value=${d.form.username} onInput=${this.setForm('username')} /></label><label>Password<input type="password" autocomplete="off" placeholder=${d.form.hasPassword ? 'Saved' : ''} value=${d.form.password} onInput=${this.setForm('password')} /></label></div>`,
    !d.isNew && html`<button type="button" class="outline away" onClick=${this.removeCamera}>${d.sure ? 'Remove for good?' : 'Remove'}</button>`);
  }
}

render(html`<${App} />`, document.getElementById('app'));
