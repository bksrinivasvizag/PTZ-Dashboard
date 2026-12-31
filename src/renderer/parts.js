// What the app's window and the phone page have in common: the settings of a camera with their names, the buttons and
// sliders for them, and what happens when they are used. Each screen gives its own `link` to the app: { call, on }.
import { html, render, Component } from '../../node_modules/htm/preact/standalone.module.js';
export { html, render, Component };

export const ARROW = 'M10 16 V4 M5 9 L10 4 L15 9';
export const HOUSE = 'M4 10 L10 4 L16 10 M6 9 V16 H14 V9';
export const PAD = [['Move up left', -1, 1, -45], ['Move up', 0, 1, 0], ['Move up right', 1, 1, 45], ['Move left', -1, 0, -90], null, ['Move right', 1, 0, 90], ['Move down left', -1, -1, -135], ['Move down', 0, -1, 180], ['Move down right', 1, -1, 135]];
const SHUTTER_MODES = { auto: 'Auto', speed: 'Speed', slow: 'Slow', clearscan: 'Clear scan', angle: 'Angle' };
const WB_NAMES = { auto: 'Auto', manual: 'Manual', wb_a: 'Memory A', wb_b: 'Memory B', daylight: 'Daylight', tungsten: 'Tungsten', kelvin: 'Kelvin' };
// The line of settings under the pictures. A click on one opens all its options.
export const SETTINGS = [['focus', 'Focus'], ['iris', 'Iris'], ['shutter', 'Shutter'], ['gain', 'Gain'], ['wb', 'White balance'], ['tint', 'Tint'], ['black', 'Black level']];
const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
// The speeds of the arrows and of the zoom buttons. Everyone can change them with the gear; these are the values at the start.
export const SPEEDS = {
  move: { title: 'Move speeds', names: ['Slow', 'Medium', 'Fast', 'Very fast'], usual: [3, 6, 20, 50], unit: '°/s', values: [...steps(0.5, 10, 0.5), ...steps(11, 30, 1), ...steps(35, 100, 5)] },
  zoom: { title: 'Zoom speeds', names: ['Slow', 'Medium', 'Fast'], usual: [13, 38, 79], unit: '%', values: steps(1, 100, 1) }
};
export const usualSpeeds = (saved) => Object.fromEntries(Object.entries(SPEEDS).map(([k, { usual, values }]) => [k, usual.map((v, i) => (values.includes(saved?.[k]?.[i]) ? saved[k][i] : v))]));
export const signed = (v) => (v > 0 ? `+${v}` : String(v).replace('-', '−'));
// What a preset can hold: the camera's word for it, the name on screen, and what it covers.
export const PARTS = [['ptz', 'Position and zoom'], ['focus', 'Focus'], ['exp', 'Exposure', 'iris, shutter, gain'], ['wb', 'White balance'], ['cp', 'Color and sharpness'], ['is', 'Stabilizer']];
export const holding = (p) => PARTS.filter(([k]) => p.holds.includes(k)).map(([, name]) => name.toLowerCase()).join(', ');
export const hint = (p) => `${p.name}${p.holds.length ? `\nHolds: ${holding(p)}` : ''}\nRight-click to save here`;
const HOLD_FINGER_MS = 550;
const QUIET_MS = 3000; // the camera moves iris, gain and shutter smoothly, for up to 1.7 s; show the chosen value meanwhile

const show = {
  iris: (v) => `f/${(v / 100).toFixed(v < 1000 ? 1 : 0)}`,
  gain: (v) => `${v / 10} dB`,
  shutter: (v, mode) => (mode === 'clearscan' ? `${(v / 100).toFixed(2)} Hz` : mode === 'angle' ? `${v / 100}°` : `1/${v}`)
};
export const valueText = (what, s) => (!s ? '' : s.mode === 'auto' || s.value === null ? 'Auto' : show[what](s.value, s.mode));

/** A button that acts for as long as it is held, by mouse, touch or keyboard. */
export class Hold extends Component {
  start = () => {
    if (this.timer || this.props.disabled) return;
    this.props.onStart();
    this.timer = setInterval(this.props.onStart, 500);
  };
  stop = () => { if (!this.timer) return; clearInterval(this.timer); this.timer = null; this.props.onStop(); };
  componentDidMount() { window.addEventListener('blur', this.stop); document.addEventListener('visibilitychange', this.stop); }
  componentWillUnmount() { window.removeEventListener('blur', this.stop); document.removeEventListener('visibilitychange', this.stop); this.stop(); }
  render({ label, cls, disabled, children }) {
    const press = (e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); this.start(); } };
    const key = (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); this.start(); } };
    return html`<button type="button" class="hold ${cls || ''}" aria-label=${label} title=${label} disabled=${disabled}
      onPointerDown=${press} onPointerUp=${this.stop} onPointerCancel=${this.stop} onLostPointerCapture=${this.stop} onKeyDown=${key} onKeyUp=${this.stop} onBlur=${this.stop} onContextMenu=${(e) => e.preventDefault()}>${children}</button>`;
  }
}

