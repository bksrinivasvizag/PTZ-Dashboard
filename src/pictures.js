'use strict';
// Live pictures for phones. Each camera that someone looks at is opened once, however many look at it. A phone asks for one
// picture at a time, so a slow connection gets fewer pictures instead of old ones. Smaller sizes are made here.
const WIDTHS = [320, 480, 640, 960, 1280];
const TIMES = {
  wait: 4000, // for the next picture
  old: 5000, // older than this is not live any more
  leave: 5000 // a camera that nobody looks at is closed after this
};

class Pictures {
  /** `open(id, take, ended)` opens a camera and returns a function that closes it, or null. `shrink(jpeg, width)` makes a picture smaller. */
  constructor({ open, shrink, times }) {
    this.times = { ...TIMES, ...times };
    this.open = open;
    this.shrink = shrink;
    this.cams = new Map(); // camera id -> { seq, jpeg, at, used, sizes, waiting, close }
  }

  /** The newest picture of a camera, or null. With `from`, it waits until the picture with that number is there. */
  async get(id, width, from = 0) {
    let c = this.cams.get(id);
    if (!c) this.cams.set(id, c = { seq: 0, jpeg: null, at: 0, sizes: new Map(), waiting: new Set(), close: null });
    c.used = Date.now();
    if (!c.close) this.start(id, c);
    this.sweeper ??= setInterval(() => this.sweep(), this.times.leave / 5);
    if (from > c.seq + 100) from = 0; // counted before the camera was opened again
    const end = Date.now() + this.times.wait;
    while ((!this.fresh(c) || c.seq < from) && Date.now() < end && this.cams.get(id) === c) {
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); c.waiting.delete(done); resolve(); };
        const timer = setTimeout(done, end - Date.now());
        c.waiting.add(done);
      });
    }
    c.used = Date.now();
    return this.fresh(c) ? { seq: c.seq, jpeg: this.sized(c, width) } : null;
  }

  fresh(c) { return c.jpeg !== null && Date.now() - c.at < this.times.old; }

  sized(c, width) {
    const w = WIDTHS.find((x) => x >= width) || WIDTHS.at(-1);
    if (w === WIDTHS.at(-1)) return c.jpeg;
    if (!c.sizes.has(w)) c.sizes.set(w, this.shrink(c.jpeg, w));
    return c.sizes.get(w);
  }

  start(id, c) {
    c.opened = Date.now();
    const take = (jpeg) => { Object.assign(c, { seq: c.seq + 1, jpeg, at: Date.now() }); c.sizes.clear(); for (const done of [...c.waiting]) done(); };
    c.close = this.open(id, take, () => { c.close = null; }) || null; // the next look, or the sweeper, opens it again
  }

  sweep() {
    const now = Date.now();
    for (const [id, c] of this.cams) {
      if (now - c.used > this.times.leave) this.drop(id);
      else if (now - Math.max(c.at, c.opened) > this.times.old) { c.close?.(); this.start(id, c); }
    }
    if (!this.cams.size) { clearInterval(this.sweeper); this.sweeper = null; }
  }

  /** Closes a camera, for example because its address was changed. Without an id: all of them. */
  drop(id) {
    for (const [k, c] of this.cams) {
      if (id !== undefined && k !== id) continue;
      this.cams.delete(k);
      c.close?.();
      for (const done of [...c.waiting]) done();
    }
  }
}

/** Gives each JPEG of a camera's live picture (multipart/x-mixed-replace) to `take`. */
function readPictures(stream, boundary, take) {
  const HEAD = '\r\n\r\n', next = `\r\n--${boundary}`, MOST = 8e6;
  let buf = Buffer.alloc(0), length = null; // null: at a header; -1: a picture of unknown length
  stream.on('data', (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    for (;;) {
      if (length === null) {
        const end = buf.indexOf(HEAD);
        if (end < 0) break;
        const m = /content-length:\s*(\d+)/i.exec(buf.toString('latin1', 0, end));
        length = m ? Number(m[1]) : -1;
        buf = buf.subarray(end + HEAD.length);
      }
      const size = length >= 0 ? length : buf.indexOf(next);
      if (size < 0 || buf.length < size) break;
      if (size) take(Buffer.from(buf.subarray(0, size)));
      buf = buf.subarray(size);
      length = null;
    }
    if (buf.length > MOST || length > MOST) stream.destroy(); // not a camera
  });
}

module.exports = { Pictures, readPictures, WIDTHS };