/** Knows the size of its own box. */
export class Measured extends Component {
  state = { w: 0, h: 0 };
  keep = (el) => { this.box = el; };
  componentDidMount() { this.watch = new ResizeObserver(([e]) => this.setState({ w: e.contentRect.width, h: e.contentRect.height })); this.watch.observe(this.box); }
  componentWillUnmount() { this.watch.disconnect(); }
}

/** Every preset as a button. This list is the only thing that scrolls, when there are more than fit. A right-click, or a finger held on one, saves to it. */
export class Presets extends Component {
  keep = (el) => { this.box = el; };
  show = () => this.box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  componentDidMount() { this.show(); }
  componentDidUpdate(old) { if (old.current !== this.props.current) this.show(); }
  componentWillUnmount() { this.let(); }
  // Letting go after holding is also a click. That must not send the camera there.
  press = (e, n) => { this.held = false; if (e.pointerType === 'mouse') return; clearTimeout(this.timer); this.timer = setTimeout(() => { this.held = true; this.props.save(n); }, HOLD_FINGER_MS); };
  let = () => clearTimeout(this.timer);
  click(n) { if (this.held) this.held = false; else this.props.pick(n); }
  render({ list, current, off, save }) {
    return html`<div class="presets" ref=${this.keep} data-count=${list.length}>${list.map((p) => html`<button type="button" key=${p.n} title=${hint(p)} disabled=${off} class=${current === p.n ? 'on' : ''} aria-pressed=${current === p.n} onClick=${() => this.click(p.n)}
      onPointerDown=${(e) => this.press(e, p.n)} onPointerUp=${this.let} onPointerCancel=${this.let} onContextMenu=${(e) => { e.preventDefault(); if (this.held) return; this.let(); this.held = e.pointerType === 'touch'; save(p.n); }}><span>${p.name}</span></button>`)}</div>`;
  }
}

/** Runs `layout` on its box when it appears, when its size changes, and when `content` changes. */
export class Fit extends Component {
  keep = (el) => { this.box = el; };
  run = () => this.props.layout(this.box);
  componentDidMount() { this.watch = new ResizeObserver(this.run); this.watch.observe(this.box); this.run(); }
  componentDidUpdate(old) { if (old.content !== this.props.content) this.run(); }
  componentWillUnmount() { this.watch.disconnect(); }
  render({ as = 'div', cls, label, width, cams, children }) { return html`<${as} class=${cls} aria-label=${label} data-cams=${cams} style=${width ? { width: `${width}px` } : null} ref=${this.keep}>${children}<//>`; }
}

export const Icon = ({ path, turn = 0 }) => html`<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style=${{ transform: `rotate(${turn}deg)` }}><path d=${path} /></svg>`;
/** −, a slider and +. With `values`, the slider moves along that list; otherwise from `min` to `max`. */
export function Slide({ name, value, choices, off, set, text }) {
  const { values, min = 0, step = 1 } = choices || {};
  const most = values ? values.length - 1 : choices?.max ?? 1, least = values ? 0 : min;
  // A list can run from high to low (the angles do), and the value can be between two of its steps.
  const at = values ? values.reduce((best, v, i) => (Math.abs(v - value) < Math.abs(values[best] - value) ? i : best), 0) : value ?? 0;
  const locked = off || !choices;
  const go = (i) => { const to = Math.min(most, Math.max(least, i)); const v = values ? values[to] : to; if (v !== value) set(v); };
  return html`<div class="line"><button type="button" class="step" aria-label=${`${name} down`} disabled=${locked} onClick=${() => go(at - step)}>−</button>
    <input type="range" aria-label=${name} min=${least} max=${most} step=${step} value=${at} style=${{ '--at': `${(at - least) / (most - least || 1) * 100}%` }} disabled=${locked} onInput=${(e) => go(Number(e.target.value))} />
    <button type="button" class="step" aria-label=${`${name} up`} disabled=${locked} onClick=${() => go(at + step)}>+</button><span class="value num">${text}</span></div>`;
}
/** Buttons of which one is on. Each option is [value, name]. */
export const Choices = ({ label, options, value, pick, disabled, children }) => html`<div class="choices" role="group" aria-label=${label}>${options.map(([v, name]) => html`<button type="button" key=${v} class=${v === value ? 'on' : ''} aria-pressed=${v === value} disabled=${disabled} onClick=${() => pick(v)}>${name}</button>`)}${children}</div>`;
/** Each option is [value, name, shorter name for a small window]. */
export const Modes = ({ label, options, value, pick, disabled }) => html`<div class="modes" role="group" aria-label=${label}>${options.map(([v, name, brief]) => html`<button type="button" key=${v} aria-label=${name} aria-pressed=${v === value} disabled=${disabled} onClick=${() => pick(v)}>${brief ? html`<span class="long">${name}</span><span class="brief">${brief}</span>` : name}</button>`)}</div>`;

/** What both screens do with a camera. The screen itself has `link`, and in its state: status, picks, preset, dialog and toast. */
export class CameraScreen extends Component {
  say(toast, ms = 2600) { clearTimeout(this.toastTimer); this.setState({ toast }); this.toastTimer = setTimeout(() => this.setState({ toast: '' }), ms); }
  async call(name, ...args) {
    const r = await this.link.call(name, ...args);
    if (!r.ok) this.say(r.error, 4000);
    return r;
  }
  send = async (id, name, args) => {
    const r = await this.call('camera:send', id, name, args);
    // Refused: go back to what the camera really has.
    if (!r.ok) this.setState((s) => ({ picks: Object.fromEntries(Object.entries(s.picks).filter(([k]) => !k.startsWith(`${id}.`))) }));
    return r;
  };

  // ---- The value to show: what was just chosen, until the camera reports it ----
  choose(id, key, value) {
    const until = Date.now() + QUIET_MS;
    this.setState((s) => ({ picks: { ...s.picks, [`${id}.${key}`]: { value, until } } }));
    setTimeout(() => this.forceUpdate(), QUIET_MS + 50);
  }
  chosen(id, key, actual) { const p = this.state.picks[`${id}.${key}`]; return p && p.until > Date.now() ? p.value : actual; }

  camState(id) {
    const st = this.state.status[id]?.state;
    if (!st) return null;
    const over = (what) => st[what] && { ...st[what], mode: this.chosen(id, `${what}Mode`, st[what].mode), value: this.chosen(id, what, st[what].value) };
    const plain = (what) => st[what] && { ...st[what], value: this.chosen(id, what, st[what].value) };
    return { ...st, tint: plain('tint'), black: plain('black'), iris: over('iris'), shutter: over('shutter'), gain: over('gain'), zoom: { ...st.zoom, percent: this.chosen(id, 'zoom', st.zoom.percent) },
      focus: st.focus && { ...st.focus, mode: this.chosen(id, 'focusMode', st.focus.mode) },
      wb: st.wb && { ...st.wb, mode: this.chosen(id, 'wbMode', st.wb.mode), kelvin: this.chosen(id, 'kelvin', st.wb.kelvin) } };
  }

  recall(id, n) { this.setState((s) => ({ preset: { ...s.preset, [id]: n } })); this.send(id, 'preset', { n }); }
  moved(id) { if (this.state.preset[id]) this.setState((s) => ({ preset: { ...s.preset, [id]: null } })); }

  /** The value of one setting, as short as it can be. */
  settingText(k, c) {
    if (k === 'focus') return c.focus.mode === 'auto' ? 'Auto' : 'Manual';
    if (k === 'wb') return c.wb.mode === 'kelvin' && c.wb.kelvin ? `${c.wb.kelvin} K` : WB_NAMES[c.wb.mode] || c.wb.mode;
    if (k === 'tint' && c.wb?.mode === 'manual') return '–';
    return k === 'tint' || k === 'black' ? signed(c[k].value) : valueText(k, c[k]);
  }

  setting(what, title, id, c, off) {
    const d = c[what];
    const slide = (value, choices, set, text, locked) => html`<${Slide} name=${title} value=${value} choices=${choices} off=${off || locked} set=${set} text=${text} />`;
    const put = (command, args) => (value) => { this.choose(id, what, value); this.send(id, command, { ...args, value }); };
    if (what === 'focus') {
      const auto = d.mode === 'auto';
      const hold = (dir, label) => html`<${Hold} label=${dir < 0 ? 'Focus nearer' : 'Focus farther'} cls="step word" disabled=${off || auto} onStart=${() => this.send(id, 'focus', { dir })} onStop=${() => this.send(id, 'focus', { dir: 0 })}>${label}<//>`;
      return html`<${Choices} label="Focus mode" value=${d.mode} disabled=${off} options=${[['auto', 'Auto'], ['manual', 'Manual']]} pick=${(mode) => { this.choose(id, 'focusMode', mode); this.send(id, 'focusMode', { mode }); }}><button type="button" disabled=${off || auto} onClick=${() => this.send(id, 'focusOnce')}>Focus once</button><//>
        <div class="line">${hold(-1, 'Near')}<span class="meter" title="Focus position"><i style=${{ width: `${d.percent}%`, opacity: auto ? 0.4 : 1 }}></i></span>${hold(1, 'Far')}</div>`;
    }
    if (what === 'wb') {
      const kelvin = d.mode === 'kelvin';
      return html`<${Choices} label="White balance mode" value=${d.mode} disabled=${off} options=${d.modes.map((m) => [m, WB_NAMES[m] || m])} pick=${(mode) => { this.choose(id, 'wbMode', mode); this.send(id, 'wbMode', { mode }); }} />
        ${d.choices && html`<${Slide} name="Kelvin" value=${d.kelvin} choices=${d.choices} off=${off || !kelvin} set=${(value) => { this.choose(id, 'kelvin', value); this.send(id, 'kelvin', { value }); }} text=${kelvin && d.kelvin ? `${d.kelvin} K` : ''} />`}`;
    }
    if (what === 'tint' && c.wb?.mode === 'manual') return html`<p class="soft">Tint is not used while white balance is Manual.</p>`;
    if (what === 'tint' || what === 'black') return slide(d.value, d.choices, put(what), signed(d.value));
    const auto = d.mode === 'auto';
    const waiting = this.state.status[id].state[what].mode !== d.mode; // the camera has not switched yet, and would refuse a value
    return html`<${Choices} label=${`${title} mode`} value=${d.mode} disabled=${off} options=${what === 'shutter' ? d.modes.map((m) => [m, SHUTTER_MODES[m] || m]) : [['auto', 'Auto'], ['manual', 'Manual']]} pick=${(mode) => { this.choose(id, `${what}Mode`, mode); this.send(id, 'exposureMode', { what, mode }); }} />
      ${slide(d.value, d.choices, put('exposureValue', { what }), auto ? '' : valueText(what, d), auto || waiting)}`;
  }

  // ---- Saving a preset ----
  patchDialog = (p) => this.setState((s) => (s.dialog ? { dialog: { ...s.dialog, ...p } } : null));
  setForm = (k, more) => (e) => this.patchDialog({ error: '', form: { ...this.state.dialog.form, [k]: e.target.value }, ...more });
  /** The form for saving to preset n, or to a new one. An existing preset starts with what it holds now, so a color preset stays a color preset. */
  presetForm(cam, n) {
    const old = this.state.status[cam]?.state?.presets.find((p) => p.n === n);
    return { n: old ? n : null, form: { name: old?.name || '' }, parts: Object.fromEntries((old?.holds.length ? old.holds : ['ptz']).map((k) => [k, true])), error: '' };
  }
  askPreset(cam, n = null) { this.setState({ dialog: { kind: 'preset', cam, ...this.presetForm(cam, n) } }); }
  savePreset = async (e) => {
    e.preventDefault();
    const { cam, n, form, parts, busy } = this.state.dialog;
    if (busy) return;
    const name = form.name.trim();
    this.patchDialog({ busy: true, error: '' });
    const r = await this.link.call('camera:send', cam, 'savePreset', { n, label: name, parts: PARTS.map(([k]) => k).filter((k) => parts[k]) });
    if (!r.ok) return this.patchDialog({ busy: false, error: r.error });
    this.setState((s) => ({ dialog: null, preset: { ...s.preset, [cam]: r.value } }));
    this.say(`Saved: ${name}`);
  };
  presetFields(d) {
    const st = this.state.status[d.cam]?.state;
    const old = st?.presets.find((p) => p.n === d.n);
    return html`
      <div class="two"><label>Save to<select value=${d.n ?? ''} onChange=${(e) => this.patchDialog(this.presetForm(d.cam, Number(e.target.value) || null))}>${(st?.freeSlot || d.n === null) && html`<option value="">New preset</option>`}${st?.presets.map((p) => html`<option key=${p.n} value=${p.n}>${p.n}: ${p.name}</option>`)}</select></label>
        <label>Preset name<input type="text" maxlength="32" value=${d.form.name} onInput=${this.setForm('name')} /></label></div>
      <fieldset><legend>What to save, as it is on the camera now</legend>${PARTS.map(([k, name, note]) => html`<label key=${k} class="check"><input type="checkbox" checked=${!!d.parts[k]} onChange=${(e) => this.patchDialog({ error: '', parts: { ...d.parts, [k]: e.target.checked } })} /><span>${name}${note && html`<span class="note">${note}</span>`}</span></label>`)}</fieldset>
      <p class="soft">${old ? `Replaces ${old.name}, which holds ${holding(old) || 'other settings'} now. What is not ticked is removed from it.` : 'Using this preset later changes only what is ticked.'}</p>`;
  }
}
