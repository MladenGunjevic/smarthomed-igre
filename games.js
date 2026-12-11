/* SmartHomeD – igre
   Pet arkadnih igara (vlastite verzije). Upravljanje: tipkovnica, daljinski TV-a,
   Bluetooth joystick (Gamepad API) i dodir. Izlaže window.SmartGames = { open(id), close() }. */
(function () {
  'use strict';

  const qrcode = require('qrcode-generator');
  const LS = 'smarthomed.games.v1';
  const data = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } })();
  data.best = data.best || {};
  const persist = () => { try { localStorage.setItem(LS, JSON.stringify(data)); } catch (e) { } };
  const now = () => (window.performance && performance.now) ? performance.now() : Date.now();
  const rnd = n => Math.floor(Math.random() * n);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#4dabf7', '#9775fa', '#f783ac'];

  // ====================================================================
  //  Upravljanje
  // ====================================================================
  const KEYS = ['left', 'right', 'up', 'down', 'a', 'b', 'start', 'back'];
  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Left: 'left', Right: 'right', Up: 'up', Down: 'down',
    a: 'left', d: 'right', w: 'up', s: 'down', A: 'left', D: 'right', W: 'up', S: 'down',
    ' ': 'a', Spacebar: 'a', Enter: 'a', j: 'a', J: 'a', x: 'b', X: 'b', k: 'b', K: 'b', Shift: 'b',
    Escape: 'back', Esc: 'back', Backspace: 'back', GoBack: 'back', BrowserBack: 'back', p: 'start', P: 'start', MediaPlayPause: 'start'
  };
  // daljinski upravljači TV-a često šalju samo keyCode
  const CODEMAP = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'a', 32: 'a', 88: 'b', 27: 'back', 8: 'back', 461: 'back', 10009: 'back', 19: 'start', 415: 'start', 80: 'start' };

  const Input = {
    src: { kb: {}, touch: {}, pad: {} },
    edge: {}, next: {}, last: 'kb',
    any(k) { return !!(this.src.kb[k] || this.src.touch[k] || this.src.pad[k]); },
    set(s, k, v) {
      const was = this.any(k);
      this.src[s][k] = v;
      if (v && !was) { this.edge[k] = true; this.next[k] = now() + 190; this.last = s; Sound.unlock(); }
    },
    down(k) { return this.any(k); },
    pressed(k) { if (this.edge[k]) { this.edge[k] = false; return true; } return false; },
    repeat(k, rate) {
      if (this.pressed(k)) return true;
      if (this.any(k) && now() >= this.next[k]) { this.next[k] = now() + (rate || 60); return true; }
      return false;
    },
    flush() { this.edge = {}; },
    reset() { this.src.kb = {}; this.src.touch = {}; this.edge = {}; }
  };

  let active = false;
  const typing = e => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'); };
  document.addEventListener('keydown', e => {
    if (!active || typing(e)) return;
    const k = KEYMAP[e.key] || CODEMAP[e.keyCode];
    if (!k) return;
    e.preventDefault();
    if (!e.repeat) Input.set('kb', k, true);
  }, true);
  document.addEventListener('keyup', e => {
    if (!active || typing(e)) return;
    const k = KEYMAP[e.key] || CODEMAP[e.keyCode];
    if (k) { e.preventDefault(); Input.set('kb', k, false); }
  }, true);
  window.addEventListener('blur', () => Input.reset());

  let padName = '';
  function pollPads() {
    if (!navigator.getGamepads) return;
    let pads;
    try { pads = navigator.getGamepads(); } catch (e) { return; }
    const st = {};
    let name = '';
    for (let i = 0; i < (pads ? pads.length : 0); i++) {
      const p = pads[i];
      if (!p || !p.connected && p.connected !== undefined) continue;
      name = name || p.id;
      const b = n => { const x = p.buttons[n]; return !!x && (x.pressed || x.value > 0.5); };
      const ax = p.axes || [];
      st.left = st.left || b(14) || ax[0] < -0.5;
      st.right = st.right || b(15) || ax[0] > 0.5;
      st.up = st.up || b(12) || ax[1] < -0.5;
      st.down = st.down || b(13) || ax[1] > 0.5;
      st.a = st.a || b(0) || b(2);
      st.b = st.b || b(1) || b(3);
      st.start = st.start || b(9);
      st.back = st.back || b(8);
    }
    KEYS.forEach(k => Input.set('pad', k, !!st[k]));
    if (name !== padName) { padName = name; UI.padStatus(); }
  }
  window.addEventListener('gamepadconnected', e => { padName = e.gamepad.id; UI.padStatus(); });
  window.addEventListener('gamepaddisconnected', () => { padName = ''; UI.padStatus(); });

  // ====================================================================
  //  Ljestvica: prvih 5 po igri, zajednička za sve uređaje, resetira se svaki kvartal
  //  Spremište: pločica R4 / server.js (/api/scores) ili, bez poslužitelja, ovaj preglednik
  // ====================================================================
  const TOP = 5, NICK_MAX = 12, LS_SCORES = 'smarthomed.scores.v1';
  const Scores = {
    board: null,
    remote() { return !!(window.SmartStore && window.SmartStore.remote()); },
    quarter(d) {
      d = d || new Date();
      const y = d.getFullYear(), q = Math.floor(d.getMonth() / 3) + 1;
      const end = new Date(y, q * 3, 1);
      const months = [[1, 3], [4, 6], [7, 9], [10, 12]][q - 1], last = new Date(y, q * 3, 0).getDate();
      return { key: y + '-Q' + q, label: q + '. kvartal ' + y + '.', range: '1. ' + months[0] + '. – ' + last + '. ' + months[1] + '.',
        days: Math.max(1, Math.ceil((end - d) / 864e5)) };
    },
    // ako su podaci iz prošlog kvartala: zapamti prvake i kreni ispočetka
    normalize(b) {
      const q = this.quarter().key;
      if (!b || typeof b !== 'object' || typeof b.g !== 'object' || !b.g) return { q, g: {}, p: (b && b.p) || null };
      if (b.q !== q) {
        const champs = {};
        Object.keys(b.g).forEach(id => { const l = b.g[id]; if (l && l[0]) champs[id] = l[0]; });
        return { q, g: {}, p: Object.keys(champs).length ? { q: b.q, g: champs } : b.p || null };
      }
      return b;
    },
    request(method, body) {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('isteklo vrijeme')), 6000);
        fetch('/api/scores', { method, body, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined })
          .then(r => r.text().then(x => { clearTimeout(t); if (!r.ok) throw new Error(x || 'HTTP ' + r.status); resolve(x); }))
          .catch(e => { clearTimeout(t); reject(e); });
      });
    },
    load() {
      const done = b => (this.board = this.normalize(b));
      if (!this.remote()) { let b = null; try { b = JSON.parse(localStorage.getItem(LS_SCORES)); } catch (e) { } return Promise.resolve(done(b)); }
      return this.request('GET').then(x => done(JSON.parse(x || 'null'))).catch(() => this.board || done(null));
    },
    save(b) {
      if (!this.remote()) { try { localStorage.setItem(LS_SCORES, JSON.stringify(b)); } catch (e) { } return Promise.resolve(); }
      return this.request('POST', JSON.stringify(b));
    },
    qualifiesFresh(id, score) { return this.load().then(() => this.qualifies(id, score)); },
    qualifies(id, score) {
      if (!(score > 0)) return false;
      const l = (this.board && this.board.g[id]) || [];
      return l.length < TOP || score > l[l.length - 1][1];
    },
    // društvene igre: broj pobjeda po nadimku (čuva se 10, prikazuje 5)
    addWin(id, nick) {
      return this.load().then(b => {
        const l = (b.g[id] || []).slice();
        const e = l.filter(x => String(x[0]).toLowerCase() === nick.toLowerCase())[0];
        if (e) e[1]++; else l.push([nick, 1]);
        b.g[id] = l.sort((x, y) => y[1] - x[1]).slice(0, 10);
        return this.save(b).then(() => { this.board = b; return b.g[id].map(x => x[0]).indexOf(e ? e[0] : nick) + 1; });
      });
    },
    add(id, nick, score) {
      return this.load().then(b => {                 // svježi podaci neposredno prije spremanja
        const entry = [nick, score];
        const l = (b.g[id] || []).concat([entry]).sort((x, y) => y[1] - x[1]).slice(0, TOP);
        b.g[id] = l;
        return this.save(b).then(() => { this.board = b; return l.indexOf(entry) + 1; });
      });
    }
  };

  // ====================================================================
  //  Zvuk (kratki tonovi, Web Audio)
  // ====================================================================
  const Sound = {
    ctx: null,
    unlock() {
      if (this.ctx || data.mute) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) try { this.ctx = new AC(); } catch (e) { }
    },
    tone(f, d, type, vol, slide) {
      if (data.mute || !this.ctx) return;
      try {
        const c = this.ctx, o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
        o.type = type || 'square'; o.frequency.setValueAtTime(f, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d);
        g.gain.setValueAtTime(vol || 0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + 0.02);
      } catch (e) { }
    },
    fx(n) {
      const T = {
        eat: [660, 0.08, 'square', 0.05, 990], hit: [440, 0.05, 'square', 0.05], wall: [220, 0.05, 'square', 0.04],
        brick: [880, 0.05, 'square', 0.04], shoot: [900, 0.09, 'sawtooth', 0.03, 300], boom: [160, 0.25, 'sawtooth', 0.06, 40],
        die: [300, 0.5, 'sawtooth', 0.07, 50], line: [520, 0.18, 'triangle', 0.08, 1040], move: [200, 0.03, 'square', 0.02],
        point: [760, 0.12, 'triangle', 0.07], lose: [200, 0.3, 'triangle', 0.07, 100], win: [520, 0.3, 'triangle', 0.08, 1040]
      }[n];
      if (T) this.tone.apply(this, T);
    }
  };

  // ====================================================================
  //  Crtanje – pomoćne funkcije
  // ====================================================================
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function text(ctx, s, x, y, size, color, align, weight) {
    ctx.font = (weight || 700) + ' ' + size + 'px ' + theme.font;
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color; ctx.fillText(s, x, y);
  }
  const theme = { accent: '#ff9f43', fg: '#eef0f4', muted: '#8b92a1', bg: '#0d0f13', card: '#171a21', line: 'rgba(255,255,255,.08)', font: 'sans-serif' };
  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    const v = n => (cs.getPropertyValue(n) || '').trim();
    theme.accent = v('--accent') || theme.accent; theme.fg = v('--fg') || theme.fg; theme.muted = v('--muted') || theme.muted;
    theme.bg = v('--bg') || theme.bg; theme.card = v('--card') || theme.card; theme.line = v('--line-2') || theme.line;
    theme.font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  }

  // ====================================================================
  //  Igre
  // ====================================================================
  const GAMES = [];

  // ---------------- 1. Zmija ----------------
  GAMES.push({
    id: 'zmija', name: 'Zmija', desc: 'Jedi plodove i rasti. Ne udaraj u zid ni u sebe.', W: 480, H: 360,
    dirs: ['up', 'left', 'right', 'down'], btn: {}, help: 'Smjer: strelice / križ',
    create(g) {
      const C = 20, R = 15, S = 24;
      let snake = [{ x: 6, y: 7 }, { x: 5, y: 7 }, { x: 4, y: 7 }], dir = { x: 1, y: 0 }, q = [], acc = 0, step = 0.14, score = 0, food, pulse = 0;
      const free = (x, y) => !snake.some(s => s.x === x && s.y === y);
      const place = () => { do { food = { x: rnd(C), y: rnd(R) }; } while (!free(food.x, food.y)); };
      place();
      const D = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
      return {
        update(dt) {
          pulse += dt;
          for (const k in D) if (g.input.pressed(k)) {
            const l = q.length ? q[q.length - 1] : dir, nd = { x: D[k][0], y: D[k][1] };
            if ((nd.x !== -l.x || nd.y !== -l.y) && (nd.x !== l.x || nd.y !== l.y) && q.length < 3) q.push(nd);
          }
          acc += dt;
          while (acc >= step) {
            acc -= step;
            if (q.length) dir = q.shift();
            const h = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
            const hitSelf = snake.some((s, i) => i < snake.length - 1 && s.x === h.x && s.y === h.y);
            if (h.x < 0 || h.y < 0 || h.x >= C || h.y >= R || hitSelf) { g.fx('die'); return g.over(score); }
            snake.unshift(h);
            if (h.x === food.x && h.y === food.y) { score += 10; g.score(score); g.fx('eat'); step = Math.max(0.065, step - 0.004); place(); }
            else snake.pop();
          }
        },
        draw(ctx) {
          for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
            ctx.fillStyle = (x + y) % 2 ? 'rgba(127,127,127,.06)' : 'rgba(127,127,127,.11)';
            ctx.fillRect(x * S, y * S, S, S);
          }
          const pr = 7 + Math.sin(pulse * 6) * 1.5;
          ctx.fillStyle = '#ff5d5d';
          ctx.beginPath(); ctx.arc(food.x * S + S / 2, food.y * S + S / 2 + 1, pr, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#69db7c'; ctx.fillRect(food.x * S + S / 2, food.y * S + 3, 3, 5);
          snake.forEach((s, i) => {
            ctx.globalAlpha = i ? Math.max(0.45, 1 - i / (snake.length + 6)) : 1;
            ctx.fillStyle = theme.accent;
            rr(ctx, s.x * S + 2, s.y * S + 2, S - 4, S - 4, i ? 6 : 8); ctx.fill();
          });
          ctx.globalAlpha = 1;
          const h = snake[0]; ctx.fillStyle = theme.bg;
          const ex = dir.y ? [-4, 4] : [dir.x * 4, dir.x * 4], ey = dir.x ? [-4, 4] : [dir.y * 4, dir.y * 4];
          for (let i = 0; i < 2; i++) { ctx.beginPath(); ctx.arc(h.x * S + S / 2 + ex[i], h.y * S + S / 2 + ey[i], 2.4, 0, Math.PI * 2); ctx.fill(); }
        }
      };
    }
  });

  // ---------------- 2. Ping ----------------
  GAMES.push({
    id: 'ping', name: 'Ping', desc: 'Stolni tenis protiv računala. Prvi do 7 pobjeđuje.', W: 640, H: 400,
    dirs: ['up', 'down'], btn: {}, help: 'Reket: gore / dolje (ili povuci prstom)',
    create(g) {
      const PW = 10, PH = 72, WIN = 7;
      let py = 164, cy = 164, ball, me = 0, cpu = 0, wait = 1, trail = [];
      const serve = dirx => { const a = (Math.random() - 0.5) * 0.8; ball = { x: 320, y: 200, vx: Math.cos(a) * 300 * dirx, vy: Math.sin(a) * 300, s: 300 }; wait = 0.8; };
      serve(Math.random() < 0.5 ? -1 : 1);
      const bounce = (paddleY, dirx) => {
        const rel = clamp((ball.y - (paddleY + PH / 2)) / (PH / 2), -1, 1);
        ball.s = Math.min(720, ball.s * 1.06);
        const ang = rel * 0.95;
        ball.vx = Math.cos(ang) * ball.s * dirx; ball.vy = Math.sin(ang) * ball.s;
        g.fx('hit');
      };
      return {
        update(dt) {
          if (g.pointer.active) py += clamp(g.pointer.y - PH / 2 - py, -900 * dt, 900 * dt);
          if (g.input.down('up')) py -= 430 * dt;
          if (g.input.down('down')) py += 430 * dt;
          py = clamp(py, 0, 400 - PH);
          const target = ball.vx > 0 ? ball.y - PH / 2 + Math.sin(now() / 400) * 14 : 200 - PH / 2;
          cy += clamp(target - cy, -(250 + me * 18) * dt, (250 + me * 18) * dt);
          cy = clamp(cy, 0, 400 - PH);
          if (wait > 0) { wait -= dt; return; }
          ball.x += ball.vx * dt; ball.y += ball.vy * dt;
          trail.push({ x: ball.x, y: ball.y }); if (trail.length > 8) trail.shift();
          if (ball.y < 7) { ball.y = 7; ball.vy = Math.abs(ball.vy); g.fx('wall'); }
          if (ball.y > 393) { ball.y = 393; ball.vy = -Math.abs(ball.vy); g.fx('wall'); }
          if (ball.vx < 0 && ball.x - 7 <= 30 && ball.x > 14 && ball.y > py - 6 && ball.y < py + PH + 6) { ball.x = 37; bounce(py, 1); }
          if (ball.vx > 0 && ball.x + 7 >= 610 && ball.x < 626 && ball.y > cy - 6 && ball.y < cy + PH + 6) { ball.x = 603; bounce(cy, -1); }
          if (ball.x < -20 || ball.x > 660) {
            if (ball.x < 0) { cpu++; g.fx('lose'); } else { me++; g.fx('point'); }
            g.score(me * 10); trail = [];
            if (me >= WIN || cpu >= WIN) return g.over(me * 10 + (me >= WIN ? 50 : 0), me >= WIN ? 'Pobjeda!' : 'Računalo je pobijedilo', `Ti ${me} : ${cpu} računalo`);
            serve(ball.x < 0 ? 1 : -1);
          }
        },
        draw(ctx) {
          ctx.fillStyle = 'rgba(127,127,127,.25)';
          for (let y = 8; y < 400; y += 26) ctx.fillRect(318, y, 4, 14);
          text(ctx, String(me), 250, 50, 52, 'rgba(127,127,127,.45)');
          text(ctx, String(cpu), 390, 50, 52, 'rgba(127,127,127,.45)');
          ctx.fillStyle = theme.accent; rr(ctx, 20, py, PW, PH, 5); ctx.fill();
          ctx.fillStyle = theme.fg; rr(ctx, 610, cy, PW, PH, 5); ctx.fill();
          trail.forEach((t, i) => { ctx.globalAlpha = i / trail.length * 0.3; ctx.beginPath(); ctx.arc(t.x, t.y, 7, 0, Math.PI * 2); ctx.fillStyle = theme.accent; ctx.fill(); });
          ctx.globalAlpha = 1; ctx.fillStyle = theme.fg;
          ctx.beginPath(); ctx.arc(ball.x, ball.y, 7, 0, Math.PI * 2); ctx.fill();
        }
      };
    }
  });

  // ---------------- 3. Cigle ----------------
  GAMES.push({
    id: 'cigle', name: 'Cigle', desc: 'Odbijaj lopticu i razbij sve cigle. Svaka razina je brža.', W: 360, H: 480,
    dirs: ['left', 'right'], btn: { a: 'Lansiraj' }, help: 'Reket: lijevo / desno · A: lansiraj',
    create(g) {
      const PWD = 64, PY = 448;
      let px = 148, ball, lives = 3, level = 1, score = 0, bricks, parts = [];
      function build() {
        bricks = [];
        const rows = Math.min(5 + level, 9), cols = 8, bw = 38.5, bh = 15;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
          bricks.push({ x: 12 + c * (bw + 4), y: 58 + r * (bh + 5), w: bw, h: bh, col: COLORS[r % COLORS.length], pts: (rows - r) * 5, hp: (level > 2 && r === 0) ? 2 : 1 });
      }
      const stick = () => { ball = { x: px + PWD / 2, y: PY - 8, vx: 0, vy: 0, stuck: true, s: 280 + level * 22 }; };
      build(); stick();
      const launch = () => { if (!ball.stuck) return; const a = -Math.PI / 2 + (Math.random() - 0.5) * 0.6; ball.vx = Math.cos(a) * ball.s; ball.vy = Math.sin(a) * ball.s; ball.stuck = false; };
      return {
        update(dt) {
          if (g.pointer.active) px += clamp(g.pointer.x - PWD / 2 - px, -1100 * dt, 1100 * dt);
          if (g.input.down('left')) px -= 440 * dt;
          if (g.input.down('right')) px += 440 * dt;
          px = clamp(px, 4, 360 - PWD - 4);
          if (g.input.pressed('a') || g.input.pressed('up') || g.pointer.tap) launch();
          g.pointer.tap = false;
          parts = parts.filter(p => (p.t -= dt) > 0);
          parts.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 600 * dt; });
          if (ball.stuck) { ball.x = px + PWD / 2; return; }
          const steps = 3;
          for (let i = 0; i < steps; i++) {
            ball.x += ball.vx * dt / steps; ball.y += ball.vy * dt / steps;
            if (ball.x < 6) { ball.x = 6; ball.vx = Math.abs(ball.vx); g.fx('wall'); }
            if (ball.x > 354) { ball.x = 354; ball.vx = -Math.abs(ball.vx); g.fx('wall'); }
            if (ball.y < 6) { ball.y = 6; ball.vy = Math.abs(ball.vy); g.fx('wall'); }
            if (ball.vy > 0 && ball.y + 6 >= PY && ball.y < PY + 10 && ball.x > px - 6 && ball.x < px + PWD + 6) {
              const rel = clamp((ball.x - (px + PWD / 2)) / (PWD / 2), -1, 1), a = -Math.PI / 2 + rel * 1.05;
              ball.vx = Math.cos(a) * ball.s; ball.vy = Math.sin(a) * ball.s; ball.y = PY - 6; g.fx('hit');
            }
            for (let j = 0; j < bricks.length; j++) {
              const b = bricks[j];
              if (ball.x + 6 < b.x || ball.x - 6 > b.x + b.w || ball.y + 6 < b.y || ball.y - 6 > b.y + b.h) continue;
              const ox = Math.min(ball.x + 6 - b.x, b.x + b.w - (ball.x - 6)), oy = Math.min(ball.y + 6 - b.y, b.y + b.h - (ball.y - 6));
              if (ox < oy) ball.vx = -ball.vx; else ball.vy = -ball.vy;
              if (--b.hp <= 0) {
                bricks.splice(j, 1); score += b.pts; g.score(score); g.fx('brick');
                for (let k = 0; k < 6; k++) parts.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 200, t: 0.6, c: b.col });
              } else g.fx('wall');
              break;
            }
          }
          if (!bricks.length) { level++; g.toast('Razina ' + level); build(); stick(); g.fx('win'); }
          if (ball.y > 490) { lives--; g.fx('lose'); if (lives <= 0) return g.over(score); stick(); }
        },
        draw(ctx) {
          bricks.forEach(b => { ctx.fillStyle = b.col; ctx.globalAlpha = b.hp > 1 ? 1 : 0.88; rr(ctx, b.x, b.y, b.w, b.h, 4); ctx.fill(); if (b.hp > 1) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); } });
          ctx.globalAlpha = 1;
          parts.forEach(p => { ctx.globalAlpha = p.t / 0.6; ctx.fillStyle = p.c; ctx.fillRect(p.x, p.y, 4, 4); });
          ctx.globalAlpha = 1;
          ctx.fillStyle = theme.accent; rr(ctx, px, PY, PWD, 10, 5); ctx.fill();
          ctx.fillStyle = theme.fg; ctx.beginPath(); ctx.arc(ball.x, ball.y, 6, 0, Math.PI * 2); ctx.fill();
          for (let i = 0; i < lives; i++) { ctx.fillStyle = theme.accent; ctx.beginPath(); ctx.arc(16 + i * 16, 24, 5, 0, Math.PI * 2); ctx.fill(); }
          text(ctx, 'Razina ' + level, 344, 24, 13, theme.muted, 'right', 600);
          if (ball.stuck) text(ctx, g.hint('a', 'za lansiranje'), 180, 400, 14, theme.muted, 'center', 600);
        }
      };
    }
  });

  // ---------------- 4. Svemirci ----------------
  const SPR = [
    ['..X..X..', '...XX...', '..XXXX..', '.XX..XX.', 'XXXXXXXX', 'X.XXXX.X', 'X......X', '.X....X.'],
    ['..X..X..', 'X..XX..X', 'X.XXXX.X', 'XXX..XXX', 'XXXXXXXX', '..XXXX..', '.X....X.', 'X......X'],
    ['...XX...', '..XXXX..', '.XXXXXX.', 'XX.XX.XX', 'XXXXXXXX', '.X.XX.X.', 'X......X', '.X....X.'],
    ['...XX...', '..XXXX..', '.XXXXXX.', 'XX.XX.XX', 'XXXXXXXX', '..X..X..', '.X.XX.X.', 'X.X..X.X'],
    ['.XXXXXX.', 'XXXXXXXX', 'XX.XX.XX', 'XXXXXXXX', '.XX..XX.', 'XX.XX.XX', '.X....X.', '..X..X..'],
    ['.XXXXXX.', 'XXXXXXXX', 'XX.XX.XX', 'XXXXXXXX', '.XX..XX.', '.X.XX.X.', 'X......X', '.X....X.']
  ];
  GAMES.push({
    id: 'svemirci', name: 'Svemirci', desc: 'Obrani Zemlju od vala svemirskih osvajača.', W: 360, H: 480,
    dirs: ['left', 'right'], btn: { a: 'Pucaj' }, help: 'Brod: lijevo / desno · A: pucaj',
    create(g) {
      let px = 167, lives = 3, wave = 1, score = 0, shot = null, cool = 0, aliens, dx, dirx, anim = 0, bombs = [], bombT = 1.2, inv = 0, booms = [];
      const stars = Array.from({ length: 50 }, () => ({ x: Math.random() * 360, y: Math.random() * 480, s: Math.random() * 1.5 + 0.3 }));
      function spawn() {
        aliens = [];
        for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) aliens.push({ c, r, x: 26 + c * 38, y: 56 + Math.min(wave - 1, 4) * 8 + r * 32, t: r === 0 ? 2 : r < 2 ? 1 : 0 });
        dirx = 1; dx = 0;
      }
      spawn();
      return {
        update(dt) {
          anim += dt; cool -= dt; inv -= dt;
          stars.forEach(s => { s.y += s.s * 20 * dt; if (s.y > 480) s.y = 0; });
          if (g.pointer.active) px += clamp(g.pointer.x - 13 - px, -500 * dt, 500 * dt);
          if (g.input.down('left')) px -= 210 * dt;
          if (g.input.down('right')) px += 210 * dt;
          px = clamp(px, 4, 330);
          if ((g.input.down('a') || g.pointer.active) && !shot && cool <= 0) { shot = { x: px + 13, y: 438 }; cool = 0.25; g.fx('shoot'); }
          if (shot) { shot.y -= 460 * dt; if (shot.y < 0) shot = null; }
          const alive = aliens.length, speed = 16 + (1 - alive / 32) * 90 + wave * 5;
          let minX = 999, maxX = -999;
          aliens.forEach(a => { minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x + 24); });
          dx = speed * dirx * dt;
          if ((maxX + dx > 352 && dirx > 0) || (minX + dx < 8 && dirx < 0)) { dirx = -dirx; aliens.forEach(a => { a.y += 12; }); dx = 0; }
          aliens.forEach(a => { a.x += dx; });
          if (shot) for (let i = 0; i < aliens.length; i++) {
            const a = aliens[i];
            if (shot.x > a.x && shot.x < a.x + 24 && shot.y > a.y && shot.y < a.y + 24) {
              score += [10, 20, 30][a.t]; g.score(score); booms.push({ x: a.x + 12, y: a.y + 12, t: 0.3 }); aliens.splice(i, 1); shot = null; g.fx('boom'); break;
            }
          }
          bombT -= dt;
          if (bombT <= 0 && aliens.length) {
            bombT = Math.max(0.35, 1.3 - wave * 0.1) * (0.6 + Math.random() * 0.8);
            const cols = {}; aliens.forEach(a => { if (!cols[a.c] || cols[a.c].y < a.y) cols[a.c] = a; });
            const ks = Object.keys(cols), a = cols[ks[rnd(ks.length)]];
            bombs.push({ x: a.x + 12, y: a.y + 24 });
          }
          bombs.forEach(b => { b.y += (170 + wave * 10) * dt; });
          bombs = bombs.filter(b => {
            if (b.y > 480) return false;
            if (inv <= 0 && b.x > px && b.x < px + 26 && b.y > 432 && b.y < 452) {
              lives--; inv = 1.6; g.fx('die'); booms.push({ x: px + 13, y: 442, t: 0.5 });
              if (lives <= 0) { g.over(score); }
              return false;
            }
            return true;
          });
          booms = booms.filter(b => (b.t -= dt) > 0);
          if (aliens.some(a => a.y + 24 >= 430)) return g.over(score);
          if (!aliens.length) { wave++; g.toast('Val ' + wave); bombs = []; spawn(); g.fx('win'); }
        },
        draw(ctx) {
          stars.forEach(s => { ctx.fillStyle = 'rgba(200,200,220,' + (0.2 + s.s * 0.3) + ')'; ctx.fillRect(s.x, s.y, s.s, s.s); });
          const f = Math.floor(anim * 2) % 2;
          aliens.forEach(a => {
            const sp = SPR[a.t * 2 + f]; ctx.fillStyle = [COLORS[3], COLORS[4], COLORS[6]][a.t];
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (sp[y][x] === 'X') ctx.fillRect(a.x + x * 3, a.y + y * 3, 3, 3);
          });
          if (inv <= 0 || Math.floor(inv * 10) % 2) {
            ctx.fillStyle = theme.accent;
            ctx.beginPath(); ctx.moveTo(px + 13, 432); ctx.lineTo(px + 26, 452); ctx.lineTo(px, 452); ctx.closePath(); ctx.fill();
            ctx.fillRect(px + 10, 428, 6, 8);
          }
          if (shot) { ctx.fillStyle = theme.fg; ctx.fillRect(shot.x - 1.5, shot.y - 10, 3, 10); }
          ctx.fillStyle = '#ff6b6b'; bombs.forEach(b => { ctx.fillRect(b.x - 2, b.y - 8, 4, 8); });
          booms.forEach(b => { ctx.globalAlpha = b.t / 0.3 > 1 ? 1 : b.t / 0.3; ctx.fillStyle = '#ffd43b'; for (let i = 0; i < 8; i++) { const an = i * Math.PI / 4; ctx.fillRect(b.x + Math.cos(an) * (14 - b.t * 30), b.y + Math.sin(an) * (14 - b.t * 30), 3, 3); } });
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(127,127,127,.3)'; ctx.fillRect(0, 460, 360, 1);
          for (let i = 0; i < lives; i++) { ctx.fillStyle = theme.accent; ctx.beginPath(); ctx.moveTo(14 + i * 20, 464); ctx.lineTo(22 + i * 20, 476); ctx.lineTo(6 + i * 20, 476); ctx.closePath(); ctx.fill(); }
          text(ctx, 'Val ' + wave, 350, 470, 13, theme.muted, 'right', 600);
        }
      };
    }
  });

  // ---------------- 5. Blokovi ----------------
  const SHAPES = [
    [[1, 1, 1, 1]], [[1, 1], [1, 1]], [[0, 1, 0], [1, 1, 1]], [[0, 1, 1], [1, 1, 0]], [[1, 1, 0], [0, 1, 1]], [[1, 0, 0], [1, 1, 1]], [[0, 0, 1], [1, 1, 1]]
  ];
  GAMES.push({
    id: 'blokovi', name: 'Blokovi', desc: 'Slaži padajuće blokove i popunjavaj redove.', W: 350, H: 460,
    dirs: ['up', 'left', 'right', 'down'], btn: { a: 'Okreni', b: 'Spusti' }, help: 'Lijevo/desno · gore ili A: okreni · dolje: brže · B: spusti',
    create(g) {
      const CW = 10, CH = 20, S = 22, OX = 10, OY = 10;
      const grid = Array.from({ length: CH }, () => Array(CW).fill(0));
      let bag = [], cur, next, acc = 0, score = 0, lines = 0, level = 1, flash = [], flashT = 0;
      const take = () => { if (!bag.length) { bag = [0, 1, 2, 3, 4, 5, 6]; for (let i = bag.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = bag[i]; bag[i] = bag[j]; bag[j] = t; } } return bag.pop(); };
      const piece = t => ({ t, m: SHAPES[t].map(r => r.slice()), x: t === 1 ? 4 : 3, y: 0 });
      const fits = (m, x, y) => m.every((row, r) => row.every((v, c) => !v || (x + c >= 0 && x + c < CW && y + r < CH && (y + r < 0 || !grid[y + r][x + c]))));
      const rot = m => m[0].map((_, c) => m.map(row => row[c]).reverse());
      next = take(); cur = piece(take());
      const gravity = () => Math.max(0.07, 0.8 - (level - 1) * 0.07);
      function lock() {
        cur.m.forEach((row, r) => row.forEach((v, c) => { if (v && cur.y + r >= 0) grid[cur.y + r][cur.x + c] = cur.t + 1; }));
        const full = [];
        grid.forEach((row, r) => { if (row.every(v => v)) full.push(r); });
        if (full.length) {
          full.forEach(r => { grid.splice(r, 1); grid.unshift(Array(CW).fill(0)); });
          lines += full.length; score += [0, 100, 300, 500, 800][full.length] * level; level = 1 + Math.floor(lines / 10);
          flash = full; flashT = 0.25; g.fx('line');
        } else g.fx('wall');
        g.score(score);
        cur = piece(next); next = take();
        if (!fits(cur.m, cur.x, cur.y)) { g.fx('die'); g.over(score); }
      }
      return {
        update(dt) {
          flashT -= dt;
          if (g.input.repeat('left', 55) && fits(cur.m, cur.x - 1, cur.y)) { cur.x--; g.fx('move'); }
          if (g.input.repeat('right', 55) && fits(cur.m, cur.x + 1, cur.y)) { cur.x++; g.fx('move'); }
          if (g.input.pressed('up') || g.input.pressed('a')) {
            const m = rot(cur.m);
            for (const k of [0, -1, 1, -2, 2]) if (fits(m, cur.x + k, cur.y)) { cur.m = m; cur.x += k; g.fx('move'); break; }
          }
          if (g.input.pressed('b')) { let d = 0; while (fits(cur.m, cur.x, cur.y + 1)) { cur.y++; d++; } score += d * 2; lock(); return; }
          acc += dt;
          const iv = g.input.down('down') ? Math.min(0.04, gravity()) : gravity();
          if (acc >= iv) {
            acc = 0;
            if (fits(cur.m, cur.x, cur.y + 1)) { cur.y++; if (g.input.down('down')) { score++; g.score(score); } }
            else lock();
          }
        },
        draw(ctx) {
          ctx.fillStyle = 'rgba(127,127,127,.08)'; rr(ctx, OX - 4, OY - 4, CW * S + 8, CH * S + 8, 10); ctx.fill();
          ctx.strokeStyle = 'rgba(127,127,127,.08)'; ctx.lineWidth = 1;
          for (let x = 1; x < CW; x++) { ctx.beginPath(); ctx.moveTo(OX + x * S, OY); ctx.lineTo(OX + x * S, OY + CH * S); ctx.stroke(); }
          const cell = (x, y, col, a) => { ctx.globalAlpha = a || 1; ctx.fillStyle = col; rr(ctx, OX + x * S + 1, OY + y * S + 1, S - 2, S - 2, 4); ctx.fill(); ctx.globalAlpha = 1; };
          grid.forEach((row, y) => row.forEach((v, x) => { if (v) cell(x, y, COLORS[v - 1]); }));
          let gy = cur.y; while (fits(cur.m, cur.x, gy + 1)) gy++;
          cur.m.forEach((row, r) => row.forEach((v, c) => { if (v) { cell(cur.x + c, gy + r, COLORS[cur.t], 0.18); if (cur.y + r >= 0) cell(cur.x + c, cur.y + r, COLORS[cur.t]); } }));
          if (flashT > 0) { ctx.fillStyle = 'rgba(255,255,255,' + flashT * 2 + ')'; ctx.fillRect(OX, OY, CW * S, CH * S); }
          const PX = 248;
          text(ctx, 'SLJEDEĆI', PX + 46, 24, 11, theme.muted, 'center', 700);
          const nm = SHAPES[next];
          nm.forEach((row, r) => row.forEach((v, c) => { if (v) { ctx.fillStyle = COLORS[next]; rr(ctx, PX + 46 - nm[0].length * 9 + c * 18, 44 + r * 18, 16, 16, 3); ctx.fill(); } }));
          [['BODOVI', score], ['RAZINA', level], ['REDOVI', lines]].forEach((it, i) => {
            text(ctx, it[0], PX + 46, 130 + i * 62, 11, theme.muted, 'center', 700);
            text(ctx, String(it[1]), PX + 46, 154 + i * 62, 22, theme.fg, 'center', 700);
          });
        }
      };
    }
  });

  // ====================================================================
  //  Društvene igre – zajedničke pomoćne funkcije
  // ====================================================================
  function wrap(ctx, str, x, y, maxW, lh, size, color, align, weight) {
    ctx.font = (weight || 500) + ' ' + size + 'px ' + theme.font;
    ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    const words = String(str).split(' '); let line = '', yy = y;
    words.forEach(w => {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, yy); line = w; yy += lh; } else line = t;
    });
    if (line) ctx.fillText(line, x, yy);
    return yy + lh;
  }
  function die(ctx, x, y, s, v, fill, pip) {
    ctx.fillStyle = fill; rr(ctx, x, y, s, s, s * 0.2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = Math.max(1, s * 0.03); ctx.stroke();
    const P = { 1: [[.5, .5]], 2: [[.27, .27], [.73, .73]], 3: [[.27, .27], [.5, .5], [.73, .73]], 4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]],
      5: [[.27, .27], [.73, .27], [.5, .5], [.27, .73], [.73, .73]], 6: [[.27, .25], [.73, .25], [.27, .5], [.73, .5], [.27, .75], [.73, .75]] }[v] || [];
    ctx.fillStyle = pip;
    P.forEach(p => { ctx.beginPath(); ctx.arc(x + p[0] * s, y + p[1] * s, s * 0.09, 0, Math.PI * 2); ctx.fill(); });
  }
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };

  // ---------------- 6. Čovječe ne ljuti se ----------------
  const LUDO_COL = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  const LUDO_LAB = ['Crveni', 'Plavi', 'Zeleni', 'Žuti'];
  const TRACK = [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [4, 3], [4, 2], [4, 1], [4, 0], [5, 0], [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4], [10, 5],
    [10, 6], [9, 6], [8, 6], [7, 6], [6, 6], [6, 7], [6, 8], [6, 9], [6, 10], [5, 10], [4, 10], [4, 9], [4, 8], [4, 7], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 5]];
  const LANES = [[[1, 5], [2, 5], [3, 5], [4, 5]], [[5, 1], [5, 2], [5, 3], [5, 4]], [[9, 5], [8, 5], [7, 5], [6, 5]], [[5, 9], [5, 8], [5, 7], [5, 6]]];
  const BASES = [[[0, 0], [1, 0], [0, 1], [1, 1]], [[9, 0], [10, 0], [9, 1], [10, 1]], [[9, 9], [10, 9], [9, 10], [10, 10]], [[0, 9], [1, 9], [0, 10], [1, 10]]];
  const STARTS = [0, 10, 20, 30];

  const S_LUDO = 50;
  const ludoCell = (pi, s, k) => s < 0 ? BASES[pi][k] : s < 40 ? TRACK[(STARTS[pi] + s) % 40] : LANES[pi][s - 40];
  // crtanje ploče – koristi ga TV (igra) i mobitel (prikaz ploče)
  function ludoDraw(ctx, M) {
    const S = S_LUDO, pl = M.pl, turn = M.turn, phase = M.phase, dv = M.dv, movable = M.movable || [], hl = M.hl, t = M.t || 0;
      ctx.fillStyle = theme.card; ctx.fillRect(0, 0, 550, 550);
      // kućice
      BASES.forEach((b, i) => {
        const x = Math.min(b[0][0], b[1][0]) * S, y = Math.min(b[0][1], b[2][1]) * S;
        ctx.globalAlpha = pl[i] ? 0.22 : 0.07; ctx.fillStyle = LUDO_COL[i]; rr(ctx, x + 3, y + 3, S * 2 - 6, S * 2 - 6, 18); ctx.fill(); ctx.globalAlpha = 1;
        if (pl[i] && i === turn && phase !== 'end') { ctx.strokeStyle = LUDO_COL[i]; ctx.lineWidth = 3; rr(ctx, x + 3, y + 3, S * 2 - 6, S * 2 - 6, 18); ctx.stroke(); }
        b.forEach(c => { ctx.beginPath(); ctx.arc(c[0] * S + S / 2, c[1] * S + S / 2, 17, 0, Math.PI * 2); ctx.fillStyle = 'rgba(127,127,127,.18)'; ctx.fill(); });
      });
      if (pl.filter(Boolean).length) BASES.forEach((b, i) => { if (pl[i]) text(ctx, pl[i].name, (i === 0 || i === 3 ? 2 : 9) * S, (i < 2 ? 2.35 : 8.65) * S, 13, theme.fg, 'center', 700); });
      // staza
      TRACK.forEach((c, i) => {
        const st = STARTS.indexOf(i);
        ctx.beginPath(); ctx.arc(c[0] * S + S / 2, c[1] * S + S / 2, 19, 0, Math.PI * 2);
        ctx.fillStyle = st >= 0 ? LUDO_COL[st] : 'rgba(127,127,127,.16)'; ctx.globalAlpha = st >= 0 ? 0.55 : 1; ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(127,127,127,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
      });
      LANES.forEach((l, i) => l.forEach(c => {
        ctx.beginPath(); ctx.arc(c[0] * S + S / 2, c[1] * S + S / 2, 19, 0, Math.PI * 2);
        ctx.fillStyle = LUDO_COL[i]; ctx.globalAlpha = 0.3; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = LUDO_COL[i]; ctx.lineWidth = 1.5; ctx.stroke();
      }));
      // kocka u sredini
      const dc = LUDO_COL[turn];
      if (phase === 'roll' && !M.cpuTurn) { ctx.globalAlpha = 0.25 + Math.sin(t * 5) * 0.15; ctx.fillStyle = dc; rr(ctx, 5 * S + 1, 5 * S + 1, S - 2, S - 2, 12); ctx.fill(); ctx.globalAlpha = 1; }
      die(ctx, 5 * S + 6, 5 * S + 6, S - 12, dv, '#fff', dc);
      // figure
      pl.forEach((o, pi) => {
        if (!o) return;
        o.p.forEach((s, k) => {
          const c = ludoCell(pi, s, k), x = c[0] * S + S / 2, y = c[1] * S + S / 2;
          const mv = pi === turn && phase === 'choose' && movable.indexOf(k) >= 0;
          if (mv) { ctx.beginPath(); ctx.arc(x, y, 21 + Math.sin(t * 6) * 2, 0, Math.PI * 2); ctx.strokeStyle = k === hl ? theme.fg : dc; ctx.lineWidth = k === hl ? 4 : 2; ctx.stroke(); }
          ctx.beginPath(); ctx.arc(x, y + 2, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fill();
          ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.fillStyle = LUDO_COL[pi]; ctx.fill();
          ctx.beginPath(); ctx.arc(x - 4, y - 4, 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fill();
          text(ctx, String(k + 1), x, y + 1, 12, '#fff', 'center', 800);
        });
      });
  }

  GAMES.push({
    viewDraw(ctx, inf, st) {
      const pl = (st.seats || []).map((x, i) => inf.s && inf.s[i] ? { name: x.n, p: inf.s[i] } : null);
      ludoDraw(ctx, { pl, turn: st.turn >= 0 ? st.turn : (inf.tu || 0), phase: st.ph === 'over' ? 'end' : 'view', dv: inf.d || 1, movable: [], hl: -1, t: 0, cpuTurn: true });
    },
    ctrlInfo(inf, me) {
      const p = inf.s && inf.s[me]; if (!p) return null;
      const box = h('div', 'g-ctrl-card g-ctrl-info');
      const home = p.filter(x => x < 0).length, fin = p.filter(x => x >= 40).length;
      box.append(h('div', 'g-ctrl-stats', '<div><b>' + home + '</b><span>u kućici</span></div><div><b>' + (4 - home - fin) + '</b><span>na stazi</span></div><div><b>' + fin + '</b><span>u cilju</span></div>'));
      const bars = h('div', 'g-ctrl-pieces');
      p.forEach((x, k) => { const r2 = h('div', 'g-ctrl-piece', '<span>' + (k + 1) + '</span><i><em style="width:' + (x < 0 ? 0 : Math.min(100, (x + 1) / 44 * 100)) + '%;background:' + LUDO_COL[me] + '"></em></i><small>' + (x < 0 ? 'kućica' : x >= 40 ? 'cilj' : (x + 1) + '. polje') + '</small>'); bars.append(r2); });
      box.append(bars);
      return box;
    },
    id: 'covjece', name: 'Čovječe ne ljuti se', desc: 'Klasična društvena igra za 2–4 igrača, uz računalne protivnike.', W: 550, H: 550,
    board: true, wins: true,
    intro: 'Dovedi sve četiri figure u cilj prije ostalih. Šestica uvodi figuru i daje još jedno bacanje, a tko stane na tuđu figuru, vraća je u kućicu.',
    help: 'Strelice / joystick biraju akciju ili figuru · A / OK potvrđuje · dodirni figuru za potez',
    seats: LUDO_LAB.map((l, i) => ({ label: l, color: LUDO_COL[i], name: 'Igrač ' + (i + 1), type: ['human', 'cpu', 'off', 'cpu'][i] })),
    create(g, cfg) {
      const S = 50;
      const pl = cfg.seats.map((s, i) => s.type === 'off' ? null : { i, name: s.name, cpu: s.type === 'cpu', p: [-1, -1, -1, -1] });
      let turn = pl.findIndex(Boolean), phase = 'roll', dv = 1, rollT = 0, tries = 0, movable = [], anim = null, cpuT = 0.8, msg = '', t = 0;
      const P = () => pl[turn];
      const act = (l, st) => g.actions(l, st, turn);
      const cell = (pi, s, k) => s < 0 ? BASES[pi][k] : s < 40 ? TRACK[(STARTS[pi] + s) % 40] : LANES[pi][s - 40];
      const abs = (pi, s) => (s >= 0 && s < 40) ? (STARTS[pi] + s) % 40 : -1;
      function canMove(pi, k, r) {
        const pp = pl[pi].p, s = pp[k];
        if (s < 0) return r === 6 && !pp.some((x, j) => j !== k && x === 0);
        const to = s + r;
        if (to > 43 || pp.some((x, j) => j !== k && x === to)) return false;
        for (let q = Math.max(s + 1, 40); q < to; q++) if (pp.some((x, j) => j !== k && x === q)) return false;   // u cilju se ne preskače
        return true;
      }
      const victims = (pi, to) => {
        const a = abs(pi, to), out = [];
        if (a < 0) return out;
        pl.forEach((o, oi) => { if (o && oi !== pi) o.p.forEach((x, k) => { if (abs(oi, x) === a) out.push([oi, k]); }); });
        return out;
      };
      function roll() { if (phase !== 'roll') return; phase = 'rolling'; rollT = 0.55; g.fx('move'); }
      function afterRoll() {
        const pp = P().p;
        movable = [0, 1, 2, 3].filter(k => canMove(turn, k, dv));
        const noneOut = pp.every(x => x < 0 || x >= 40);
        if (!movable.length) {
          if (noneOut && dv !== 6 && tries < 2) { tries++; msg = 'Nema šestice – još ' + (3 - tries) + '. pokušaj'; phase = 'roll'; cpuT = 0.7; return; }
          msg = dv === 6 ? 'Šestica, ali nema poteza – baci ponovno' : 'Nema mogućeg poteza';
          if (dv === 6) { phase = 'roll'; cpuT = 0.7; } else next(0.9);
          return;
        }
        phase = 'choose'; cpuT = 0.7;
        msg = 'Odaberi figuru';
      }
      function move(k) {
        if (phase !== 'choose' || movable.indexOf(k) < 0) return;
        const s = P().p[k], to = s < 0 ? 0 : s + dv, path = [];
        if (s < 0) path.push(0); else for (let q = s + 1; q <= to; q++) path.push(q);
        anim = { k, path, t: 0 }; phase = 'moving';
      }
      function land(k) {
        const pp = P().p, to = pp[k];
        victims(turn, to).forEach(v => { pl[v[0]].p[v[1]] = -1; msg = P().name + ' izbacuje figuru igrača ' + pl[v[0]].name + '!'; g.fx('boom'); });
        if (to >= 40) { g.fx('point'); if (msg.indexOf('izbacuje') < 0) msg = 'Figura je u cilju!'; }
        if (pp.every(x => x >= 40)) { phase = 'end'; return g.finish({ name: P().name, human: !P().cpu, text: P().name + ' (' + LUDO_LAB[turn] + ') je prvi doveo sve figure u cilj.' }); }
        if (dv === 6) { phase = 'roll'; tries = 0; cpuT = 0.7; msg = (msg ? msg + ' ' : '') + 'Šestica – baci ponovno.'; }
        else next(0.5);
      }
      function next(delay) { phase = 'wait'; cpuT = delay || 0.5; pendingNext = true; }
      let pendingNext = false;
      function advance() {
        pendingNext = false; tries = 0;
        do { turn = (turn + 1) % 4; } while (!pl[turn]);
        phase = 'roll'; cpuT = 0.8; movable = [];
        if (P().p.every(x => x < 0 || x >= 40)) tries = 0;
      }
      function cpuChoose() {
        let best = movable[0], bs = -1e9;
        movable.forEach(k => {
          const s = P().p[k], to = s < 0 ? 0 : s + dv;
          let sc = s < 0 ? 40 : 0;
          if (to >= 40) sc += 55;
          sc += victims(turn, to).length * 70;
          const a = abs(turn, to);
          if (a >= 0) pl.forEach((o, oi) => { if (o && oi !== turn) o.p.forEach(x => { const b = abs(oi, x); if (b >= 0) { const d = (a - b + 40) % 40; if (d >= 1 && d <= 6) sc -= 18; } }); });
          sc += s >= 0 ? s * 0.3 : 0;
          if (sc > bs) { bs = sc; best = k; }
        });
        move(best);
      }
      return {
        info() { return { s: pl.map(o => o ? o.p : null), d: dv, tu: turn }; },
        update(dt) {
          t += dt;
          const p = P();
          if (phase === 'rolling') {
            rollT -= dt; dv = 1 + rnd(6);
            if (rollT <= 0) { dv = 1 + rnd(6); afterRoll(); }
          } else if (phase === 'moving') {
            anim.t += dt;
            if (anim.t >= 0.14) {
              anim.t = 0; P().p[anim.k] = anim.path.shift(); g.fx('move');
              if (!anim.path.length) { const k = anim.k; anim = null; land(k); }
            }
          } else if (phase === 'wait') {
            cpuT -= dt; if (cpuT <= 0 && pendingNext) advance();
          } else if (p.cpu && (phase === 'roll' || phase === 'choose')) {
            cpuT -= dt;
            if (cpuT <= 0) { if (phase === 'roll') roll(); else cpuChoose(); }
          } else if (!p.cpu && g.pointer.tap) {
            const cx = Math.floor(g.pointer.x / S), cy = Math.floor(g.pointer.y / S);
            if (phase === 'roll' && cx === 5 && cy === 5) roll();
            if (phase === 'choose') movable.forEach(k => { const c = cell(turn, p.p[k], k); if (c[0] === cx && c[1] === cy) move(k); });
          }
          g.pointer.tap = false;
          // traka akcija
          const who = p.name + ' (' + LUDO_LAB[turn] + ')';
          if (p.cpu || phase === 'rolling' || phase === 'moving' || phase === 'wait' || phase === 'end') act([], (p.cpu ? who + ' igra…' : who) + (msg ? ' · ' + msg : ''));
          else if (phase === 'roll') act([{ label: 'Baci kocku', fn: roll, primary: true }], 'Na redu: ' + who + (msg ? ' · ' + msg : ''));
          else if (phase === 'choose') act(movable.map(k => {
            const s = p.p[k], to = s < 0 ? 0 : s + dv, hit = victims(turn, to).length;
            return { label: (s < 0 ? 'Uvedi figuru ' + (k + 1) : 'Figura ' + (k + 1) + (to >= 40 ? ' → cilj' : ' → ' + (to + 1) + '. polje')) + (hit ? ' ⚔' : ''), fn: () => move(k) };
          }), who + ' je bacio ' + dv + ' · odaberi figuru');
        },
        draw(ctx) {
          ludoDraw(ctx, { pl, turn, phase, dv, movable, t, cpuTurn: P().cpu, hl: phase === 'choose' && !P().cpu ? movable[g.actionSel()] : -1 });
        }
      };
    }
  });

  // ---------------- 7. Kvart – Dubrava, zagrebačka Florida ----------------
  const KV_COL = ['#ff5d73', '#3b82f6', '#22c55e', '#f59e0b'];
  const KV_LAB = ['Flamingo', 'Ocean', 'Palma', 'Sunce'];
  const GRP = [null, ['#a78bfa', 50], ['#22d3ee', 50], ['#f472b6', 100], ['#fb923c', 100], ['#facc15', 150], ['#34d399', 150], ['#3b82f6', 200]];
  const SQ = [
    { t: 's', n: 'Start', s: ['START', '+200 €'] },
    { t: 'p', g: 1, n: 'Dubec Dunes', s: ['Dubec', 'Dunes'], pr: 60 },
    { t: 'b', n: 'Kvartovska blagajna', s: ['Kvartovska', 'blagajna'] },
    { t: 'p', g: 1, n: 'Studentski Sunrise', s: ['Studentski', 'Sunrise'], pr: 60 },
    { t: 'x', n: 'Porez na sunce', s: ['Porez na', 'sunce'], pr: 100 },
    { t: 'r', n: 'Dubrava Express', s: ['Dubrava', 'Express'], pr: 200 },
    { t: 'p', g: 2, n: 'Poljanice Bay', s: ['Poljanice', 'Bay'], pr: 100 },
    { t: 'c', n: 'Šansa', s: ['Šansa'] },
    { t: 'j', n: 'Zatvor', s: ['ZATVOR', 'u posjetu'] },
    { t: 'p', g: 2, n: 'Klaka Keys', s: ['Klaka', 'Keys'], pr: 100 },
    { t: 'p', g: 2, n: 'Trnava Palms', s: ['Trnava', 'Palms'], pr: 120 },
    { t: 'p', g: 3, n: 'Granešina Gardens', s: ['Granešina', 'Gardens'], pr: 140 },
    { t: 'b', n: 'Kvartovska blagajna', s: ['Kvartovska', 'blagajna'] },
    { t: 'p', g: 3, n: 'Grana Hills', s: ['Grana', 'Hills'], pr: 140 },
    { t: 'p', g: 3, n: 'Retkovec Beach', s: ['Retkovec', 'Beach'], pr: 160 },
    { t: 'r', n: 'Vodeni taxi Laguna', s: ['Vodeni', 'taxi'], pr: 200 },
    { t: 'f', n: 'Laguna', s: ['LAGUNA', 'odmor'] },
    { t: 'p', g: 4, n: 'Donja Dubrava Drive', s: ['Donja D.', 'Drive'], pr: 180 },
    { t: 'c', n: 'Šansa', s: ['Šansa'] },
    { t: 'p', g: 4, n: 'Gornja Dubrava Heights', s: ['Gornja D.', 'Heights'], pr: 180 },
    { t: 'p', g: 4, n: 'Čulinec Marina', s: ['Čulinec', 'Marina'], pr: 200 },
    { t: 'p', g: 5, n: 'Dankovečka Ocean Drive', s: ['Dankovečka', 'Ocean Dr.'], pr: 220 },
    { t: 'p', g: 5, n: 'Grižanska Art Deco', s: ['Grižanska', 'Art Deco'], pr: 220 },
    { t: 'p', g: 5, n: 'Branovečka Boardwalk', s: ['Branovečka', 'Boardwalk'], pr: 240 },
    { t: 'g', n: 'Idi u zatvor', s: ['IDI U', 'ZATVOR'] },
    { t: 'p', g: 6, n: 'Oporovec Lagoon', s: ['Oporovec', 'Lagoon'], pr: 260 },
    { t: 'p', g: 6, n: 'Novi Retkovec Skyline', s: ['N. Retkovec', 'Skyline'], pr: 260 },
    { t: 'c', n: 'Šansa', s: ['Šansa'] },
    { t: 'p', g: 6, n: 'Granešina Golf Club', s: ['Granešina', 'Golf Club'], pr: 280 },
    { t: 'p', g: 7, n: 'Dubrava Palm Boulevard', s: ['Palm', 'Boulevard'], pr: 350 },
    { t: 'x', n: 'Porez na jahtu', s: ['Porez na', 'jahtu'], pr: 75 },
    { t: 'p', g: 7, n: 'Avenija Dubrava Ocean Drive', s: ['Avenija', 'Ocean Drive'], pr: 400 }
  ];
  const CH = [
    ['Idi na Start i uzmi 200 €.', { to: 0 }], ['Šetnja palminom avenijom: idi na Avenija Dubrava Ocean Drive.', { to: 31 }],
    ['Komunalni redar te uhvatio na romobilu po plaži – idi u zatvor.', { jail: 1 }], ['Zaboravio si suncobran – vrati se 3 polja.', { back: 3 }],
    ['Flamingo festival na Čulincu: osvojio si 50 €.', { get: 50 }], ['Uragan Dubravko: popravci 25 € po vili i 100 € po resortu.', { repair: [25, 100] }],
    ['Uskoči u Dubrava Express – idi do najbliže stanice.', { station: 1 }], ['Kazna za parkiranje jahte na pločniku: 15 €.', { pay: 15 }],
    ['Tvoj bubble tea štand na Retkovec Beachu donosi 50 €.', { get: 50 }], ['Besplatan izlaz iz zatvora – sačuvaj ovu kartu.', { card: 1 }],
    ['Zalazak sunca na Retkovec Beachu – idi na to polje.', { to: 14 }]
  ];
  const CB = [
    ['Pogreška banke u tvoju korist: 200 €.', { get: 200 }], ['Nasljedstvo od tete iz Miamija: 100 €.', { get: 100 }],
    ['Veterinar za tvog ljubimca flaminga: 50 €.', { pay: 50 }], ['Rođendan! Svaki igrač ti daje 10 €.', { each: 10 }],
    ['Povrat poreza na kremu za sunčanje: 20 €.', { get: 20 }], ['Osiguranje od uragana: plati 50 €.', { pay: 50 }],
    ['Druga nagrada za najljepši balkon s palmom: 10 €.', { get: 10 }], ['Prodao si limunadu na Laguni: 45 €.', { get: 45 }],
    ['Idi na Start i uzmi 200 €.', { to: 0 }], ['Kvartovska inspekcija – idi u zatvor.', { jail: 1 }], ['Besplatan izlaz iz zatvora – sačuvaj ovu kartu.', { card: 1 }]
  ];
  const BOARD = 720, CRN = 100, SIDE = (BOARD - 2 * CRN) / 7;
  function sqGrid(i) {
    if (i === 0) return [8, 8]; if (i < 8) return [8 - i, 8]; if (i === 8) return [0, 8]; if (i < 16) return [0, 16 - i];
    if (i === 16) return [0, 0]; if (i < 24) return [i - 16, 0]; if (i === 24) return [8, 0]; return [8, i - 24];
  }
  function sqRect(i) {
    const c = sqGrid(i), pos = n => n === 0 ? 0 : CRN + (n - 1) * SIDE, sz = n => (n === 0 || n === 8) ? CRN : SIDE;
    return { x: pos(c[0]), y: pos(c[1]), w: sz(c[0]), h: sz(c[1]), side: i < 8 ? 'b' : i < 16 ? 'l' : i < 24 ? 't' : 'r', corner: i % 8 === 0 };
  }
  const baseRent = pr => Math.max(2, Math.round(pr / 20) * 2);
  const KV_ROUNDS = [[15, 'Kratka – 15 krugova'], [30, 'Srednja – 30 krugova'], [0, 'Do bankrota']];

  // crtanje ploče Kvarta – koristi ga TV (igra) i mobitel (prikaz ploče)
  function kvDraw(ctx, M) {
    const pl = M.pl, own = M.own, lvl = M.lvl, cur = M.cur, phase = M.phase, round = M.round, maxRounds = M.maxRounds;
    const dice = M.dice, card = M.card, focus = M.focus, msg = M.msg, t = M.t || 0;
    const byIdx = i => pl.filter(p => p.i === i)[0];
    // --- crtanje ---
    function drawSquare(ctx, i) {
      const q = SQ[i], r = sqRect(i);
      ctx.fillStyle = theme.card; ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(127,127,127,.28)'; ctx.lineWidth = 1; ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      if (i === focus) { ctx.fillStyle = 'rgba(255,200,80,.16)'; ctx.fillRect(r.x, r.y, r.w, r.h); }
      const cx = r.x + r.w / 2, icon = { c: 1, b: 1, x: 1, r: 1 }[q.t];
      let ty = (r.side === 'l' || r.side === 'r') ? r.y + (icon ? 16 : 22) : r.y + r.h / 2 - 8;
      if (q.t === 'p') {
        const band = 16; ctx.fillStyle = GRP[q.g][0];
        if (r.side === 'b') { ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, band); ty = r.y + band + 22; }
        if (r.side === 't') { ctx.fillRect(r.x + 1, r.y + r.h - band - 1, r.w - 2, band); ty = r.y + 26; }
        if (r.side === 'l') { ctx.fillRect(r.x + r.w - band - 1, r.y + 1, band, r.h - 2); }
        if (r.side === 'r') { ctx.fillRect(r.x + 1, r.y + 1, band, r.h - 2); }
      }
      const iconCol = { c: '#f472b6', b: '#22d3ee', x: '#fb923c', r: '#a78bfa' }[q.t];
      if (icon && !r.corner) {
        const sym = { c: '?', b: '€', x: '%', r: '◆' }[q.t];
        text(ctx, sym, cx + (r.side === 'l' ? -4 : r.side === 'r' ? 4 : 0), ty - 2, q.t === 'c' ? 26 : 20, iconCol, 'center', 800);
        ty += 18;
      }
      if (r.corner) {
        const big = { s: '#22c55e', j: '#f59e0b', f: '#22d3ee', g: '#ef4444' }[q.t];
        ctx.fillStyle = big; ctx.globalAlpha = 0.18; ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2); ctx.globalAlpha = 1;
        text(ctx, q.s[0], cx, r.y + r.h / 2 - 8, 15, theme.fg, 'center', 800);
        text(ctx, q.s[1], cx, r.y + r.h / 2 + 12, 11, theme.muted, 'center', 600);
      } else {
        const ox = r.side === 'l' ? -8 : r.side === 'r' ? 8 : 0;
        q.s.forEach((l, k) => text(ctx, l, cx + ox, ty + k * 13, 10.5, theme.fg, 'center', 650));
        if (q.pr) text(ctx, own[i] == null ? q.pr + ' €' : '', cx + ox, ty + q.s.length * 13 + 3, 10, theme.muted, 'center', 600);
      }
      if (own[i] != null) {
        const o = byIdx(own[i]), cy = r.y + r.h / 2;
        const ox = r.side === 'l' ? r.x + 10 : r.side === 'r' ? r.x + r.w - 10 : cx, oy = r.side === 'b' ? r.y + r.h - 10 : r.side === 't' ? r.y + 10 : r.y + 10;
        ctx.beginPath(); ctx.arc(ox, oy, 6.5, 0, Math.PI * 2); ctx.fillStyle = KV_COL[o.i]; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        const L = lvl[i] || 0, horiz = r.side === 'b' || r.side === 't';
        const bx = r.side === 'l' ? r.x + r.w - 13 : r.side === 'r' ? r.x + 3 : 0, by = r.side === 'b' ? r.y + 4 : r.side === 't' ? r.y + r.h - 13 : 0;
        ctx.fillStyle = L === 4 ? '#ef4444' : '#fff';
        if (L === 4) { if (horiz) rr(ctx, cx - 16, by, 32, 9, 2); else rr(ctx, bx, cy - 16, 9, 32, 2); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
        else for (let k = 0; k < L; k++) { const d = (k - (L - 1) / 2) * 12 - 4.5; if (horiz) rr(ctx, cx + d, by, 9, 9, 2); else rr(ctx, bx, cy + d, 9, 9, 2); ctx.fill(); }
      }
    }
    function drawCenter(ctx) {
      const x0 = CRN, y0 = CRN, W = BOARD - 2 * CRN;
      const grd = ctx.createLinearGradient(0, y0, 0, y0 + W);
      grd.addColorStop(0, 'rgba(56,189,248,.16)'); grd.addColorStop(0.55, 'rgba(244,114,182,.10)'); grd.addColorStop(1, 'rgba(251,146,60,.14)');
      ctx.fillStyle = grd; ctx.fillRect(x0, y0, W, W);
      // sunce i palma
      ctx.beginPath(); ctx.arc(x0 + W - 70, y0 + 60, 30, 0, Math.PI * 2); ctx.fillStyle = 'rgba(251,146,60,.55)'; ctx.fill();
      ctx.strokeStyle = 'rgba(52,211,153,.7)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x0 + 48, y0 + 112); ctx.quadraticCurveTo(x0 + 52, y0 + 70, x0 + 66, y0 + 40); ctx.stroke();
      ctx.fillStyle = 'rgba(52,211,153,.75)';
      [[-34, 4], [-22, -14], [4, -20], [24, -6], [26, 14]].forEach(l => { ctx.beginPath(); ctx.ellipse ? ctx.ellipse(x0 + 66 + l[0] / 2, y0 + 40 + l[1] / 2, 18, 6, Math.atan2(l[1], l[0]), 0, Math.PI * 2) : ctx.arc(x0 + 66 + l[0] / 2, y0 + 40 + l[1] / 2, 8, 0, Math.PI * 2); ctx.fill(); });
      text(ctx, 'KVART', x0 + W / 2, y0 + 52, 40, theme.fg, 'center', 800);
      text(ctx, 'Dubrava · zagrebačka Florida', x0 + W / 2, y0 + 84, 14, theme.muted, 'center', 600);
      // igrači
      let y = y0 + 124;
      pl.forEach((p, k) => {
        const on = k === cur && phase !== 'end';
        if (on) { ctx.fillStyle = 'rgba(127,127,127,.14)'; rr(ctx, x0 + 30, y - 15, 230, 30, 9); ctx.fill(); }
        ctx.beginPath(); ctx.arc(x0 + 46, y, 8, 0, Math.PI * 2); ctx.fillStyle = KV_COL[p.i]; ctx.fill();
        ctx.globalAlpha = p.out ? 0.4 : 1;
        text(ctx, p.name.slice(0, 14), x0 + 62, y, 13.5, theme.fg, 'left', on ? 800 : 600);
        text(ctx, p.out ? 'bankrot' : p.money + ' €', x0 + 252, y, 13.5, p.out ? theme.muted : theme.fg, 'right', 700);
        ctx.globalAlpha = 1;
        if (p.jail && !p.out) text(ctx, 'zatvor', x0 + 182, y + 1, 10, '#f59e0b', 'center', 700);
        y += 34;
      });
      text(ctx, 'Krug ' + (maxRounds ? Math.min(round, maxRounds) + ' / ' + maxRounds : round), x0 + 46, y + 2, 12, theme.muted, 'left', 600);
      // kockice
      die(ctx, x0 + W - 222, y0 + 128, 52, dice[0], '#fff', '#1f2937');
      die(ctx, x0 + W - 158, y0 + 128, 52, dice[1], '#fff', '#1f2937');
      // kartica nekretnine ili izvučena kartica
      const fx = x0 + W - 248, fy = y0 + 200, fw = 216, fh = 168;
      if (card) {
        ctx.fillStyle = theme.card; rr(ctx, fx, fy, fw, fh, 14); ctx.fill();
        ctx.fillStyle = card.title === 'Šansa' ? '#f472b6' : '#22d3ee'; rr(ctx, fx, fy, fw, 30, 14); ctx.fill(); ctx.fillRect(fx, fy + 16, fw, 14);
        text(ctx, card.title, fx + fw / 2, fy + 16, 13, '#fff', 'center', 800);
        wrap(ctx, card.text, fx + fw / 2, fy + 52, fw - 24, 17, 13, theme.fg, 'center', 600);
      } else if (focus >= 0 && (SQ[focus].t === 'p' || SQ[focus].t === 'r')) {
        const q = SQ[focus];
        ctx.fillStyle = theme.card; rr(ctx, fx, fy, fw, fh, 14); ctx.fill();
        ctx.fillStyle = q.g ? GRP[q.g][0] : '#a78bfa'; rr(ctx, fx, fy, fw, 30, 14); ctx.fill(); ctx.fillRect(fx, fy + 16, fw, 14);
        text(ctx, q.n, fx + fw / 2, fy + 16, 12.5, '#111827', 'center', 800);
        const lines = q.t === 'r'
          ? [['Cijena', q.pr + ' €'], ['Najam (1 stanica)', '50 €'], ['Najam (2 stanice)', '100 €']]
          : [['Cijena', q.pr + ' €'], ['Najam', baseRent(q.pr) + ' €'], ['Cijela boja', baseRent(q.pr) * 2 + ' €'], ['1 / 2 / 3 vile', [5, 15, 40].map(m => baseRent(q.pr) * m).join(' / ') + ' €'], ['Resort', baseRent(q.pr) * 60 + ' €'], ['Vila košta', GRP[q.g][1] + ' €']];
        lines.forEach((l, k) => { text(ctx, l[0], fx + 12, fy + 48 + k * 19, 11.5, theme.muted, 'left', 600); text(ctx, l[1], fx + fw - 12, fy + 48 + k * 19, 11.5, theme.fg, 'right', 700); });
        if (own[focus] != null) text(ctx, 'Vlasnik: ' + byIdx(own[focus]).name, fx + fw / 2, fy + fh - 12, 11.5, KV_COL[own[focus]], 'center', 800);
      }
      // poruka
      ctx.fillStyle = 'rgba(127,127,127,.12)'; rr(ctx, x0 + 30, y0 + W - 138, W - 60, 108, 14); ctx.fill();
      wrap(ctx, msg, x0 + 46, y0 + W - 116, W - 92, 19, 14, theme.fg, 'left', 600);
    }
    function drawTokens(ctx) {
      const at = {};
      pl.forEach(p => { if (!p.out) (at[p.pos] = at[p.pos] || []).push(p); });
      Object.keys(at).forEach(k => {
        const r = sqRect(+k), list = at[k], cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        list.forEach((p, n) => {
          const along = (n - (list.length - 1) / 2) * 21;
          let x, y;
          if (r.corner) { x = cx + along; y = r.y + r.h - 16; }
          else if (r.side === 'b') { x = cx + along; y = r.y - 13; }
          else if (r.side === 't') { x = cx + along; y = r.y + r.h + 13; }
          else if (r.side === 'l') { x = r.x + r.w + 13; y = cy + along; }
          else { x = r.x - 13; y = cy + along; }
          const me = pl[cur] === p;
          ctx.beginPath(); ctx.arc(x, y + 2, 10, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fill();
          ctx.beginPath(); ctx.arc(x, y, me ? 11 + Math.sin(t * 6) : 10, 0, Math.PI * 2); ctx.fillStyle = KV_COL[p.i]; ctx.fill();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = me ? 3 : 2; ctx.stroke();
          text(ctx, p.name.charAt(0).toUpperCase(), x, y + 1, 10.5, '#fff', 'center', 800);
        });
      });
    }
    ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, BOARD, BOARD);
    for (let i = 0; i < 32; i++) drawSquare(ctx, i);
    drawCenter(ctx);
    drawTokens(ctx);
  }

  GAMES.push({
    viewDraw(ctx, inf, st) {
      const pl = [], own = {}, lvl = {};
      (inf.s || []).forEach((x, i) => {
        if (!x) return;
        pl.push({ i, name: (st.seats[i] && st.seats[i].n) || '?', money: x[0], jail: x[1], out: !!x[2], card: x[3], pos: x[5] || 0 });
        x[4].forEach(q => { own[q[0]] = i; lvl[q[0]] = q[1]; });
      });
      const cur = Math.max(0, pl.findIndex(p => p.i === st.turn));
      kvDraw(ctx, { pl, own, lvl, cur, phase: st.ph === 'over' ? 'end' : 'view', round: inf.r || 1, maxRounds: inf.mr || 0, dice: inf.d || [1, 1],
        card: inf.cd ? { title: inf.cd[0], text: inf.cd[1] } : null, focus: inf.f != null ? inf.f : -1, msg: inf.m || '', t: 0 });
    },
    ctrlInfo(inf, me) {
      const p = inf.s && inf.s[me]; if (!p) return null;
      const frag = h('div');
      const box = h('div', 'g-ctrl-card g-ctrl-info');
      box.append(h('div', 'g-ctrl-money', '<span class="muted">Tvoj novac</span><b>' + p[0] + ' €</b>' + (p[2] ? '<em>bankrot</em>' : p[1] ? '<em>u zatvoru</em>' : '') + (p[3] ? '<em>karta za izlaz iz zatvora</em>' : '')));
      const list = h('div', 'g-ctrl-props');
      if (!p[4].length) list.append(h('div', 'muted', 'Još nemaš nekretnina.'));
      p[4].forEach(x => {
        const q = SQ[x[0]], r2 = h('div', 'g-ctrl-prop');
        const sw = h('i'); sw.style.background = q.g ? GRP[q.g][0] : '#a78bfa';
        const n = h('span'); n.textContent = q.n;
        const l = h('small'); l.textContent = x[1] === 4 ? 'resort' : x[1] ? x[1] + ' ' + (x[1] === 1 ? 'vila' : 'vile') : '';
        r2.append(sw, n, l); list.append(r2);
      });
      box.append(h('div', 'g-ctrl-sub', 'Tvoje nekretnine'), list);
      frag.append(box);
      if (inf.m) { const m = h('div', 'g-ctrl-card g-ctrl-msg'); m.textContent = inf.m; frag.append(m); }
      return frag;
    },
    id: 'kvart', name: 'Kvart', desc: 'Dubrava kao zagrebačka Florida: kupuj, gradi vile i resorte i postani kralj kvarta.', W: BOARD, H: BOARD,
    board: true, wins: true,
    intro: 'Godina je 2040. Dubrava je postala zagrebačka Florida: palme uz Aveniju, marina na Čulincu, plaža na Retkovcu i art-deco vile u Grižanskoj. Svi kreću s 1500 €. Kupuj nekretnine, skupi cijelu boju i gradi vile i resorte. Pobjeđuje posljednji koji nije bankrotirao ili najbogatiji kad istekne vrijeme.',
    help: 'Strelice / joystick biraju akciju · A / OK potvrđuje · Start / Back = pauza',
    seats: KV_LAB.map((l, i) => ({ label: l, color: KV_COL[i], name: 'Igrač ' + (i + 1), type: ['human', 'cpu', 'cpu', 'off'][i] })),
    options: { label: 'Trajanje', values: KV_ROUNDS },
    create(g, cfg) {
      const pl = cfg.seats.map((s, i) => s.type === 'off' ? null : { i, name: s.name, cpu: s.type === 'cpu', money: 1500, pos: 0, jail: 0, card: 0, out: false }).filter(Boolean);
      const maxRounds = KV_ROUNDS[cfg.opt != null ? cfg.opt : 1][0];
      const own = {}, lvl = {};
      const chance = shuffle(CH.slice()), chest = shuffle(CB.slice());
      let cur = 0, phase = 'roll', dice = [3, 4], rollT = 0, doubles = 0, extra = false, moveQ = 0, moveT = 0, cpuT = 1, round = 1, card = null, focus = -1, t = 0;
      let msg = 'Dobrodošli u Kvart! ' + pl[0].name + ' počinje.';
      const P = () => pl[cur];
      const act = (l, st) => g.actions(l, st, P().i);
      const byIdx = i => pl.filter(p => p.i === i)[0];
      const alive = () => pl.filter(p => !p.out);
      const groupOf = gi => SQ.map((q, i) => q.g === gi ? i : -1).filter(i => i >= 0);
      const ownsGroup = (p, gi) => groupOf(gi).every(i => own[i] === p.i);
      const houseCost = i => GRP[SQ[i].g][1];
      function rent(i) {
        const q = SQ[i], o = byIdx(own[i]);
        if (q.t === 'r') return 50 * SQ.filter((x, j) => x.t === 'r' && own[j] === o.i).length;
        const b = baseRent(q.pr), L = lvl[i] || 0;
        return L ? b * [0, 5, 15, 40, 60][L] : b * (ownsGroup(o, q.g) ? 2 : 1);
      }
      const worth = p => p.money + Object.keys(own).filter(i => own[i] === p.i).reduce((a, i) => a + SQ[i].pr + (lvl[i] || 0) * (SQ[i].g ? houseCost(i) : 0), 0);
      const buildable = p => SQ.map((q, i) => i).filter(i => SQ[i].t === 'p' && own[i] === p.i && ownsGroup(p, SQ[i].g) && (lvl[i] || 0) < 4 && p.money >= houseCost(i));

      function raise(p, need) {
        const mine = () => Object.keys(own).map(Number).filter(i => own[i] === p.i);
        while (p.money < need) {
          const built = mine().filter(i => lvl[i] > 0).sort((a, b) => houseCost(b) - houseCost(a));
          if (built.length) { const i = built[0]; lvl[i]--; p.money += houseCost(i) / 2; continue; }
          const props = mine().sort((a, b) => SQ[a].pr - SQ[b].pr);
          if (!props.length) break;
          const i = props[0]; p.money += SQ[i].pr / 2; delete own[i]; delete lvl[i];
          msg += ' ' + p.name + ' prodaje ' + SQ[i].n + ' banci.';
        }
      }
      function pay(p, amt, to) {
        if (p.money < amt) raise(p, amt);
        if (p.money < amt) {
          if (to) to.money += p.money;
          p.money = 0; p.out = true;
          Object.keys(own).forEach(i => { if (own[i] === p.i) { delete own[i]; delete lvl[i]; } });
          msg += ' ' + p.name + ' je bankrotirao!'; g.fx('die');
          return false;
        }
        p.money -= amt; if (to) to.money += amt;
        return true;
      }
      function roll() {
        if (phase !== 'roll') return;
        phase = 'rolling'; rollT = 0.7; card = null; g.fx('move');
      }
      function afterRoll() {
        const p = P(), d = dice[0] + dice[1], dbl = dice[0] === dice[1];
        if (p.jail > 0) {
          if (dbl) { p.jail = 0; extra = false; msg = 'Dupli ' + dice[0] + '+' + dice[1] + ' – izlaziš iz zatvora!'; return walk(d); }
          p.jail--;
          if (p.jail > 0) { msg = 'Nema duplih (' + dice[0] + '+' + dice[1] + ') – ostaješ u zatvoru.'; extra = false; return post(); }
          msg = 'Treći pokušaj – plaćaš 50 € i izlaziš.';
          if (!pay(p, 50)) return post();
          extra = false; return walk(d);
        }
        if (dbl) {
          doubles++;
          if (doubles >= 3) return jail(p, 'Tri puta dupli – ravno u zatvor!');
          extra = true;
        } else extra = false;
        msg = p.name + ' baca ' + dice[0] + '+' + dice[1] + (dbl ? ' (dupli!)' : '') + '.';
        walk(d);
      }
      function walk(n) { moveQ = n; moveT = 0; phase = 'moving'; }
      function jail(p, why) { p.pos = 8; p.jail = 3; extra = false; doubles = 0; msg = why; g.fx('lose'); focus = 8; post(); }
      function post() { phase = 'post'; cpuT = 0.9; checkEnd(); }
      function land() {
        const p = P(), q = SQ[p.pos]; focus = p.pos;
        if (q.t === 'p' || q.t === 'r') {
          if (own[p.pos] == null) {
            if (p.money >= q.pr) { phase = 'buy'; cpuT = 0.9; msg += ' ' + q.n + ' je na prodaju za ' + q.pr + ' €.'; return; }
            msg += ' Nemaš dovoljno novca za ' + q.n + '.'; return post();
          }
          if (own[p.pos] !== p.i) {
            const o = byIdx(own[p.pos]), r = rent(p.pos);
            msg += ' ' + q.n + ': najam ' + r + ' € igraču ' + o.name + '.'; g.fx('hit');
            pay(p, r, o); return post();
          }
          msg += ' Ovo je tvoja nekretnina.'; return post();
        }
        if (q.t === 'x') { msg += ' ' + q.n + ': ' + q.pr + ' €.'; pay(p, q.pr); return post(); }
        if (q.t === 'c' || q.t === 'b') return drawCard(q.t === 'c' ? chance : chest, q.t === 'c' ? 'Šansa' : 'Kvartovska blagajna');
        if (q.t === 'g') return jail(p, 'Komunalni redar te uhvatio – idi u zatvor!');
        if (q.t === 'f') msg += ' Laguna – odmaraš uz koktel.';
        if (q.t === 'j') msg += ' Samo u posjetu zatvoru.';
        post();
      }
      function drawCard(deck, title) {
        const c = deck.shift(); deck.push(c);
        const p = P(), e = c[1];
        card = { title, text: c[0] }; msg = title + ': ' + c[0];
        if (e.get) { p.money += e.get; g.fx('point'); }
        if (e.pay) pay(p, e.pay);
        if (e.each) alive().forEach(o => { if (o !== p) pay(o, e.each, p); });
        if (e.card) p.card++;
        if (e.repair) { let sum = 0; Object.keys(own).forEach(i => { if (own[i] === p.i && lvl[i]) sum += lvl[i] === 4 ? e.repair[1] : lvl[i] * e.repair[0]; }); if (sum) pay(p, sum); }
        if (e.jail) return jail(p, msg);
        if (e.to != null) return walk((e.to - p.pos + 32) % 32 || 32);
        if (e.back) { moveQ = -e.back; moveT = 0; phase = 'moving'; return; }
        if (e.station) { const s = [5, 15].map(i => (i - p.pos + 32) % 32).sort((a, b) => a - b)[0]; return walk(s); }
        post();
      }
      function buy() {
        const p = P(), q = SQ[p.pos];
        if (phase !== 'buy' || p.money < q.pr) return;
        p.money -= q.pr; own[p.pos] = p.i; lvl[p.pos] = 0;
        msg = p.name + ' kupuje ' + q.n + ' za ' + q.pr + ' €.' + (q.g && ownsGroup(p, q.g) ? ' Cijela boja – sad može graditi vile!' : '');
        g.fx('win'); post();
      }
      function skip() { if (phase !== 'buy') return; msg = P().name + ' ne kupuje ' + SQ[P().pos].n + '.'; post(); }
      let backTo = 'roll';
      function openBuild() { backTo = phase; phase = 'build'; }
      function build(i) {
        const p = P();
        if (own[i] !== p.i || p.money < houseCost(i) || (lvl[i] || 0) >= 4) return;
        p.money -= houseCost(i); lvl[i] = (lvl[i] || 0) + 1; focus = i;
        msg = p.name + ' gradi ' + (lvl[i] === 4 ? 'resort' : lvl[i] + '. vilu') + ' na ' + SQ[i].n + '.'; g.fx('point');
        if (phase === 'build' && !buildable(p).length) phase = backTo;
      }
      function payJail() { const p = P(); if (p.money < 50) return; p.money -= 50; p.jail = 0; msg = p.name + ' plaća 50 € i izlazi iz zatvora.'; }
      function useCard() { const p = P(); if (!p.card) return; p.card--; p.jail = 0; msg = p.name + ' koristi kartu i izlazi iz zatvora.'; }
      function endTurn() {
        if (phase !== 'post') return;
        doubles = 0; extra = false; card = null;
        const before = cur;
        do { cur = (cur + 1) % pl.length; } while (pl[cur].out);
        if (cur <= before) round++;
        focus = -1; phase = 'roll'; cpuT = 1;
        msg = 'Krug ' + round + (maxRounds ? '/' + maxRounds : '') + ' · na redu je ' + P().name + '.' + (P().jail ? ' (u zatvoru)' : '');
        checkEnd();
      }
      function again() { if (phase !== 'post' || !extra || P().out) return; phase = 'roll'; card = null; roll(); }
      function checkEnd() {
        if (phase === 'end') return;
        const a = alive();
        let w = null, why = '';
        if (a.length === 1) { w = a[0]; why = w.name + ' je jedini preživio na tržištu nekretnina Dubrave.'; }
        else if (maxRounds && round > maxRounds) {
          w = a.slice().sort((x, y) => worth(y) - worth(x))[0];
          why = 'Nakon ' + maxRounds + ' krugova najbogatiji je ' + w.name + ' s imovinom od ' + worth(w) + ' €.';
        }
        if (w) { phase = 'end'; g.finish({ name: w.name, human: !w.cpu, text: why + ' Poredak: ' + a.slice().sort((x, y) => worth(y) - worth(x)).map((p, k) => (k + 1) + '. ' + p.name + ' ' + worth(p) + ' €').join(', ') }); }
      }
      function cpuAct() {
        const p = P();
        if (phase === 'roll') {
          cpuBuild();
          if (p.jail > 0 && p.card) useCard(); else if (p.jail > 0 && p.money > 400) payJail();
          roll();
        } else if (phase === 'buy') {
          const q = SQ[p.pos], completes = q.g && groupOf(q.g).every(i => i === p.pos || own[i] === p.i);
          if (p.money - q.pr >= 120 || (completes && p.money >= q.pr)) buy(); else skip();
        } else if (phase === 'post') {
          cpuBuild();
          if (extra && !p.out && !p.jail) again(); else endTurn();
        } else if (phase === 'build') phase = backTo;
      }
      function cpuBuild() {
        const p = P();
        for (let n = 0; n < 6; n++) {
          const b = buildable(p).filter(i => p.money - houseCost(i) >= 300).sort((x, y) => (lvl[x] || 0) - (lvl[y] || 0) || SQ[y].pr - SQ[x].pr);
          if (!b.length) break;
          build(b[0]);
        }
        if (phase === 'build') phase = backTo;
      }

      function status() {
        const p = P();
        return p.name + ' · ' + p.money + ' €' + (p.jail ? ' · u zatvoru' : '') + (p.card ? ' · karta za izlaz' : '');
      }
      function setActs() {
        const p = P();
        if (phase === 'end') return act([], '');
        if (p.cpu || phase === 'rolling' || phase === 'moving') return act([], p.cpu ? p.name + ' (računalo) igra…' : status());
        const canB = buildable(p).length > 0;
        const B = canB ? [{ label: 'Gradi vilu…', fn: openBuild }] : [];
        if (phase === 'roll') {
          if (p.jail) return act([{ label: 'Baci (dupli = izlaz)', fn: roll, primary: true }, { label: 'Plati 50 € i izađi', fn: payJail, disabled: p.money < 50 }].concat(p.card ? [{ label: 'Iskoristi kartu', fn: useCard }] : [], B), status());
          return act([{ label: 'Baci kockice', fn: roll, primary: true }].concat(B), status());
        }
        if (phase === 'buy') { const q = SQ[p.pos]; return act([{ label: 'Kupi za ' + q.pr + ' €', fn: buy, primary: true }, { label: 'Ne kupuj', fn: skip }], status()); }
        if (phase === 'post') return act([extra && !p.jail && !p.out ? { label: 'Baci ponovno (dupli)', fn: again, primary: true } : { label: 'Završi potez', fn: endTurn, primary: true }].concat(B), status());
        if (phase === 'build') return act(buildable(p).map(i => ({ label: SQ[i].n + ': ' + ((lvl[i] || 0) === 3 ? 'resort' : 'vila') + ' ' + houseCost(i) + ' €', fn: () => build(i) })).concat([{ label: 'Natrag', fn: () => { phase = backTo; } }]), status() + ' · odaberi gdje graditi');
      }

      return {
        info() {
          const s4 = [null, null, null, null];
          pl.forEach(p => { s4[p.i] = [p.money, p.jail, p.out ? 1 : 0, p.card, Object.keys(own).map(Number).filter(i => own[i] === p.i).sort((x, y) => x - y).map(i => [i, lvl[i] || 0]), p.pos]; });
          return { s: s4, m: msg.slice(0, 220), r: round, mr: maxRounds, d: dice, f: focus, cd: card ? [card.title, card.text] : 0 };
        },
        update(dt) {
          t += dt;
          if (phase === 'rolling') {
            rollT -= dt; dice = [1 + rnd(6), 1 + rnd(6)];
            if (rollT <= 0) { dice = [1 + rnd(6), 1 + rnd(6)]; afterRoll(); }
          } else if (phase === 'moving') {
            moveT += dt;
            while (moveT >= 0.12 && moveQ) {
              moveT -= 0.12;
              const d = moveQ > 0 ? 1 : -1, p = P();
              p.pos = (p.pos + d + 32) % 32; moveQ -= d; g.fx('move');
              if (d > 0 && p.pos === 0) { p.money += 200; msg += ' Prolaz kroz Start: +200 €.'; }
              if (!moveQ) land();
            }
          } else if (P().cpu && phase !== 'end') {
            cpuT -= dt; if (cpuT <= 0) { cpuT = 0.9; cpuAct(); }
          }
          setActs();
        },
        draw(ctx) { kvDraw(ctx, { pl, own, lvl, cur, phase, round, maxRounds, dice, card, focus, msg, t }); }
      };
    }
  });

  // ---------------- 8. Šah ----------------
  const CH_VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const CH_PST_P = [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0];
  const CH_PST_N = [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50];
  const CH_PST_C = [0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 5, 5, 5, 0, 0, 5, 10, 10, 10, 10, 5, 0, 0, 5, 10, 15, 15, 10, 5, 0, 0, 5, 10, 15, 15, 10, 5, 0, 0, 5, 10, 10, 10, 10, 5, 0, 0, 5, 5, 5, 5, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const CH_PST_K = [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20];
  const CH_NAMES = { p: 'pješak', n: 'skakač', b: 'lovac', r: 'top', q: 'dama', k: 'kralj' };
  const isW = c => c && c === c.toUpperCase();
  const colorOf = c => !c ? '' : isW(c) ? 'w' : 'b';
  const sqName = i => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));
  function chInit() {
    const b = Array(64).fill('');
    'rnbqkbnr'.split('').forEach((p, i) => { b[i] = p; b[56 + i] = p.toUpperCase(); b[8 + i] = 'p'; b[48 + i] = 'P'; });
    return { b, turn: 'w', cs: 'KQkq', ep: -1, half: 0, full: 1 };
  }
  function chAttacked(b, sq, by) {
    const r = Math.floor(sq / 8), c = sq % 8;
    const at = (rr2, cc) => rr2 >= 0 && rr2 < 8 && cc >= 0 && cc < 8 ? b[rr2 * 8 + cc] : null;
    const own = p => p && colorOf(p) === by;
    const pr = by === 'w' ? r + 1 : r - 1;
    for (const dc of [-1, 1]) { const p = at(pr, c + dc); if (own(p) && p.toLowerCase() === 'p') return true; }
    for (const d of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) { const p = at(r + d[0], c + d[1]); if (own(p) && p.toLowerCase() === 'n') return true; }
    for (const d of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const diag = d[0] && d[1];
      for (let k = 1; k < 8; k++) {
        const p = at(r + d[0] * k, c + d[1] * k);
        if (p === null) break;
        if (p) {
          if (own(p)) { const t = p.toLowerCase(); if (t === 'q' || (diag ? t === 'b' : t === 'r') || (k === 1 && t === 'k')) return true; }
          break;
        }
      }
    }
    return false;
  }
  function chKing(b, col) { for (let i = 0; i < 64; i++) if (b[i] === (col === 'w' ? 'K' : 'k')) return i; return -1; }
  function chInCheck(s, col) { return chAttacked(s.b, chKing(s.b, col), col === 'w' ? 'b' : 'w'); }
  function chPseudo(s) {
    const b = s.b, me = s.turn, mv = [], opp = me === 'w' ? 'b' : 'w';
    for (let i = 0; i < 64; i++) {
      const p = b[i]; if (!p || colorOf(p) !== me) continue;
      const t = p.toLowerCase(), r = Math.floor(i / 8), c = i % 8;
      const add = (to, extra) => mv.push(Object.assign({ f: i, t: to, cap: b[to] }, extra || {}));
      if (t === 'p') {
        const dir = me === 'w' ? -1 : 1, r1 = r + dir, last = me === 'w' ? 0 : 7, start = me === 'w' ? 6 : 1;
        const push = (to, extra) => { if (Math.floor(to / 8) === last) ['q', 'r', 'b', 'n'].forEach(pp => add(to, Object.assign({ pr: pp }, extra || {}))); else add(to, extra); };
        if (r1 >= 0 && r1 < 8 && !b[r1 * 8 + c]) {
          push(r1 * 8 + c);
          if (r === start && !b[(r + 2 * dir) * 8 + c]) add((r + 2 * dir) * 8 + c, { dbl: 1 });
        }
        for (const dc of [-1, 1]) {
          const cc = c + dc; if (cc < 0 || cc > 7 || r1 < 0 || r1 > 7) continue;
          const to = r1 * 8 + cc;
          if (b[to] && colorOf(b[to]) === opp) push(to);
          else if (to === s.ep) add(to, { ep: 1, cap: me === 'w' ? 'p' : 'P' });
        }
      } else if (t === 'n' || t === 'k') {
        const ds = t === 'n' ? [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] : [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
        ds.forEach(d => { const rr2 = r + d[0], cc = c + d[1]; if (rr2 < 0 || rr2 > 7 || cc < 0 || cc > 7) return; const to = rr2 * 8 + cc; if (!b[to] || colorOf(b[to]) === opp) add(to); });
        if (t === 'k') {
          const home = me === 'w' ? 60 : 4, K = me === 'w' ? 'K' : 'k', Q = me === 'w' ? 'Q' : 'q';
          if (i === home && !chAttacked(b, i, opp)) {
            if (s.cs.indexOf(K) >= 0 && !b[i + 1] && !b[i + 2] && b[i + 3] === (me === 'w' ? 'R' : 'r') && !chAttacked(b, i + 1, opp) && !chAttacked(b, i + 2, opp)) add(i + 2, { castle: 'k' });
            if (s.cs.indexOf(Q) >= 0 && !b[i - 1] && !b[i - 2] && !b[i - 3] && b[i - 4] === (me === 'w' ? 'R' : 'r') && !chAttacked(b, i - 1, opp) && !chAttacked(b, i - 2, opp)) add(i - 2, { castle: 'q' });
          }
        }
      } else {
        const ds = t === 'b' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : t === 'r' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
        ds.forEach(d => {
          for (let k = 1; k < 8; k++) {
            const rr2 = r + d[0] * k, cc = c + d[1] * k; if (rr2 < 0 || rr2 > 7 || cc < 0 || cc > 7) break;
            const to = rr2 * 8 + cc;
            if (!b[to]) add(to); else { if (colorOf(b[to]) === opp) add(to); break; }
          }
        });
      }
    }
    return mv;
  }
  function chMake(s, m) {
    const b = s.b.slice(), p = b[m.f], me = s.turn;
    b[m.t] = m.pr ? (me === 'w' ? m.pr.toUpperCase() : m.pr) : p; b[m.f] = '';
    if (m.ep) b[m.t + (me === 'w' ? 8 : -8)] = '';
    if (m.castle === 'k') { b[m.f + 1] = b[m.f + 3]; b[m.f + 3] = ''; }
    if (m.castle === 'q') { b[m.f - 1] = b[m.f - 4]; b[m.f - 4] = ''; }
    let cs = s.cs;
    const strip = ch => { cs = cs.replace(ch, ''); };
    if (p === 'K') { strip('K'); strip('Q'); } if (p === 'k') { strip('k'); strip('q'); }
    [[63, 'K'], [56, 'Q'], [7, 'k'], [0, 'q']].forEach(x => { if (m.f === x[0] || m.t === x[0]) strip(x[1]); });
    return { b, turn: me === 'w' ? 'b' : 'w', cs, ep: m.dbl ? (m.f + m.t) / 2 : -1, half: (p.toLowerCase() === 'p' || m.cap) ? 0 : s.half + 1, full: s.full + (me === 'b' ? 1 : 0) };
  }
  function chLegal(s) { return chPseudo(s).filter(m => !chInCheck(chMake(s, m), s.turn)); }
  function chEval(s) {
    let v = 0;
    for (let i = 0; i < 64; i++) {
      const p = s.b[i]; if (!p) continue;
      const t = p.toLowerCase(), w = isW(p), idx = w ? i : (7 - Math.floor(i / 8)) * 8 + i % 8;
      const pst = t === 'p' ? CH_PST_P[idx] : t === 'n' ? CH_PST_N[idx] : t === 'k' ? CH_PST_K[idx] : CH_PST_C[idx];
      v += (w ? 1 : -1) * (CH_VAL[t] + pst);
    }
    return s.turn === 'w' ? v : -v;
  }
  function chSearch(s, depth, alpha, beta, ply) {
    const moves = chLegal(s);
    if (!moves.length) return chInCheck(s, s.turn) ? -100000 + ply : 0;
    if (depth <= 0) return chEval(s);
    moves.sort((a, b) => (b.cap ? CH_VAL[b.cap.toLowerCase()] * 10 - CH_VAL[s.b[b.f].toLowerCase()] : 0) - (a.cap ? CH_VAL[a.cap.toLowerCase()] * 10 - CH_VAL[s.b[a.f].toLowerCase()] : 0) + (b.pr ? 800 : 0) - (a.pr ? 800 : 0));
    for (const m of moves) {
      const v = -chSearch(chMake(s, m), depth - 1, -beta, -alpha, ply + 1);
      if (v >= beta) return beta;
      if (v > alpha) alpha = v;
    }
    return alpha;
  }
  function chBest(s, level) {
    const moves = chLegal(s), depth = [1, 2, 3][level] || 2;
    let best = moves[0], bv = -1e9;
    moves.forEach(m => {
      let v = -chSearch(chMake(s, m), depth - 1, -1e9, 1e9, 1);
      if (level === 0) v += Math.random() * 120 - 60;
      else v += Math.random() * 6;
      if (v > bv) { bv = v; best = m; }
    });
    return best;
  }
  function chInsufficient(b) {
    const pcs = b.filter(Boolean).map(p => p.toLowerCase()).filter(p => p !== 'k');
    return !pcs.length || (pcs.length === 1 && (pcs[0] === 'b' || pcs[0] === 'n'));
  }
  // vektorske figure (ne ovise o fontovima)
  function chPiece(ctx, p, x, y, s) {
    const w = isW(p), t = p.toLowerCase();
    const X = v => x + v * s, Y = v => y + v * s;
    ctx.save();
    ctx.fillStyle = w ? '#f8fafc' : '#1f2937'; ctx.strokeStyle = w ? '#1f2937' : '#e5e7eb'; ctx.lineWidth = Math.max(1.5, s * 0.035); ctx.lineJoin = 'round';
    const path = pts => { ctx.beginPath(); ctx.moveTo(X(pts[0]), Y(pts[1])); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(X(pts[i]), Y(pts[i + 1])); ctx.closePath(); ctx.fill(); ctx.stroke(); };
    const circ = (cx, cy, r) => { ctx.beginPath(); ctx.arc(X(cx), Y(cy), r * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); };
    path([0.26, 0.84, 0.74, 0.84, 0.74, 0.76, 0.26, 0.76]);
    if (t === 'p') { path([0.36, 0.76, 0.42, 0.5, 0.58, 0.5, 0.64, 0.76]); circ(0.5, 0.38, 0.12); }
    if (t === 'r') { path([0.33, 0.76, 0.35, 0.42, 0.65, 0.42, 0.67, 0.76]); path([0.28, 0.42, 0.28, 0.24, 0.37, 0.24, 0.37, 0.31, 0.45, 0.31, 0.45, 0.24, 0.55, 0.24, 0.55, 0.31, 0.63, 0.31, 0.63, 0.24, 0.72, 0.24, 0.72, 0.42]); }
    if (t === 'n') { path([0.32, 0.76, 0.36, 0.58, 0.24, 0.5, 0.28, 0.4, 0.44, 0.28, 0.46, 0.17, 0.54, 0.26, 0.66, 0.34, 0.72, 0.52, 0.68, 0.76]); ctx.fillStyle = w ? '#1f2937' : '#e5e7eb'; ctx.beginPath(); ctx.arc(X(0.47), Y(0.36), s * 0.03, 0, Math.PI * 2); ctx.fill(); }
    if (t === 'b') { path([0.36, 0.76, 0.34, 0.56, 0.42, 0.36, 0.5, 0.27, 0.58, 0.36, 0.66, 0.56, 0.64, 0.76]); circ(0.5, 0.21, 0.05); ctx.beginPath(); ctx.moveTo(X(0.56), Y(0.42)); ctx.lineTo(X(0.47), Y(0.53)); ctx.stroke(); }
    if (t === 'q') { path([0.32, 0.76, 0.24, 0.32, 0.38, 0.52, 0.44, 0.26, 0.5, 0.5, 0.56, 0.26, 0.62, 0.52, 0.76, 0.32, 0.68, 0.76]); [[0.24, 0.29], [0.44, 0.23], [0.56, 0.23], [0.76, 0.29]].forEach(c => circ(c[0], c[1], 0.04)); }
    if (t === 'k') { path([0.32, 0.76, 0.28, 0.5, 0.4, 0.42, 0.6, 0.42, 0.72, 0.5, 0.68, 0.76]); path([0.46, 0.42, 0.46, 0.3, 0.4, 0.3, 0.4, 0.23, 0.46, 0.23, 0.46, 0.15, 0.54, 0.15, 0.54, 0.23, 0.6, 0.23, 0.6, 0.3, 0.54, 0.3, 0.54, 0.42]); }
    ctx.restore();
  }
  const CH_S = 66, CH_O = 28, CH_W = CH_O * 2 + CH_S * 8;
  function chessDraw(ctx, M) {
    const fl = M.flip, S = CH_S, O = CH_O;
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, CH_W, CH_W);
    const pos = sq => { const r = Math.floor(sq / 8), c = sq % 8; return fl ? [O + (7 - c) * S, O + (7 - r) * S] : [O + c * S, O + r * S]; };
    for (let sq = 0; sq < 64; sq++) {
      const r = Math.floor(sq / 8), c = sq % 8, xy = pos(sq);
      ctx.fillStyle = (r + c) % 2 ? '#7c9a6d' : '#eeeed2'; ctx.fillRect(xy[0], xy[1], S, S);
      if (M.last && (M.last[0] === sq || M.last[1] === sq)) { ctx.fillStyle = 'rgba(250,204,21,.45)'; ctx.fillRect(xy[0], xy[1], S, S); }
      if (M.sel === sq) { ctx.fillStyle = 'rgba(59,130,246,.45)'; ctx.fillRect(xy[0], xy[1], S, S); }
      if (M.check === sq) { const g2 = ctx.createRadialGradient(xy[0] + S / 2, xy[1] + S / 2, 4, xy[0] + S / 2, xy[1] + S / 2, S * 0.7); g2.addColorStop(0, 'rgba(239,68,68,.9)'); g2.addColorStop(1, 'rgba(239,68,68,0)'); ctx.fillStyle = g2; ctx.fillRect(xy[0], xy[1], S, S); }
    }
    for (let k = 0; k < 8; k++) {
      text(ctx, 'abcdefgh'[fl ? 7 - k : k], O + k * S + S / 2, O + 8 * S + 14, 13, theme.muted, 'center', 700);
      text(ctx, String(fl ? k + 1 : 8 - k), O / 2, O + k * S + S / 2, 13, theme.muted, 'center', 700);
    }
    for (let sq = 0; sq < 64; sq++) if (M.b[sq]) { const xy = pos(sq); chPiece(ctx, M.b[sq], xy[0], xy[1], S); }
    (M.targets || []).forEach(sq => {
      const xy = pos(sq);
      ctx.beginPath();
      if (M.b[sq]) { ctx.arc(xy[0] + S / 2, xy[1] + S / 2, S * 0.46, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(30,41,59,.55)'; ctx.lineWidth = 5; ctx.stroke(); }
      else { ctx.arc(xy[0] + S / 2, xy[1] + S / 2, S * 0.15, 0, Math.PI * 2); ctx.fillStyle = 'rgba(30,41,59,.45)'; ctx.fill(); }
    });
    if (M.cursor) {
      const x = O + M.cursor[0] * S, y = O + M.cursor[1] * S;
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 5; ctx.strokeRect(x + 2.5, y + 2.5, S - 5, S - 5);
    }
  }
  const CH_LEVELS = [[0, 'Računalo: lako'], [1, 'Računalo: srednje'], [2, 'Računalo: teško']];

  GAMES.push({
    viewSize: () => [CH_W, CH_W],
    viewDraw(ctx, inf, st, me) {
      const fl = me === 1, ok = st.turn === me && st.cu ? st.cu.split(',').filter(Boolean).map(Number).map(c => inf.fl ? 63 - c : c) : [];
      chessDraw(ctx, { b: inf.b.split('').map(c => c === '.' ? '' : c), flip: fl, last: inf.l, sel: inf.s, check: inf.c, targets: inf.s >= 0 ? ok.filter(x => x !== inf.s && colorOf(inf.b[x] === '.' ? '' : inf.b[x]) !== (me === 0 ? 'w' : 'b')) : [] });
    },
    viewCell(lx, ly, st, me) {
      const c = Math.floor((lx - CH_O) / CH_S), r = Math.floor((ly - CH_O) / CH_S);
      if (c < 0 || c > 7 || r < 0 || r > 7) return -1;
      const sq = me === 1 ? (7 - r) * 8 + (7 - c) : r * 8 + c;
      return st.i && st.i.fl ? 63 - sq : sq;
    },
    ctrlInfo(inf, me) {
      const box = h('div', 'g-ctrl-card g-ctrl-info');
      box.append(h('div', 'g-ctrl-sub', 'Igraš ' + (me === 0 ? 'bijelima' : 'crnima') + ' · potez ' + inf.n));
      if (inf.h) { const p = h('p'); p.textContent = inf.h; box.append(p); }
      return box;
    },
    id: 'sah', name: 'Šah', desc: 'Klasični šah za dvoje ili protiv računala, s tri razine težine.', W: CH_W, H: CH_W,
    board: true, wins: true, noOff: true,
    intro: 'Puna pravila: rokada, en passant, promocija, šah-mat i pat. Remi i kod nedovoljno materijala, nakon 50 poteza bez uzimanja i ponavljanja pozicije.',
    help: 'Strelice biraju polje · OK odabire figuru pa cilj · B / X odustaje · dodir na polje',
    seats: [{ label: 'Bijeli', color: '#f8fafc', name: 'Igrač 1', type: 'human' }, { label: 'Crni', color: '#1f2937', name: 'Igrač 2', type: 'cpu' }],
    options: { label: 'Težina', values: CH_LEVELS },
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu'), level = cfg.opt != null ? cfg.opt : 1;
      const localHuman = i => cfg.seats[i].type === 'human';
      const flip = !localHuman(0) && localHuman(1);
      let s = chInit(), legal = chLegal(s), sel = -1, phase = 'select', promo = null, last = null, msg = '', cpuT = 0.8, over = false, hist = {}, myLast = { w: 52, b: 12 };
      const key = st2 => st2.b.join(',') + st2.turn + st2.cs + st2.ep;
      hist[key(s)] = 1;
      const side = () => s.turn === 'w' ? 0 : 1;
      const v2s = (x, y) => flip ? (7 - y) * 8 + (7 - x) : y * 8 + x;      // polje kursora -> polje ploče
      function apply(m) {
        const p = s.b[m.f];
        msg = names[side()] + ': ' + CH_NAMES[p.toLowerCase()] + ' ' + sqName(m.f) + (m.cap ? '×' : '–') + sqName(m.t) + (m.castle ? (m.castle === 'k' ? ' (mala rokada)' : ' (velika rokada)') : '') + (m.pr ? ' = ' + CH_NAMES[m.pr] : '');
        myLast[s.turn] = m.t;
        s = chMake(s, m); last = [m.f, m.t]; sel = -1; phase = 'select'; promo = null;
        g.fx(m.cap ? 'hit' : 'move');
        legal = chLegal(s);
        const k = key(s); hist[k] = (hist[k] || 0) + 1;
        const chk = chInCheck(s, s.turn);
        if (!legal.length) {
          over = true;
          if (chk) { const w = s.turn === 'w' ? 1 : 0; return g.finish({ name: names[w], human: !cpu[w], text: 'Šah-mat! ' + names[w] + ' (' + (w ? 'crni' : 'bijeli') + ') pobjeđuje u ' + s.full + '. potezu.' }); }
          return g.finish({ draw: true, title: 'Remi – pat', text: 'Igrač na potezu nema dopuštenih poteza, a nije u šahu.' });
        }
        if (chInsufficient(s.b)) { over = true; return g.finish({ draw: true, title: 'Remi', text: 'Nema dovoljno figura za mat.' }); }
        if (s.half >= 100) { over = true; return g.finish({ draw: true, title: 'Remi', text: '50 poteza bez uzimanja i pomaka pješaka.' }); }
        if (hist[k] >= 3) { over = true; return g.finish({ draw: true, title: 'Remi', text: 'Ista pozicija ponovila se tri puta.' }); }
        if (chk) msg += ' · Šah!';
        cpuT = 0.6;
      }
      function pick(x, y) {
        const sq = v2s(x, y);
        if (phase === 'select' || (phase === 'target' && colorOf(s.b[sq]) === s.turn)) {
          if (legal.some(m => m.f === sq)) { sel = sq; phase = 'target'; g.fx('move'); }
          return;
        }
        if (phase === 'target') {
          const ms = legal.filter(m => m.f === sel && m.t === sq);
          if (!ms.length) return;
          if (ms.length > 1) { promo = ms; phase = 'promo'; return; }
          apply(ms[0]);
        }
      }
      const cursor = () => ({
        w: 8, h: 8,
        ok: (x, y) => { const sq = v2s(x, y); return (colorOf(s.b[sq]) === s.turn && legal.some(m => m.f === sq)) || (phase === 'target' && legal.some(m => m.f === sel && m.t === sq)); },
        pick, cancel: () => { sel = -1; phase = 'select'; }, hit: (lx, ly) => [Math.floor((lx - CH_O) / CH_S), Math.floor((ly - CH_O) / CH_S)],
        pos: phase === 'select' ? (q => flip ? [7 - q % 8, 7 - Math.floor(q / 8)] : [q % 8, Math.floor(q / 8)])(colorOf(s.b[myLast[s.turn]]) === s.turn ? myLast[s.turn] : chKing(s.b, s.turn)) : null
      });
      return {
        info() {
          return { b: s.b.map(c => c || '.').join(''), l: last, s: sel, c: chInCheck(s, s.turn) ? chKing(s.b, s.turn) : -1, fl: flip ? 1 : 0, n: s.full, h: msg };
        },
        update(dt) {
          if (over) return;
          const i = side(), who = names[i] + ' (' + (i ? 'crni' : 'bijeli') + ')';
          if (cpu[i]) {
            g.actions([], who + ' razmišlja…' + (msg ? ' · ' + msg : ''), i);
            cpuT -= dt;
            if (cpuT <= 0) { cpuT = 1e9; setTimeout(() => { if (!over) apply(chBest(s, level)); }, 30); }
            return;
          }
          if (phase === 'promo') {
            return g.actions(promo.map(m => ({ label: 'Promocija: ' + CH_NAMES[m.pr], fn: () => apply(m) })).concat([{ label: 'Natrag', fn: () => { phase = 'target'; promo = null; } }]), who + ' · odaberi figuru za promociju', i);
          }
          const st2 = (phase === 'target' ? who + ' · odaberi cilj za ' + CH_NAMES[s.b[sel].toLowerCase()] + ' ' + sqName(sel) : 'Na potezu: ' + who) + (msg ? ' · ' + msg : '');
          g.actions(phase === 'target' ? [{ label: 'Natrag', fn: () => { sel = -1; phase = 'select'; } }] : [], st2, i, cursor());
        },
        draw(ctx) {
          const c = g.cursor();
          chessDraw(ctx, { b: s.b, flip, last, sel, check: chInCheck(s, s.turn) ? chKing(s.b, s.turn) : -1, cursor: c, targets: phase === 'target' ? legal.filter(m => m.f === sel).map(m => m.t) : [] });
        }
      };
    }
  });

  // ---------------- 9. Potapanje brodova ----------------
  const SH_FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
  const SH_C = 36, SH_GX = [64, 556], SH_GY = 92, SH_W = 1000, SH_H = 520;
  function shPlace() {
    for (let tries = 0; tries < 500; tries++) {
      const occ = Array(100).fill(-1), ships = [];
      let ok = true;
      for (let k = 0; k < SH_FLEET.length && ok; k++) {
        const n = SH_FLEET[k];
        let placed = false;
        for (let a = 0; a < 200 && !placed; a++) {
          const hor = Math.random() < 0.5, x = rnd(hor ? 11 - n : 10), y = rnd(hor ? 10 : 11 - n);
          const cells = []; for (let j = 0; j < n; j++) cells.push((y + (hor ? 0 : j)) * 10 + x + (hor ? j : 0));
          const free = cells.every(c => { const cx = c % 10, cy = Math.floor(c / 10); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = cx + dx, yy = cy + dy; if (xx >= 0 && xx < 10 && yy >= 0 && yy < 10 && occ[yy * 10 + xx] >= 0) return false; } return true; });
          if (free) { cells.forEach(c => { occ[c] = k; }); ships.push({ cells, hits: 0 }); placed = true; }
        }
        ok = placed;
      }
      if (ok) return { occ, ships };
    }
    return null;
  }
  const shAround = c => { const out = [], cx = c % 10, cy = Math.floor(c / 10); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = cx + dx, yy = cy + dy; if ((dx || dy) && xx >= 0 && xx < 10 && yy >= 0 && yy < 10) out.push(yy * 10 + xx); } return out; };
  // shots: 0 ništa, 1 promašaj, 2 pogodak, 3 potopljen
  function shGrid(ctx, x0, y0, C, shots, occ, showShips, title, color, active, cursor) {
    text(ctx, title, x0 + C * 5, y0 - 46, 17, theme.fg, 'center', 800);
    ctx.fillStyle = color; ctx.globalAlpha = 0.9; rr(ctx, x0 + C * 5 - 60, y0 - 30, 120, 4, 2); ctx.fill(); ctx.globalAlpha = 1;
    for (let k = 0; k < 10; k++) {
      text(ctx, 'ABCDEFGHIJ'[k], x0 + k * C + C / 2, y0 - 12, 12, theme.muted, 'center', 700);
      text(ctx, String(k + 1), x0 - 14, y0 + k * C + C / 2, 12, theme.muted, 'center', 700);
    }
    ctx.fillStyle = active ? 'rgba(56,189,248,.18)' : 'rgba(56,189,248,.10)'; rr(ctx, x0 - 3, y0 - 3, C * 10 + 6, C * 10 + 6, 8); ctx.fill();
    for (let c = 0; c < 100; c++) {
      const x = x0 + (c % 10) * C, y = y0 + Math.floor(c / 10) * C, sh = shots[c];
      ctx.strokeStyle = 'rgba(56,189,248,.28)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, C - 1, C - 1);
      if (occ && occ[c] >= 0 && (showShips || sh === 3)) { ctx.fillStyle = sh === 3 ? '#475569' : '#94a3b8'; rr(ctx, x + 3, y + 3, C - 6, C - 6, 6); ctx.fill(); }
      if (sh === 1) { ctx.fillStyle = 'rgba(148,163,184,.7)'; ctx.beginPath(); ctx.arc(x + C / 2, y + C / 2, 4, 0, Math.PI * 2); ctx.fill(); }
      if (sh === 2 || sh === 3) {
        ctx.strokeStyle = sh === 3 ? '#ef4444' : '#f97316'; ctx.lineWidth = 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x + 9, y + 9); ctx.lineTo(x + C - 9, y + C - 9); ctx.moveTo(x + C - 9, y + 9); ctx.lineTo(x + 9, y + C - 9); ctx.stroke();
      }
    }
    if (cursor) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 4; ctx.strokeRect(x0 + cursor[0] * C + 2, y0 + cursor[1] * C + 2, C - 4, C - 4); }
  }
  const SH_COL = ['#ef4444', '#3b82f6'];

  GAMES.push({
    viewSize: () => [420, 870],
    viewDraw(ctx, inf, st, me) {
      ctx.fillStyle = theme.card; ctx.fillRect(0, 0, 420, 870);
      const op = 1 - me, C = 36;
      const myTurn = st.turn === me && st.cu;
      if (inf.ph === 'place') {
        shGrid(ctx, 32, 92, C, Array(100).fill(0), inf.o[me] ? inf.o[me].split('').map(c => c === '.' ? -1 : +c) : null, true, 'Tvoja flota', SH_COL[me], true, null);
        return;
      }
      shGrid(ctx, 32, 92, C, inf.sh[op].split('').map(Number), inf.o[op] ? inf.o[op].split('').map(c => c === '.' ? -1 : +c) : null, false, 'Gađaj: ' + ((st.seats[op] && st.seats[op].n) || ''), SH_COL[op], myTurn, null);
      shGrid(ctx, 32, 92 + 432, C, inf.sh[me].split('').map(Number), inf.o[me] ? inf.o[me].split('').map(c => c === '.' ? -1 : +c) : null, true, 'Tvoja flota', SH_COL[me], false, null);
    },
    viewCell(lx, ly, st) {
      const c = Math.floor((lx - 32) / 36), r = Math.floor((ly - 92) / 36);
      return c >= 0 && c < 10 && r >= 0 && r < 10 ? r * 10 + c : -1;
    },
    ctrlInfo(inf, me) {
      const box = h('div', 'g-ctrl-card g-ctrl-msg');
      box.textContent = inf.m || '';
      return box;
    },
    id: 'brodovi', name: 'Potapanje brodova', desc: 'Pronađi i potopi protivničku flotu prije nego on tvoju.', W: SH_W, H: SH_H,
    board: true, wins: true, noOff: true,
    intro: 'Svaki igrač ima 10 brodova: jedan od 4 polja, dva od 3, tri od 2 i četiri od 1 polja. Brodovi se ne dodiruju. Pogodak daje još jedan hitac, a oko potopljenog broda voda se sama označi.',
    help: 'Strelice biraju polje na protivničkoj ploči · OK puca · dodir na polje',
    seats: [{ label: 'Crveni', color: SH_COL[0], name: 'Igrač 1', type: 'human' }, { label: 'Plavi', color: SH_COL[1], name: 'Igrač 2', type: 'cpu' }],
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu');
      const kind = i => g.seatKind(i);
      const fl = [shPlace(), shPlace()], shots = [Array(100).fill(0), Array(100).fill(0)];   // shots[i] = hici primljeni na ploči igrača i
      let phase = 'place', placer = 0, revealed = false, turn = 0, msg = 'Rasporedite flote.', cpuT = 0.7, over = false, wait = 0, lastShot = [-1, -1];
      const localHumans = () => [0, 1].filter(i => kind(i) === 'human');
      const showFleet = i => kind(i) === 'human' && localHumans().length === 1;   // flota se vidi na TV-u samo kad je jedan čovjek na TV-u
      function nextPlacer() {
        while (placer < 2 && cpu[placer]) placer++;
        revealed = false;
        if (placer >= 2) { phase = 'play'; msg = names[0] + ' puca prvi.'; cpuT = 0.8; }
      }
      nextPlacer();
      function fire(i, c) {
        const op = 1 - i, F = fl[op], S = shots[op];
        if (S[c]) return;
        lastShot = [op, c];
        const k = F.occ[c];
        if (k < 0) { S[c] = 1; msg = names[i] + ' gađa ' + 'ABCDEFGHIJ'[c % 10] + (Math.floor(c / 10) + 1) + ' – promašaj.'; g.fx('wall'); wait = 0.9; return; }
        S[c] = 2; const sp = F.ships[k]; sp.hits++;
        if (sp.hits === sp.cells.length) {
          sp.cells.forEach(x => { S[x] = 3; shAround(x).forEach(y => { if (!S[y]) S[y] = 1; }); });
          msg = names[i] + ' potapa brod od ' + sp.cells.length + (sp.cells.length === 1 ? ' polja!' : ' polja!'); g.fx('boom');
          if (F.ships.every(x => x.hits === x.cells.length)) { over = true; return g.finish({ name: names[i], human: !cpu[i], text: names[i] + ' je potopio cijelu protivničku flotu.' }); }
        } else { msg = names[i] + ' pogađa ' + 'ABCDEFGHIJ'[c % 10] + (Math.floor(c / 10) + 1) + '! Puca ponovno.'; g.fx('hit'); }
        cpuT = 0.7;
      }
      function cpuShot(i) {
        const S = shots[1 - i];
        const hits = []; for (let c = 0; c < 100; c++) if (S[c] === 2) hits.push(c);
        let cand = [];
        if (hits.length) {
          const line = hits.length > 1 ? (Math.floor(hits[0] / 10) === Math.floor(hits[1] / 10) ? 'h' : 'v') : '';
          hits.forEach(c => { const x = c % 10, y = Math.floor(c / 10); [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(d => { if (line === 'h' && d[1]) return; if (line === 'v' && d[0]) return; const xx = x + d[0], yy = y + d[1]; if (xx >= 0 && xx < 10 && yy >= 0 && yy < 10 && !S[yy * 10 + xx]) cand.push(yy * 10 + xx); }); });
        }
        if (!cand.length) { for (let c = 0; c < 100; c++) if (!S[c] && ((c % 10) + Math.floor(c / 10)) % 2 === 0) cand.push(c); }
        if (!cand.length) { for (let c = 0; c < 100; c++) if (!S[c]) cand.push(c); }
        fire(i, cand[rnd(cand.length)]);
      }
      return {
        info() {
          const o = [0, 1].map(i => fl[i].occ.map((k, c) => k < 0 ? '.' : (fl[i].ships[k].hits === fl[i].ships[k].cells.length ? '3' : '1')).join(''));
          return { ph: phase === 'place' ? 'place' : 'play', sh: shots.map(x => x.join('')), o, m: msg };
        },
        update(dt) {
          if (over) return;
          if (phase === 'place') {
            const i = placer, who = names[i];
            if (kind(i) === 'human' && localHumans().length > 1 && !revealed) return g.actions([{ label: 'Prikaži moju flotu', fn: () => { revealed = true; }, primary: true }], who + ' raspoređuje flotu – ostali neka ne gledaju!', i);
            return g.actions([{ label: 'Promiješaj raspored', fn: () => { fl[i] = shPlace(); g.fx('move'); } }, { label: 'Potvrdi flotu', fn: () => { placer++; nextPlacer(); }, primary: true }], who + ' · rasporedi brodove (nasumični raspored)', i);
          }
          if (wait > 0) { wait -= dt; if (wait <= 0) { turn = 1 - turn; cpuT = 0.8; } return g.actions([], msg, turn); }
          const i = turn, who = names[i];
          if (cpu[i]) { g.actions([], who + ' cilja…' + (msg ? ' · ' + msg : ''), i); cpuT -= dt; if (cpuT <= 0) cpuShot(i); return; }
          const S = shots[1 - i];
          g.actions([], 'Na redu: ' + who + ' · ' + msg, i, {
            w: 10, h: 10, ok: (x, y) => !S[y * 10 + x], pick: (x, y) => fire(i, y * 10 + x),
            hit: (lx, ly) => [Math.floor((lx - SH_GX[1 - i]) / SH_C), Math.floor((ly - SH_GY) / SH_C)]
          });
        },
        draw(ctx) {
          ctx.fillStyle = theme.card; ctx.fillRect(0, 0, SH_W, SH_H);
          const cur = g.cursor();
          if (phase === 'place') {
            const i = placer, vis = kind(i) === 'human' && (localHumans().length === 1 || revealed);
            shGrid(ctx, 300, SH_GY, SH_C + 4, Array(100).fill(0), vis ? fl[i].occ : null, vis, names[i] + ' – flota', SH_COL[i], true, null);
            if (!vis) text(ctx, kind(i) === 'remote' ? '📱 raspoređuje na mobitelu…' : 'Flota je skrivena', 300 + (SH_C + 4) * 5, SH_GY + (SH_C + 4) * 5, 20, theme.fg, 'center', 700);
            return;
          }
          [0, 1].forEach(b => {
            const shooterTurn = turn === 1 - b && !over;
            shGrid(ctx, SH_GX[b], SH_GY, SH_C, shots[b], fl[b].occ, showFleet(b), 'Flota: ' + names[b], SH_COL[b], shooterTurn, shooterTurn && cur ? cur : null);
            const left = fl[b].ships.filter(x => x.hits < x.cells.length).length;
            text(ctx, 'Preostalo brodova: ' + left + ' / 10', SH_GX[b] + SH_C * 5, SH_GY + SH_C * 10 + 22, 13, theme.muted, 'center', 600);
          });
          if (lastShot[1] >= 0) { const b = lastShot[0], c = lastShot[1]; ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.strokeRect(SH_GX[b] + (c % 10) * SH_C + 1, SH_GY + Math.floor(c / 10) * SH_C + 1, SH_C - 2, SH_C - 2); }
        }
      };
    }
  });

  // ---------------- 10. Jamb ----------------
  const JB_ROWS = ['1', '2', '3', '4', '5', '6', 'Max', 'Min', 'Kenta', 'Triling', 'Ful', 'Poker', 'Jamb'];
  const JB_COLS = ['Dolje', 'Gore', 'Slobodno', 'Najava'];
  const JB_MODES = [[[0, 2], 'Kratka – Dolje i Slobodno'], [[0, 1, 2, 3], 'Puna – Dolje, Gore, Slobodno, Najava']];
  const JB_MAXP = [5, 10, 15, 20, 25, 30, 30, 30, 66, 28, 58, 64, 80];
  const JB_PCOL = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  function jbScore(row, d, rollNo) {
    const cnt = [0, 0, 0, 0, 0, 0, 0]; d.forEach(v => cnt[v]++);
    const sum = d.reduce((a, b) => a + b, 0);
    if (row < 6) return cnt[row + 1] * (row + 1);
    if (row === 6 || row === 7) return sum;
    if (row === 8) { const s = cnt.slice(1).map(x => x > 0 ? 1 : 0).join(''); return (s.indexOf('11111') >= 0) ? [66, 56, 46][rollNo - 1] || 46 : 0; }
    let best = 0;
    for (let v = 6; v >= 1; v--) {
      if (row === 9 && cnt[v] >= 3) best = Math.max(best, 3 * v + 10);
      if (row === 11 && cnt[v] >= 4) best = Math.max(best, 4 * v + 40);
      if (row === 12 && cnt[v] >= 5) best = Math.max(best, 5 * v + 50);
    }
    if (row === 10) { const c = cnt.slice(1); if ((c.indexOf(3) >= 0 && c.indexOf(2) >= 0) || c.indexOf(5) >= 0) best = sum + 30; }
    return best;
  }
  // zbrojevi jednog stupca: [gornji (+30 bonus ako >= 60), srednji (max−min)×jedinice, donji]
  function jbSums(col) {
    const up = col.slice(0, 6).reduce((a, v) => a + (v || 0), 0);
    const mid = (col[6] != null && col[7] != null && col[0] != null) ? Math.max(0, col[6] - col[7]) * col[0] : 0;
    const low = col.slice(8).reduce((a, v) => a + (v || 0), 0);
    return [up + (up >= 60 ? 30 : 0), mid, low];
  }
  const jbTotal = sheet => sheet.reduce((a, col) => a + (col ? jbSums(col).reduce((x, y) => x + y, 0) : 0), 0);
  const JB_SX = 410, JB_SY = 64, JB_RH = 30, JB_CW = 104, JB_LW = 92;
  function jambDraw(ctx, M, W, H, compact) {
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, W, H);
    const cols = M.cols, sheet = M.sheet, x0 = compact ? 12 : JB_SX, y0 = compact ? 150 : JB_SY, cw = compact ? Math.min(86, (W - 24 - 76) / cols.length) : JB_CW, lw = compact ? 76 : JB_LW;
    // kocke
    const ds = compact ? 58 : 64, dx0 = compact ? (W - 5 * (ds + 10) + 10) / 2 : 40, dy0 = compact ? 18 : 92;
    M.dice.forEach((v, k) => {
      const x = compact ? dx0 + k * (ds + 10) : dx0 + (k % 3) * (ds + 18), y = compact ? dy0 : dy0 + Math.floor(k / 3) * (ds + 34);
      if (M.hold[k]) { ctx.fillStyle = theme.accent; rr(ctx, x - 4, y - 4, ds + 8, ds + 8, 14); ctx.fill(); }
      if (v) die(ctx, x, y, ds, v, '#fff', '#111827'); else { ctx.fillStyle = 'rgba(127,127,127,.18)'; rr(ctx, x, y, ds, ds, 12); ctx.fill(); }
      text(ctx, M.hold[k] ? 'zadržano' : String(k + 1), x + ds / 2, y + ds + 14, 11, M.hold[k] ? theme.accent : theme.muted, 'center', 700);
    });
    if (!compact) {
      text(ctx, M.rolls ? 'Bacanje ' + M.rolls + ' / 3' : 'Baci kocke', 40 + (64 * 3 + 36) / 2, 60, 15, theme.fg, 'center', 700);
      if (M.ann != null) text(ctx, 'Najava: ' + JB_ROWS[M.ann], 40 + (64 * 3 + 36) / 2, 300, 15, theme.accent, 'center', 800);
      // igrači
      let y = 360;
      text(ctx, 'Igrači', 40, y, 13, theme.muted, 'left', 700); y += 26;
      M.players.forEach((p, k) => {
        const on = k === M.cur;
        if (on) { ctx.fillStyle = 'rgba(127,127,127,.14)'; rr(ctx, 30, y - 15, 320, 30, 9); ctx.fill(); }
        ctx.beginPath(); ctx.arc(46, y, 7, 0, Math.PI * 2); ctx.fillStyle = JB_PCOL[p.seat]; ctx.fill();
        text(ctx, p.name.slice(0, 16), 62, y, 14, theme.fg, 'left', on ? 800 : 600);
        text(ctx, String(p.total), 340, y, 15, theme.fg, 'right', 800);
        y += 34;
      });
    } else if (M.ann != null) text(ctx, 'Najava: ' + JB_ROWS[M.ann], W / 2, 118, 14, theme.accent, 'center', 800);
    // listić
    text(ctx, M.title, x0, y0 - 30, compact ? 14 : 16, theme.fg, 'left', 800);
    cols.forEach((c, j) => text(ctx, JB_COLS[c], x0 + lw + j * cw + cw / 2, y0 - 8, 12, theme.muted, 'center', 700));
    const rowY = r => y0 + r * JB_RH + (r >= 6 ? JB_RH : 0) + (r >= 8 ? JB_RH : 0);
    JB_ROWS.forEach((name, r) => {
      const y = rowY(r);
      ctx.fillStyle = r % 2 ? 'rgba(127,127,127,.05)' : 'rgba(127,127,127,.1)'; ctx.fillRect(x0, y, lw + cols.length * cw, JB_RH);
      text(ctx, name, x0 + 8, y + JB_RH / 2, 13, theme.fg, 'left', 650);
      cols.forEach((c, j) => {
        const v = sheet[c][r], cx = x0 + lw + j * cw;
        const okc = M.ok && M.ok.indexOf(r * 4 + c) >= 0;
        if (okc) { ctx.fillStyle = 'rgba(34,197,94,.18)'; ctx.fillRect(cx + 1, y + 1, cw - 2, JB_RH - 2); if (M.preview) text(ctx, String(M.preview[r]), cx + cw / 2, y + JB_RH / 2, 13, '#16a34a', 'center', 700); }
        if (M.ann === r && c === 3) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 2; ctx.strokeRect(cx + 2, y + 2, cw - 4, JB_RH - 4); }
        if (v != null) text(ctx, String(v), cx + cw / 2, y + JB_RH / 2, 14, theme.fg, 'center', 800);
        ctx.strokeStyle = 'rgba(127,127,127,.2)'; ctx.lineWidth = 1; ctx.strokeRect(cx + 0.5, y + 0.5, cw - 1, JB_RH - 1);
      });
    });
    [[6, 'Σ'], [8, 'Σ'], [13, 'Σ']].forEach((s2, k) => {
      const y = k === 0 ? rowY(5) + JB_RH : k === 1 ? rowY(7) + JB_RH : rowY(12) + JB_RH;
      ctx.fillStyle = 'rgba(127,127,127,.16)'; ctx.fillRect(x0, y, lw + cols.length * cw, JB_RH);
      text(ctx, ['Zbroj 1–6', 'Max−Min', 'Zbroj dolje'][k], x0 + 8, y + JB_RH / 2, 12, theme.muted, 'left', 700);
      cols.forEach((c, j) => text(ctx, String(jbSums(sheet[c])[k]), x0 + lw + j * cw + cw / 2, y + JB_RH / 2, 13, theme.fg, 'center', 800));
    });
    const ty = rowY(12) + JB_RH * 2 + 8;
    text(ctx, 'Ukupno: ' + jbTotal(sheet), x0 + lw + cols.length * cw, ty + 6, 17, theme.accent, 'right', 800);
    if (M.cursor) { const r = M.cursor[1], j = cols.indexOf(M.cursor[0]); if (j >= 0) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 3; ctx.strokeRect(x0 + lw + j * cw + 2, rowY(r) + 2, cw - 4, JB_RH - 4); } }
  }

  GAMES.push({
    viewSize: (st) => [420, 760],
    viewDraw(ctx, inf, st, me) {
      const p = inf.p.filter(x => x.seat === me)[0] || inf.p[0];
      const mine = inf.p[inf.c] && inf.p[inf.c].seat === me;
      jambDraw(ctx, { cols: inf.cols, sheet: p.sheet, dice: mine ? inf.d : [0, 0, 0, 0, 0], hold: mine ? inf.hd : [], rolls: inf.r, ann: mine ? inf.a : null, players: [], cur: -1, title: 'Tvoj listić · ' + jbTotal(p.sheet) + ' bodova', ok: mine && st.cu ? st.cu.split(',').filter(Boolean).map(Number) : null, preview: mine ? inf.pv : null }, 420, 760, true);
    },
    viewCell(lx, ly, st) {
      const inf = st.i, cols = inf.cols, cw = Math.min(86, (420 - 24 - 76) / cols.length);
      const j = Math.floor((lx - 12 - 76) / cw);
      if (j < 0 || j >= cols.length) return -1;
      for (let r = 0; r < 13; r++) { const y = 150 + r * JB_RH + (r >= 6 ? JB_RH : 0) + (r >= 8 ? JB_RH : 0); if (ly >= y && ly < y + JB_RH) return r * 4 + cols[j]; }
      return -1;
    },
    ctrlInfo(inf, me) {
      const box = h('div', 'g-ctrl-card g-ctrl-info');
      inf.p.forEach(p => { const r2 = h('div', 'g-ctrl-prop'); const sw = h('i'); sw.style.background = JB_PCOL[p.seat]; const n = h('span'); n.textContent = p.name + (p.seat === me ? ' (ti)' : ''); const sc = h('small'); sc.textContent = jbTotal(p.sheet); r2.append(sw, n, sc); box.append(r2); });
      return box;
    },
    id: 'jamb', name: 'Jamb', desc: 'Kockarska igra s listićem: 5 kocaka, 3 bacanja, sam ili s društvom.', W: 1000, H: 610,
    board: true, scored: true, minPlayers: 1,
    intro: 'Bacaš 5 kocaka do 3 puta i biraš koje zadržavaš. Stupac Dolje puniš odozgo, Gore odozdo, Slobodno bilo kojim redom, a Najavu najaviš nakon prvog bacanja. Kenta vrijedi 66/56/46, triling 3×+10, ful zbroj+30, poker 4×+40, jamb 5×+50, a 60+ u gornjem dijelu donosi +30.',
    help: 'Gumbi bacaju i zadržavaju kocke · Upiši: strelicama odaberi polje, OK upisuje',
    seats: JB_PCOL.map((c, i) => ({ label: ['Crveni', 'Plavi', 'Zeleni', 'Žuti'][i], color: c, name: 'Igrač ' + (i + 1), type: ['human', 'cpu', 'off', 'off'][i] })),
    options: { label: 'Listić', values: JB_MODES, def: 0 },
    create(g, cfg) {
      const cols = JB_MODES[cfg.opt != null && cfg.opt < JB_MODES.length ? cfg.opt : 0][0];
      const pl = cfg.seats.map((x, i) => x.type === 'off' ? null : { seat: i, name: x.name, cpu: x.type === 'cpu', sheet: [0, 1, 2, 3].map(c => cols.indexOf(c) >= 0 ? Array(13).fill(null) : null) }).filter(Boolean);
      let cur = 0, dice = [0, 0, 0, 0, 0], hold = [false, false, false, false, false], rolls = 0, ann = null, phase = 'dice', msg = 'Prvi baca ' + pl[0].name + '.', cpuT = 0.8, over = false;
      const P = () => pl[cur];
      const nextDown = sh => sh.indexOf(null), nextUp = sh => sh.lastIndexOf(null);
      function valid(p) {
        const out = [];
        cols.forEach(c => {
          const sh = p.sheet[c];
          if (ann != null) { if (c === 3 && sh[ann] == null) out.push(ann * 4 + 3); return; }
          if (c === 0) { const r = nextDown(sh); if (r >= 0) out.push(r * 4); }
          if (c === 1) { const r = nextUp(sh); if (r >= 0) out.push(r * 4 + 1); }
          if (c === 2) sh.forEach((v, r) => { if (v == null) out.push(r * 4 + 2); });
          if (c === 3 && rolls === 1) sh.forEach((v, r) => { if (v == null) out.push(r * 4 + 3); });
        });
        if (!out.length && rolls >= 1 && (rolls === 3 || !onlyNajava(p))) cols.forEach(c => p.sheet[c].forEach((v, r) => { if (v == null) out.push(r * 4 + c); }));   // pričuva: precrtaj bilo koje prazno polje
        return out;
      }
      const onlyNajava = p => cols.every(c => c === 3 || p.sheet[c].every(v => v != null)) && cols.indexOf(3) >= 0 && p.sheet[3].some(v => v == null);
      const mustAnnounce = p => ann == null && onlyNajava(p);
      const filledAll = p => cols.every(c => p.sheet[c].every(v => v != null));
      function roll() {
        if (rolls >= 3) return;
        dice = dice.map((v, k) => hold[k] && rolls ? v : 1 + rnd(6)); rolls++; g.fx('move');
        msg = P().name + ' – ' + rolls + '. bacanje: ' + dice.join(' ');
      }
      function write(cell) {
        const r = Math.floor(cell / 4), c = cell % 4, p = P();
        if (valid(p).indexOf(cell) < 0) return;
        if (c === 3 && ann == null && rolls === 1) { ann = r; msg = p.name + ' najavljuje ' + JB_ROWS[r] + '.'; phase = 'dice'; g.fx('point'); return; }
        const v = jbScore(r, dice, rolls);
        p.sheet[c][r] = v; g.fx(v ? 'point' : 'wall');
        msg = p.name + ' upisuje ' + v + ' u ' + JB_ROWS[r] + ' (' + JB_COLS[c] + ').';
        nextTurn();
      }
      function nextTurn() {
        dice = [0, 0, 0, 0, 0]; hold = [false, false, false, false, false]; rolls = 0; ann = null; phase = 'dice';
        if (pl.every(filledAll)) {
          over = true;
          const rank = pl.map(p => [p.name, jbTotal(p.sheet), !p.cpu]).sort((a, b) => b[1] - a[1]);
          return g.finish({ name: rank[0][0], human: rank[0][2], title: pl.length > 1 ? 'Pobjednik: ' + rank[0][0] : 'Kraj igre: ' + rank[0][1] + ' bodova', text: rank.map((x, k) => (k + 1) + '. ' + x[0] + ' ' + x[1]).join(', '), scores: rank });
        }
        cur = (cur + 1) % pl.length; cpuT = 0.9;
      }
      function cpuPlay() {
        const p = P();
        if (!rolls) return roll();
        if (rolls === 1 && mustAnnounce(p)) {          // ostala je samo Najava: najavi najbolje polje odmah nakon prvog bacanja
          let br = -1, bw = -1;
          p.sheet[3].forEach((v, r) => { if (v != null) return; const w = jbScore(r, dice, 1) / JB_MAXP[r] + (r < 6 ? 0.2 : 0); if (w > bw) { bw = w; br = r; } });
          ann = br; msg = p.name + ' najavljuje ' + JB_ROWS[br] + '.'; return;
        }
        const opts = valid(p);
        // najbolje polje po omjeru bodova i najvećeg mogućeg
        let best = opts[0], bv = -1;
        opts.forEach(cell => { const r = Math.floor(cell / 4); const v = jbScore(r, dice, rolls); const w = v / JB_MAXP[r] + (r < 6 && v >= 3 * (r + 1) ? 0.3 : 0); if (w > bv) { bv = w; best = cell; } });
        if (rolls < 3 && bv < 0.75 && ann == null) {
          const cnt = [0, 0, 0, 0, 0, 0, 0]; dice.forEach(v => cnt[v]++);
          let tv = 6; for (let v = 6; v >= 1; v--) if (cnt[v] > cnt[tv]) tv = v;
          hold = dice.map(v => v === tv || (cnt[tv] < 2 && v >= 5));
          return roll();
        }
        if (bv <= 0) { let low = opts[0]; opts.forEach(cell => { if (JB_MAXP[Math.floor(cell / 4)] < JB_MAXP[Math.floor(low / 4)]) low = cell; }); best = low; }
        if (best % 4 === 3 && ann == null && rolls === 1) { write(best); }
        write(best);
      }
      return {
        info() {
          const p = P();
          return { cols, c: cur, d: dice, hd: hold, r: rolls, a: ann, p: pl.map(x => ({ seat: x.seat, name: x.name, sheet: x.sheet })), pv: rolls ? JB_ROWS.map((n, r) => jbScore(r, dice, rolls)) : null, m: msg };
        },
        update(dt) {
          if (over) return;
          const p = P(), seat = p.seat, who = p.name;
          if (p.cpu) { g.actions([], who + ' (računalo) igra… · ' + msg, seat); cpuT -= dt; if (cpuT <= 0) { cpuT = 0.8; cpuPlay(); } return; }
          if (phase === 'write') {
            const ok = valid(p);
            return g.actions([{ label: 'Natrag na kocke', fn: () => { phase = 'dice'; } }], who + ' · odaberi polje za upis', seat, {
              w: 4, h: 13, ok: (x, y) => ok.indexOf(y * 4 + x) >= 0, pick: (x, y) => write(y * 4 + x), cancel: rolls < 3 ? () => { phase = 'dice'; } : null,
              hit: (lx, ly) => { const j = Math.floor((lx - JB_SX - JB_LW) / JB_CW); let r = -1; for (let k = 0; k < 13; k++) { const y = JB_SY + k * JB_RH + (k >= 6 ? JB_RH : 0) + (k >= 8 ? JB_RH : 0); if (ly >= y && ly < y + JB_RH) r = k; } return j >= 0 && j < cols.length && r >= 0 ? [cols[j], r] : [-1, -1]; }
            });
          }
          if (!rolls) return g.actions([{ label: 'Baci kocke', fn: roll, primary: true }], 'Na redu: ' + who + ' · ' + msg, seat);
          const acts = [];
          const forceAnn = rolls === 1 && mustAnnounce(p);
          if (rolls < 3) acts.push({ label: 'Baci ponovno (' + (3 - rolls) + ')', fn: roll, primary: !forceAnn, disabled: hold.every(Boolean) || forceAnn });
          if (rolls < 3) dice.forEach((v, k) => acts.push({ label: (hold[k] ? '✓ ' : '') + 'Kocka ' + (k + 1) + ': ' + v, fn: () => { hold[k] = !hold[k]; g.fx('move'); } }));
          if (!forceAnn) acts.push({ label: ann != null ? 'Upiši najavu' : 'Upiši…', fn: () => { phase = 'write'; }, primary: rolls >= 3 });
          if (rolls === 1 && ann == null && cols.indexOf(3) >= 0 && p.sheet[3].some(v => v == null)) acts.push({ label: 'Najavi…', fn: () => { phase = 'write'; } });
          g.actions(acts, who + ' · ' + rolls + '. bacanje' + (ann != null ? ' · najava: ' + JB_ROWS[ann] : forceAnn ? ' · ostala je samo Najava – najavi polje' : ''), seat);
        },
        draw(ctx) {
          const p = P(), c = g.cursor();
          jambDraw(ctx, { cols, sheet: p.sheet, dice, hold, rolls, ann, players: pl.map(x => ({ seat: x.seat, name: x.name, total: jbTotal(x.sheet) })), cur, title: 'Listić: ' + p.name, ok: phase === 'write' && !p.cpu ? valid(p) : null, preview: rolls ? JB_ROWS.map((n, r) => jbScore(r, dice, rolls)) : null, cursor: c }, 1000, 610, false);
          wrap(ctx, msg, 40, 560, 330, 18, 13, theme.muted, 'left', 600);
        }
      };
    }
  });

  // ---------------- 11. Bela ----------------
  // karta = boja*8 + rang; rang 0..7 = 7, 8, 9, 10, J (dečko), Q (dama), K (kralj), A (as)
  const BL_SUIT = ['♥', '♦', '♠', '♣'], BL_SNAME = ['Herc', 'Karo', 'Pik', 'Tref'], BL_RANK = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const BL_ORD = [0, 1, 2, 6, 3, 4, 5, 7], BL_TORD = [0, 1, 6, 4, 7, 2, 3, 5];
  const BL_PTS = [0, 0, 0, 10, 2, 3, 4, 11], BL_TPTS = [0, 0, 14, 10, 20, 3, 4, 11];
  const blS = c => c >> 3, blR = c => c & 7;
  const blName = c => BL_RANK[blR(c)] + BL_SUIT[blS(c)];
  const blPts = (c, tr) => blS(c) === tr ? BL_TPTS[blR(c)] : BL_PTS[blR(c)];
  const blRed = c => blS(c) < 2;
  function blBeats(a, b, lead, tr) {           // pobjeđuje li karta a kartu b
    const ta = blS(a) === tr, tb = blS(b) === tr;
    if (ta !== tb) return ta;
    if (ta) return BL_TORD[blR(a)] > BL_TORD[blR(b)];
    if (blS(a) !== blS(b)) return blS(a) === lead;
    return BL_ORD[blR(a)] > BL_ORD[blR(b)];
  }
  function blWinner(trick, tr) { let w = 0; for (let k = 1; k < trick.length; k++) if (blBeats(trick[k].c, trick[w].c, blS(trick[0].c), tr)) w = k; return w; }
  function blLegal(hand, trick, tr) {
    if (!trick.length) return hand.slice();
    const lead = blS(trick[0].c), w = trick[blWinner(trick, tr)].c;
    const same = hand.filter(c => blS(c) === lead);
    if (same.length) {
      if (blS(w) === tr && lead !== tr) return same;                       // netko je već sjekao adutom – samo boja
      const higher = same.filter(c => blBeats(c, w, lead, tr));
      return higher.length ? higher : same;                                 // mora uberiti ako može
    }
    const trumps = hand.filter(c => blS(c) === tr);
    if (trumps.length) { const higher = trumps.filter(c => blBeats(c, w, lead, tr)); return higher.length ? higher : trumps; }
    return hand.slice();
  }
  // zvanja: niz u boji (3 = 20, 4 = 50, 5+ = 100), četiri iste (J 200, 9 150, A/10/K/Q 100)
  function blCalls(hand) {
    const out = [];
    for (let s = 0; s < 4; s++) {
      let run = [];
      for (let r = 0; r <= 8; r++) {
        if (r < 8 && hand.indexOf(s * 8 + r) >= 0) run.push(r);
        else { if (run.length >= 3) out.push({ v: run.length >= 5 ? 100 : run.length === 4 ? 50 : 20, top: run[run.length - 1], txt: run.map(x => BL_RANK[x]).join('-') + BL_SUIT[s] }); run = []; }
      }
    }
    [[4, 200], [2, 150], [7, 100], [3, 100], [6, 100], [5, 100]].forEach(x => { if ([0, 1, 2, 3].every(s => hand.indexOf(s * 8 + x[0]) >= 0)) out.push({ v: x[1], top: 8, txt: '4 × ' + BL_RANK[x[0]] }); });
    return out;
  }
  const BL_W = 1000, BL_H = 640, BL_CW = 66, BL_CH = 96;
  function blCard(ctx, c, x, y, w, hgt, opt) {
    opt = opt || {};
    ctx.save();
    if (opt.lift) y -= 18;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; rr(ctx, x + 2, y + 3, w, hgt, 8); ctx.fill();
    if (c == null) {
      const g2 = ctx.createLinearGradient(x, y, x + w, y + hgt); g2.addColorStop(0, '#1e3a8a'); g2.addColorStop(1, '#7c3aed');
      ctx.fillStyle = g2; rr(ctx, x, y, w, hgt, 8); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2; rr(ctx, x + 5, y + 5, w - 10, hgt - 10, 5); ctx.stroke();
      ctx.restore(); return;
    }
    ctx.fillStyle = opt.dim ? '#d1d5db' : '#fff'; rr(ctx, x, y, w, hgt, 8); ctx.fill();
    if (opt.sel) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 4; rr(ctx, x - 2, y - 2, w + 4, hgt + 4, 10); ctx.stroke(); }
    const col = blRed(c) ? '#dc2626' : '#111827';
    text(ctx, BL_RANK[blR(c)], x + 8, y + 16, w * 0.28, col, 'left', 800);
    text(ctx, BL_SUIT[blS(c)], x + 9, y + 16 + w * 0.3, w * 0.24, col, 'left', 700);
    text(ctx, BL_SUIT[blS(c)], x + w / 2, y + hgt * 0.6, w * 0.55, col, 'center', 700);
    if (opt.trump) { ctx.fillStyle = 'rgba(250,204,21,.9)'; rr(ctx, x + w - 16, y + 6, 10, 10, 3); ctx.fill(); }
    ctx.restore();
  }
  // M: { seats[4]: {name, n}, hands[4] (null = skriveno), trick: [{p, c}], tr, caller, dealer, turn, score[2], hand pts[2], me (pogled odozdo), sel, legal, msg, calls }
  function belaDraw(ctx, M, W, H) {
    ctx.fillStyle = '#14532d'; ctx.fillRect(0, 0, W, H);
    const g2 = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7); g2.addColorStop(0, 'rgba(255,255,255,.08)'); g2.addColorStop(1, 'rgba(0,0,0,.35)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    const me = M.me, rel = p => (p - me + 4) % 4;     // 0 dolje, 1 lijevo, 2 gore, 3 desno
    const spots = [[W / 2, H - 70], [90, H / 2 - 20], [W / 2, 58], [W - 90, H / 2 - 20]];
    const tspots = [[W / 2 - BL_CW / 2, H / 2 + 6], [W / 2 - BL_CW * 1.75, H / 2 - BL_CH / 2 - 10], [W / 2 - BL_CW / 2, H / 2 - BL_CH - 26], [W / 2 + BL_CW * 0.75, H / 2 - BL_CH / 2 - 10]];
    // bodovi i adut
    ctx.fillStyle = 'rgba(0,0,0,.35)'; rr(ctx, 14, 14, 230, 96, 12); ctx.fill();
    text(ctx, M.teamNames[0], 30, 36, 13, '#d1fae5', 'left', 800);
    text(ctx, String(M.score[0]), 230, 36, 18, '#fff', 'right', 800);
    text(ctx, M.teamNames[1], 30, 64, 13, '#d1fae5', 'left', 800);
    text(ctx, String(M.score[1]), 230, 64, 18, '#fff', 'right', 800);
    text(ctx, 'do ' + M.target + ' · ruka ' + M.pts[0] + ' : ' + M.pts[1], 30, 92, 12, '#a7f3d0', 'left', 600);
    if (M.tr >= 0) {
      ctx.fillStyle = 'rgba(0,0,0,.35)'; rr(ctx, W - 214, 14, 200, 64, 12); ctx.fill();
      text(ctx, 'Adut', W - 200, 34, 12, '#a7f3d0', 'left', 700);
      ctx.fillStyle = '#fff'; rr(ctx, W - 200, 44, 28, 28, 6); ctx.fill();
      text(ctx, BL_SUIT[M.tr], W - 186, 59, 20, M.tr < 2 ? '#dc2626' : '#111827', 'center', 800);
      text(ctx, BL_SNAME[M.tr] + ' · zvao ' + (M.seats[M.caller] ? M.seats[M.caller].n : ''), W - 164, 58, 13, '#fff', 'left', 700);
    }
    // igrači i karte
    for (let p = 0; p < 4; p++) {
      const r = rel(p), sp = spots[r], hand = M.hands[p], n = M.counts[p];
      const nm = (M.seats[p] ? M.seats[p].n : '') + (p === M.dealer ? ' · dijeli' : '');
      const on = p === M.turn;
      if (r === 0 && hand) {
        const total = hand.length, cw = Math.min(BL_CW + 10, (W - 200) / Math.max(1, total)), x0 = W / 2 - (cw * (total - 1) + BL_CW) / 2;
        hand.forEach((c, k) => blCard(ctx, c, x0 + k * cw, H - BL_CH - 34, BL_CW, BL_CH, { sel: M.sel === c, lift: M.sel === c, dim: M.legal && M.legal.indexOf(c) < 0, trump: blS(c) === M.tr }));
        ctx.fillStyle = on ? theme.accent : 'rgba(0,0,0,.4)'; rr(ctx, W / 2 - 90, H - 30, 180, 24, 12); ctx.fill();
        text(ctx, nm, W / 2, H - 18, 13, on ? '#111' : '#fff', 'center', 800);
        continue;
      }
      const fan = Math.min(n, 8), dir = r === 1 || r === 3;
      for (let k = 0; k < fan; k++) {
        if (dir) blCard(ctx, null, sp[0] - 26 + (r === 1 ? -10 : 10), sp[1] - 60 + k * 12, 52, 74);
        else blCard(ctx, null, sp[0] - (fan * 14) / 2 + k * 14 - 12, sp[1] - 34, 52, 74);
      }
      const ly = dir ? sp[1] + 116 : (r === 2 ? sp[1] + 56 : sp[1] + 50);
      ctx.fillStyle = on ? theme.accent : 'rgba(0,0,0,.45)'; rr(ctx, sp[0] - 80, ly - 12, 160, 24, 12); ctx.fill();
      text(ctx, nm, sp[0], ly, 13, on ? '#111' : '#fff', 'center', 800);
    }
    M.trick.forEach(t => { const sp = tspots[rel(t.p)]; blCard(ctx, t.c, sp[0], sp[1], BL_CW, BL_CH, { trump: blS(t.c) === M.tr }); });
    if (M.msg) { ctx.fillStyle = 'rgba(0,0,0,.45)'; rr(ctx, W / 2 - 230, H / 2 + BL_CH + 16, 460, 30, 15); ctx.fill(); text(ctx, M.msg.slice(0, 70), W / 2, H / 2 + BL_CH + 31, 13, '#fff', 'center', 700); }
  }
  const BL_TARGETS = [[501, 'Do 501'], [1001, 'Do 1001']];
  function blCpuTrump(hand, forced) {
    let best = -1, bv = -1;
    for (let s = 0; s < 4; s++) {
      let v = 0;
      hand.forEach(c => { if (blS(c) === s) v += [0.5, 0.5, 2.5, 1.1, 3.2, 0.7, 0.8, 1.5][blR(c)] + 0.4; else if (blR(c) === 7) v += 0.9; else if (blR(c) === 3) v += 0.3; });
      if (v > bv) { bv = v; best = s; }
    }
    return forced || bv >= 5.4 ? best : -1;
  }
  function blCpuPlay(hand, trick, tr, me, played) {
    const legal = blLegal(hand, trick, tr);
    if (legal.length === 1) return legal[0];
    const byPts = (a, b) => blPts(a, tr) - blPts(b, tr) || (blS(a) === tr) - (blS(b) === tr);
    if (!trick.length) {
      const aces = legal.filter(c => blS(c) !== tr && blR(c) === 7);
      if (aces.length) return aces[0];
      const jt = legal.filter(c => blS(c) === tr && blR(c) === 4);
      if (jt.length) return jt[0];
      const tens = legal.filter(c => blS(c) !== tr && blR(c) === 3 && played.indexOf(blS(c) * 8 + 7) >= 0);
      if (tens.length) return tens[0];
      return legal.slice().sort(byPts)[0];
    }
    const wi = blWinner(trick, tr), winP = trick[wi].p, partnerWins = (winP % 2) === (me % 2), last = trick.length === 3;
    const lead = blS(trick[0].c);
    if (partnerWins && (last || trick.length === 2)) {
      const nonTrump = legal.filter(c => blS(c) !== tr);
      return (nonTrump.length ? nonTrump : legal).slice().sort(byPts).reverse()[0];
    }
    const winners = legal.filter(c => blBeats(c, trick[wi].c, lead, tr));
    if (winners.length) return winners.slice().sort((a, b) => (blS(a) === tr ? BL_TORD[blR(a)] + 10 : BL_ORD[blR(a)]) - (blS(b) === tr ? BL_TORD[blR(b)] + 10 : BL_ORD[blR(b)]))[last ? 0 : winners.length > 1 && blPts(trick[wi].c, tr) >= 10 ? 0 : 0];
    return legal.slice().sort(byPts)[0];
  }

  GAMES.push({
    viewSize: () => [BL_W, BL_H],
    viewDraw(ctx, inf, st, me) {
      const hands = [0, 1, 2, 3].map(p => p === me ? inf.h[p] : null);
      const myLegal = st.turn === me && st.a && st.a.length ? inf.lg : null;
      belaDraw(ctx, { seats: st.seats, hands, counts: inf.h.map(x => x.length), trick: inf.t, tr: inf.tr, caller: inf.cl, dealer: inf.dl, turn: st.turn, score: inf.sc, pts: inf.pt, target: inf.tg, me, sel: null, legal: myLegal, msg: inf.m, teamNames: inf.tn }, BL_W, BL_H);
    },
    infoFirst: true,
    ctrlInfo(inf, me) {
      const frag = h('div');
      const hand = h('div', 'g-ctrl-card');
      hand.append(h('div', 'g-ctrl-sub', 'Tvoje karte' + (inf.tr >= 0 ? ' · adut ' + BL_SNAME[inf.tr] + ' ' + BL_SUIT[inf.tr] : '')));
      const row = h('div', 'g-hand');
      (inf.h[me] || []).forEach(c => {
        const k = h('div', 'g-pcard' + (blRed(c) ? ' red' : '') + (blS(c) === inf.tr ? ' trump' : '') + (inf.lg && inf.lg.indexOf(c) < 0 ? ' dim' : ''));
        k.innerHTML = '<b>' + BL_RANK[blR(c)] + '</b><span>' + BL_SUIT[blS(c)] + '</span>';
        row.append(k);
      });
      hand.append(row); frag.append(hand);
      const box = h('div', 'g-ctrl-card g-ctrl-msg');
      box.textContent = (inf.cs ? inf.cs + ' · ' : '') + (inf.m || '');
      frag.append(box);
      return frag;
    },
    id: 'bela', name: 'Bela', desc: 'Hrvatska bela za četvero: dva para, adut, zvanja i bela, do 501 ili 1001.', W: BL_W, H: BL_H,
    board: true, wins: true, noOff: true,
    intro: 'Igraju dva para: prvi i treći igrač protiv drugog i četvrtog. Nakon 6 karata zove se adut (djelitelj mora zvati), zatim stižu još 2 karte. Boja se mora poštovati i treba uberiti; tko nema boju, mora sjeći adutom. Zvanja se zbrajaju automatski, a pobjeđuje najjače zvanje. Tim koji je zvao mora imati više bodova od protivnika, inače je pao. Za sve štihove dobiva se +90.',
    help: 'Strelice biraju kartu · OK je igra · dodir na kartu',
    seats: ['Jug', 'Zapad', 'Sjever', 'Istok'].map((l, i) => ({ label: l, color: ['#ef4444', '#3b82f6', '#f97316', '#06b6d4'][i], name: 'Igrač ' + (i + 1), type: i === 0 ? 'human' : 'cpu' })),
    options: { label: 'Igra se', values: BL_TARGETS },
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu');
      const target = BL_TARGETS[cfg.opt != null ? cfg.opt : 1][0];
      const kind = i => g.seatKind(i);
      const teamNames = [names[0] + ' i ' + names[2], names[1] + ' i ' + names[3]];
      let dealer = 3, hands, talon, tr = -1, caller = -1, turn, phase, trick = [], played = [], taken, tricksWon, score = [0, 0], pts = [0, 0];
      let msg = '', callTxt = '', bela = -1, belaShown = false, wait = 0, cpuT = 0.9, revealed = -1, over = false, callBy = [], lastTrick = null;
      const localHumans = () => [0, 1, 2, 3].filter(i => kind(i) === 'human');
      const viewer = () => { const lh = localHumans(); return lh.length === 1 ? lh[0] : (lh.indexOf(turn) >= 0 && revealed === turn ? turn : (lh.length ? lh[0] : 0)); };
      const showHand = p => { const lh = localHumans(); return lh.indexOf(p) >= 0 && (lh.length === 1 || revealed === p); };
      function deal() {
        const deck = shuffle(Array.from({ length: 32 }, (_, k) => k));
        hands = [0, 1, 2, 3].map(p => deck.slice(p * 6, p * 6 + 6));
        talon = [0, 1, 2, 3].map(p => deck.slice(24 + p * 2, 26 + p * 2));
        tr = -1; caller = -1; trick = []; played = []; taken = [0, 0]; tricksWon = [0, 0]; pts = [0, 0]; bela = -1; belaShown = false; callTxt = ''; lastTrick = null;
        turn = (dealer + 1) % 4; phase = 'call'; revealed = -1; cpuT = 1;
        msg = names[dealer] + ' dijeli. ' + names[turn] + ' zove aduta.';
        sortHands();
      }
      const sortHands = () => hands.forEach(hd => hd.sort((a, b) => (blS(a) - blS(b)) * 10 || (tr >= 0 && blS(a) === tr ? BL_TORD[blR(a)] - BL_TORD[blR(b)] : BL_ORD[blR(a)] - BL_ORD[blR(b)])));
      function call(s) {
        if (s < 0) { msg = names[turn] + ': dalje.'; turn = (turn + 1) % 4; revealed = -1; cpuT = 0.9; g.fx('move'); return; }
        tr = s; caller = turn; g.fx('point');
        for (let p = 0; p < 4; p++) hands[p] = hands[p].concat(talon[p]);
        sortHands();
        // zvanja
        const all = [0, 1, 2, 3].map(p => blCalls(hands[p]));
        let bestP = -1, bestV = 0, bestTop = -1;
        for (let k = 0; k < 4; k++) { const p = (dealer + 1 + k) % 4; all[p].forEach(c => { if (c.v > bestV || (c.v === bestV && c.top > bestTop)) { bestV = c.v; bestTop = c.top; bestP = p; } }); }
        callBy = [0, 0];
        const parts = [];
        if (bestP >= 0) {
          const team = bestP % 2;
          [team, team + 2].forEach(p => all[p].forEach(c => { callBy[team] += c.v; parts.push(names[p] + ' ' + c.v + ' (' + c.txt + ')'); }));
        }
        callTxt = parts.length ? 'Zvanja: ' + parts.join(', ') : '';
        for (let p = 0; p < 4; p++) if (hands[p].indexOf(tr * 8 + 6) >= 0 && hands[p].indexOf(tr * 8 + 5) >= 0) bela = p;
        msg = names[caller] + ' zove ' + BL_SNAME[tr] + ' ' + BL_SUIT[tr] + '.' + (callTxt ? ' ' + callTxt + '.' : '');
        phase = 'play'; turn = (dealer + 1) % 4; revealed = -1; cpuT = 1.4;
      }
      function play(c) {
        const hd = hands[turn];
        if (blLegal(hd, trick, tr).indexOf(c) < 0) return;
        hd.splice(hd.indexOf(c), 1); trick.push({ p: turn, c }); played.push(c); g.fx('move');
        if (bela === turn && blS(c) === tr && (blR(c) === 5 || blR(c) === 6) && !belaShown) { belaShown = true; msg = names[turn] + ': bela! (+20)'; }
        revealed = -1;
        if (trick.length === 4) { wait = 1.3; phase = 'trick'; } else { turn = (turn + 1) % 4; cpuT = 0.8; }
      }
      function collect() {
        const w = trick[blWinner(trick, tr)].p, team = w % 2;
        taken[team] += trick.reduce((a, t) => a + blPts(t.c, tr), 0); tricksWon[team]++;
        lastTrick = trick; trick = [];
        if (!hands[0].length) {
          taken[team] += 10;
          endHand(); return;
        }
        msg = names[w] + ' nosi štih.'; turn = w; phase = 'play'; cpuT = 0.9;
      }
      function endHand() {
        const cTeam = caller % 2;
        const t = [taken[0] + callBy[0], taken[1] + callBy[1]];
        if (bela >= 0) t[bela % 2] += 20;
        [0, 1].forEach(k => { if (tricksWon[k] === 8) t[k] += 90; });
        let note = '';
        if (t[cTeam] <= t[1 - cTeam]) { t[1 - cTeam] += t[cTeam]; t[cTeam] = 0; note = ' – ' + teamNames[cTeam] + ' su pali!'; }
        score[0] += t[0]; score[1] += t[1]; pts = t;
        msg = 'Ruka: ' + teamNames[0] + ' ' + t[0] + ', ' + teamNames[1] + ' ' + t[1] + note;
        g.fx(note ? 'lose' : 'win');
        if (score[0] >= target || score[1] >= target) {
          over = true;
          const w = score[0] === score[1] ? cTeam : score[0] > score[1] ? 0 : 1;
          const human = !cpu[w] || !cpu[w + 2], nm = names[!cpu[w] ? w : w + 2];
          return g.finish({ name: teamNames[w], human, winners: [w, w + 2].filter(p => !cpu[p]).map(p => names[p]), text: teamNames[w] + ' pobjeđuju ' + score[w] + ' : ' + score[1 - w] + '.' });
        }
        phase = 'handEnd'; wait = 3.2;
      }
      deal();
      return {
        info() {
          return { h: hands, t: trick, tr, cl: caller, dl: dealer, sc: score, pt: phase === 'handEnd' ? pts : [taken[0], taken[1]], tg: target, m: msg, cs: callTxt, tn: teamNames, lg: phase === 'play' ? blLegal(hands[turn], trick, tr) : null };
        },
        update(dt) {
          if (over) return;
          if (wait > 0) { wait -= dt; if (wait <= 0) { if (phase === 'trick') collect(); else if (phase === 'handEnd') { dealer = (dealer + 1) % 4; deal(); } } return g.actions([], msg, turn); }
          const p = turn, who = names[p];
          if (cpu[p]) {
            g.actions([], who + ' (računalo) ' + (phase === 'call' ? 'odlučuje o adutu…' : 'igra…') + ' · ' + msg, p);
            cpuT -= dt;
            if (cpuT <= 0) { if (phase === 'call') call(blCpuTrump(hands[p], p === dealer)); else play(blCpuPlay(hands[p], trick, tr, p, played)); }
            return;
          }
          if (kind(p) === 'human' && localHumans().length > 1 && revealed !== p) return g.actions([{ label: 'Prikaži karte (' + who + ')', fn: () => { revealed = p; }, primary: true }], 'Na redu je ' + who + ' – ostali neka ne gledaju!', p);
          if (phase === 'call') {
            const acts = [0, 1, 2, 3].map(s => ({ label: BL_SUIT[s] + ' ' + BL_SNAME[s], fn: () => call(s) }));
            if (p !== dealer) acts.push({ label: 'Dalje', fn: () => call(-1), primary: true });
            return g.actions(acts, who + ' · zovi aduta' + (p === dealer ? ' (djelitelj mora zvati)' : ''), p);
          }
          const lg = blLegal(hands[p], trick, tr);
          g.actions(hands[p].map(c => ({ label: blName(c), fn: () => play(c), disabled: lg.indexOf(c) < 0 })), who + ' · tvoj red' + (msg ? ' · ' + msg : ''), p);
          if (g.pointer.tap && showHand(p)) {
            g.pointer.tap = false;
            const hd = hands[p], cw = Math.min(BL_CW + 10, (BL_W - 200) / Math.max(1, hd.length)), x0 = BL_W / 2 - (cw * (hd.length - 1) + BL_CW) / 2;
            if (g.pointer.y > BL_H - BL_CH - 60) { for (let k = hd.length - 1; k >= 0; k--) { if (g.pointer.x >= x0 + k * cw && g.pointer.x <= x0 + k * cw + BL_CW) { if (lg.indexOf(hd[k]) >= 0) play(hd[k]); break; } } }
          }
        },
        draw(ctx) {
          const v = viewer(), sel = !cpu[turn] && showHand(turn) && phase === 'play' && wait <= 0 ? hands[turn][g.actionSel()] : null;
          belaDraw(ctx, { seats: names.map(n => ({ n })), hands: [0, 1, 2, 3].map(p => showHand(p) ? hands[p] : null), counts: hands.map(x => x.length), trick: wait > 0 && phase === 'trick' ? trick : trick, tr, caller, dealer, turn, score, pts: phase === 'handEnd' ? pts : taken, target, me: v, sel, legal: sel != null ? blLegal(hands[turn], trick, tr) : null, msg, teamNames }, BL_W, BL_H);
        }
      };
    }
  });


  // ====================================================================
  //  Drugi paket: Četiri u nizu, Dama, Mlin, Briškula, Trešeta
  // ====================================================================

  // ---------------- 12. Četiri u nizu ----------------
  const C4_C = 78, C4_X = 32, C4_Y = 96, C4_W = C4_X * 2 + C4_C * 7, C4_H = C4_Y + C4_C * 6 + 40;
  const C4_COL = ['#ef4444', '#facc15'];
  function c4Drop(b, col) { for (let r = 5; r >= 0; r--) if (b[r * 7 + col] < 0) return r * 7 + col; return -1; }
  function c4Win(b, cell) {
    const p = b[cell], r0 = Math.floor(cell / 7), c0 = cell % 7;
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const line = [cell];
      for (const s of [1, -1]) {
        let r = r0 + dr * s, c = c0 + dc * s;
        while (r >= 0 && r < 6 && c >= 0 && c < 7 && b[r * 7 + c] === p) { line.push(r * 7 + c); r += dr * s; c += dc * s; }
      }
      if (line.length >= 4) return line;
    }
    return null;
  }
  function c4Eval(b, me) {
    let v = 0;
    for (let r = 0; r < 6; r++) if (b[r * 7 + 3] === me) v += 4; else if (b[r * 7 + 3] === 1 - me) v -= 4;
    const win = (a, n, e) => n === 4 ? 1000 : n === 3 && e === 1 ? 6 : n === 2 && e === 2 ? 2 : 0;
    for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++) for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const er = r + dr * 3, ec = c + dc * 3;
      if (er < 0 || er > 5 || ec < 0 || ec > 6) continue;
      let m = 0, o = 0, e = 0;
      for (let k = 0; k < 4; k++) { const x = b[(r + dr * k) * 7 + c + dc * k]; if (x === me) m++; else if (x < 0) e++; else o++; }
      if (!o) v += win(0, m, e); else if (!m) v -= win(0, o, e) * 1.2;
    }
    return v;
  }
  function c4Search(b, turn, me, depth, alpha, beta) {
    let any = false;
    const order = [3, 2, 4, 1, 5, 0, 6];
    if (depth === 0) return c4Eval(b, me);
    let best = turn === me ? -1e9 : 1e9;
    for (const col of order) {
      const cell = c4Drop(b, col); if (cell < 0) continue;
      any = true;
      b[cell] = turn;
      let v;
      if (c4Win(b, cell)) v = (turn === me ? 100000 : -100000) + (turn === me ? depth : -depth);
      else v = c4Search(b, 1 - turn, me, depth - 1, alpha, beta);
      b[cell] = -1;
      if (turn === me) { if (v > best) best = v; if (best > alpha) alpha = best; } else { if (v < best) best = v; if (best < beta) beta = best; }
      if (alpha >= beta) break;
    }
    return any ? best : 0;
  }
  function c4Best(b, me, level) {
    const depth = [2, 4, 6][level] || 4;
    let best = 3, bv = -1e12;
    [3, 2, 4, 1, 5, 0, 6].forEach(col => {
      const cell = c4Drop(b, col); if (cell < 0) return;
      b[cell] = me;
      let v = c4Win(b, cell) ? 1e9 : c4Search(b, 1 - me, me, depth - 1, -1e12, 1e12);
      b[cell] = -1;
      v += level === 0 ? Math.random() * 40 - 20 : Math.random();
      if (v > bv) { bv = v; best = col; }
    });
    return best;
  }
  function c4Draw(ctx, M) {
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, C4_W, C4_H);
    if (M.cursor != null && M.cursor >= 0) {
      const x = C4_X + M.cursor * C4_C + C4_C / 2;
      ctx.fillStyle = C4_COL[M.turn]; ctx.beginPath(); ctx.arc(x, 48, C4_C * 0.36, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 4; ctx.stroke();
    } else if (M.msg) text(ctx, M.msg, C4_W / 2, 48, 18, theme.fg, 'center', 700);
    const g2 = ctx.createLinearGradient(0, C4_Y, 0, C4_Y + C4_C * 6); g2.addColorStop(0, '#2563eb'); g2.addColorStop(1, '#1e40af');
    ctx.fillStyle = g2; rr(ctx, C4_X - 10, C4_Y - 10, C4_C * 7 + 20, C4_C * 6 + 20, 18); ctx.fill();
    for (let cell = 0; cell < 42; cell++) {
      const r = Math.floor(cell / 7), c = cell % 7, x = C4_X + c * C4_C + C4_C / 2;
      const y = C4_Y + r * C4_C + C4_C / 2;
      const v = M.b[cell];
      ctx.fillStyle = 'rgba(8,15,40,.85)'; ctx.beginPath(); ctx.arc(x, C4_Y + r * C4_C + C4_C / 2, C4_C * 0.38, 0, Math.PI * 2); ctx.fill();
      if (v >= 0 && !(M.anim && M.anim.cell === cell)) {
        ctx.fillStyle = C4_COL[v]; ctx.beginPath(); ctx.arc(x, y, C4_C * 0.36, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.arc(x - 8, y - 8, C4_C * 0.12, 0, Math.PI * 2); ctx.fill();
        if (M.win && M.win.indexOf(cell) >= 0) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, C4_C * 0.3, 0, Math.PI * 2); ctx.stroke(); }
        if (M.last === cell && !M.win) { ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); }
      }
    }
    if (M.anim) {
      const cell = M.anim.cell, x = C4_X + (cell % 7) * C4_C + C4_C / 2, y = C4_Y - C4_C / 2 + M.anim.y;
      ctx.save(); ctx.beginPath(); ctx.rect(C4_X - 10, 0, C4_C * 7 + 20, C4_Y + C4_C * 6 + 10); ctx.clip();
      ctx.fillStyle = C4_COL[M.b[cell]]; ctx.beginPath(); ctx.arc(x, y, C4_C * 0.36, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    text(ctx, M.foot || '', C4_W / 2, C4_H - 18, 14, theme.muted, 'center', 600);
  }
  const C4_LEVELS = [[0, 'Računalo: lako'], [1, 'Računalo: srednje'], [2, 'Računalo: teško']];

  GAMES.push({
    viewSize: () => [C4_W, C4_H],
    viewDraw(ctx, inf, st, me) {
      c4Draw(ctx, { b: inf.b.split('').map(x => x === '.' ? -1 : +x), last: inf.l, win: inf.w, turn: inf.t, cursor: -1, msg: st.turn === me ? 'Tvoj red – dodirni stupac' : inf.h, foot: '' });
    },
    viewCell(lx, ly) { const c = Math.floor((lx - C4_X) / C4_C); return c >= 0 && c < 7 ? c : -1; },
    id: 'cetiri', name: 'Četiri u nizu', desc: 'Ubacuj žetone i složi četiri u nizu – vodoravno, okomito ili ukoso.', W: C4_W, H: C4_H,
    board: true, wins: true, noOff: true,
    intro: 'Igrači naizmjence ubacuju žeton u jedan od 7 stupaca. Pobjeđuje tko prvi složi četiri svoja žetona u nizu. Ako se ploča napuni, igra je neriješena.',
    help: '◀ ▶ biraju stupac · OK ubacuje · dodir na stupac',
    seats: [{ label: 'Crveni', color: C4_COL[0], name: 'Igrač 1', type: 'human' }, { label: 'Žuti', color: C4_COL[1], name: 'Igrač 2', type: 'cpu' }],
    options: { label: 'Težina', values: C4_LEVELS },
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu'), level = cfg.opt != null ? cfg.opt : 1;
      const b = Array(42).fill(-1);
      let turn = 0, last = -1, win = null, over = false, anim = null, cpuT = 0.7, n = 0, msg = '';
      function drop(col) {
        if (over || anim) return;
        const cell = c4Drop(b, col); if (cell < 0) return;
        b[cell] = turn; last = cell; n++;
        anim = { cell, y: 0, v: 0, target: Math.floor(cell / 7) * C4_C + C4_C };
        g.fx('move');
      }
      function settle() {
        const cell = anim.cell; anim = null;
        win = c4Win(b, cell);
        if (win) { over = true; g.fx('win'); return g.finish({ name: names[turn], human: !cpu[turn], text: names[turn] + ' slaže četiri u nizu u ' + Math.ceil(n / 2) + '. potezu.' }); }
        if (n === 42) { over = true; return g.finish({ draw: true, title: 'Neriješeno', text: 'Ploča je puna, a nitko nije složio četiri u nizu.' }); }
        turn = 1 - turn; cpuT = 0.5;
        msg = names[1 - turn] + ' ubacio u ' + (cell % 7 + 1) + '. stupac';
      }
      return {
        info() { return { b: b.map(x => x < 0 ? '.' : x).join(''), l: last, w: win, t: turn, h: msg }; },
        update(dt) {
          if (anim) { anim.v += 2600 * dt; anim.y += anim.v * dt; if (anim.y >= anim.target) { anim.y = anim.target; g.fx('hit'); settle(); } return; }
          if (over) return;
          const who = names[turn] + ' (' + (turn ? 'žuti' : 'crveni') + ')';
          if (cpu[turn]) {
            g.actions([], who + ' razmišlja…', turn);
            cpuT -= dt;
            if (cpuT <= 0) { cpuT = 1e9; setTimeout(() => drop(c4Best(b.slice(), turn, level)), 20); }
            return;
          }
          g.actions([], 'Na potezu: ' + who + (msg ? ' · ' + msg : ''), turn, {
            w: 7, h: 1, ok: x => c4Drop(b, x) >= 0, pick: x => drop(x),
            hit: (lx) => [Math.floor((lx - C4_X) / C4_C), 0]
          });
        },
        draw(ctx) {
          const c = g.cursor();
          c4Draw(ctx, { b, last, win, turn, anim, cursor: c && !anim && !over ? c[0] : -1, foot: names[0] + ' – crveni · ' + names[1] + ' – žuti' });
        }
      };
    }
  });

  // ---------------- 13. Dama ----------------
  // ploča: 1 bijeli, 2 bijela dama, -1 crni, -2 crna dama; bijeli dolje, igra prvi
  const DM_S = 66, DM_O = 28, DM_W = DM_O * 2 + DM_S * 8;
  const DM_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  function dmInit() { const b = Array(64).fill(0); for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if ((r + c) % 2) { if (r < 3) b[r * 8 + c] = -1; if (r > 4) b[r * 8 + c] = 1; } return b; }
  function dmMoves(b, side) {      // side 1 bijeli, -1 crni
    const caps = [], plain = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq]; if (!p || Math.sign(p) !== side) continue;
      const king = Math.abs(p) === 2, r0 = Math.floor(sq / 8), c0 = sq % 8;
      // uzimanja (DFS, uzeti kamenčići ostaju na ploči do kraja poteza i ne smiju se preskočiti dvaput)
      const dfs = (pos, path, taken) => {
        const r = Math.floor(pos / 8), c = pos % 8;
        let ext = false;
        for (const [dr, dc] of DM_DIRS) {
          if (king) {
            let rr2 = r + dr, cc = c + dc;
            while (rr2 >= 0 && rr2 < 8 && cc >= 0 && cc < 8 && !b[rr2 * 8 + cc] || (rr2 >= 0 && rr2 < 8 && cc >= 0 && cc < 8 && rr2 * 8 + cc === sq)) { rr2 += dr; cc += dc; }
            if (rr2 < 0 || rr2 > 7 || cc < 0 || cc > 7) continue;
            const e = rr2 * 8 + cc;
            if (Math.sign(b[e]) !== -side || taken.indexOf(e) >= 0) continue;
            let lr = rr2 + dr, lc = cc + dc;
            while (lr >= 0 && lr < 8 && lc >= 0 && lc < 8 && (!b[lr * 8 + lc] || lr * 8 + lc === sq)) {
              ext = true; dfs(lr * 8 + lc, path.concat(lr * 8 + lc), taken.concat(e));
              lr += dr; lc += dc;
            }
          } else {
            const er = r + dr, ec = c + dc, lr = r + dr * 2, lc = c + dc * 2;
            if (lr < 0 || lr > 7 || lc < 0 || lc > 7) continue;
            const e = er * 8 + ec, l = lr * 8 + lc;
            if (Math.sign(b[e]) !== -side || taken.indexOf(e) >= 0 || (b[l] && l !== sq)) continue;
            ext = true; dfs(l, path.concat(l), taken.concat(e));
          }
        }
        if (!ext && taken.length) caps.push({ f: sq, t: pos, path, caps: taken });
      };
      dfs(sq, [sq], []);
      if (caps.length) continue;
      for (const [dr, dc] of DM_DIRS) {
        if (!king && dr !== -side) continue;
        let r = r0 + dr, c = c0 + dc;
        while (r >= 0 && r < 8 && c >= 0 && c < 8 && !b[r * 8 + c]) { plain.push({ f: sq, t: r * 8 + c, path: [sq, r * 8 + c], caps: [] }); if (!king) break; r += dr; c += dc; }
      }
    }
    return caps.length ? caps : plain;
  }
  function dmApply(b, m) {
    const n = b.slice(), p = n[m.f];
    n[m.f] = 0; m.caps.forEach(e => { n[e] = 0; });
    const r = Math.floor(m.t / 8);
    n[m.t] = (Math.abs(p) === 1 && ((p > 0 && r === 0) || (p < 0 && r === 7))) ? p * 2 : p;
    return n;
  }
  function dmEval(b, side) {
    let v = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq]; if (!p) continue;
      const r = Math.floor(sq / 8), c = sq % 8;
      let w = Math.abs(p) === 2 ? 320 : 100 + (p > 0 ? 7 - r : r) * 4 + (c > 1 && c < 6 ? 4 : 0);
      if (Math.abs(p) === 1 && (p > 0 ? r === 7 : r === 0)) w += 6;    // čuva zadnji red
      v += Math.sign(p) === side ? w : -w;
    }
    return v;
  }
  function dmSearch(b, side, depth, alpha, beta) {
    const ms = dmMoves(b, side);
    if (!ms.length) return -100000 - depth;
    if (depth <= 0 && !ms[0].caps.length) return dmEval(b, side);
    if (depth <= -4) return dmEval(b, side);
    for (const m of ms) {
      const v = -dmSearch(dmApply(b, m), -side, depth - 1, -beta, -alpha);
      if (v >= beta) return beta;
      if (v > alpha) alpha = v;
    }
    return alpha;
  }
  function dmBest(b, side, level) {
    const ms = dmMoves(b, side), depth = [1, 3, 5][level] || 3;
    let best = ms[0], bv = -1e12;
    ms.forEach(m => {
      let v = -dmSearch(dmApply(b, m), -side, depth - 1, -1e12, 1e12);
      v += level === 0 ? Math.random() * 90 - 45 : Math.random() * 3;
      if (v > bv) { bv = v; best = m; }
    });
    return best;
  }
  function dmDraw(ctx, M) {
    const S = DM_S, O = DM_O, fl = M.flip;
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, DM_W, DM_W);
    const pos = sq => { const r = Math.floor(sq / 8), c = sq % 8; return fl ? [O + (7 - c) * S, O + (7 - r) * S] : [O + c * S, O + r * S]; };
    for (let sq = 0; sq < 64; sq++) {
      const r = Math.floor(sq / 8), c = sq % 8, xy = pos(sq);
      ctx.fillStyle = (r + c) % 2 ? '#8b5a2b' : '#f1d9b5'; ctx.fillRect(xy[0], xy[1], S, S);
      if (M.last && M.last.indexOf(sq) >= 0) { ctx.fillStyle = 'rgba(250,204,21,.35)'; ctx.fillRect(xy[0], xy[1], S, S); }
      if (M.sel === sq) { ctx.fillStyle = 'rgba(59,130,246,.5)'; ctx.fillRect(xy[0], xy[1], S, S); }
    }
    for (let sq = 0; sq < 64; sq++) {
      const p = M.b[sq]; if (!p) continue;
      const xy = pos(sq), x = xy[0] + S / 2, y = xy[1] + S / 2, w = p > 0;
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(x + 2, y + 4, S * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = w ? '#f8fafc' : '#1f2937'; ctx.beginPath(); ctx.arc(x, y, S * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = w ? '#cbd5e1' : '#4b5563'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, S * 0.27, 0, Math.PI * 2); ctx.stroke();
      if (Math.abs(p) === 2) {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath(); ctx.moveTo(x - 14, y + 8); ctx.lineTo(x - 16, y - 8); ctx.lineTo(x - 7, y - 1); ctx.lineTo(x, y - 12); ctx.lineTo(x + 7, y - 1); ctx.lineTo(x + 16, y - 8); ctx.lineTo(x + 14, y + 8); ctx.closePath(); ctx.fill();
      }
    }
    (M.targets || []).forEach(sq => { const xy = pos(sq); ctx.fillStyle = 'rgba(34,197,94,.75)'; ctx.beginPath(); ctx.arc(xy[0] + S / 2, xy[1] + S / 2, S * 0.14, 0, Math.PI * 2); ctx.fill(); });
    if (M.cursor) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 5; ctx.strokeRect(O + M.cursor[0] * S + 2.5, O + M.cursor[1] * S + 2.5, S - 5, S - 5); }
  }
  const dmName = sq => 'abcdefgh'[sq % 8] + (8 - Math.floor(sq / 8));

  GAMES.push({
    viewSize: () => [DM_W, DM_W],
    viewDraw(ctx, inf, st, me) {
      const b = inf.b.split('').map(ch => ({ '.': 0, w: 1, W: 2, b: -1, B: -2 })[ch]);
      const ok = st.turn === me && st.cu ? st.cu.split(',').filter(Boolean).map(Number).map(c => inf.fl ? 63 - c : c) : [];
      dmDraw(ctx, { b, flip: me === 1, last: inf.l, sel: inf.s, targets: inf.s >= 0 ? ok.filter(x => !b[x]) : [] });
    },
    viewCell(lx, ly, st, me) {
      const c = Math.floor((lx - DM_O) / DM_S), r = Math.floor((ly - DM_O) / DM_S);
      if (c < 0 || c > 7 || r < 0 || r > 7) return -1;
      const sq = me === 1 ? (7 - r) * 8 + (7 - c) : r * 8 + c;
      return st.i && st.i.fl ? 63 - sq : sq;
    },
    id: 'dama', name: 'Dama', desc: 'Klasična dama na 64 polja: obvezno uzimanje, višestruki skokovi i leteća dama.', W: DM_W, H: DM_W,
    board: true, wins: true, noOff: true,
    intro: 'Kamenčići idu ukoso naprijed, a uzimaju preskakanjem naprijed i natrag. Uzimanje je obvezno i nastavlja se dok god je moguće. Kamenčić koji dođe do zadnjeg reda postaje dama; dama ide i uzima ukoso na bilo koju udaljenost. Gubi tko ostane bez figura ili poteza.',
    help: 'Strelice biraju polje · OK odabire kamenčić pa cilj · B / X odustaje · dodir na polje',
    seats: [{ label: 'Bijeli', color: '#f8fafc', name: 'Igrač 1', type: 'human' }, { label: 'Crni', color: '#1f2937', name: 'Igrač 2', type: 'cpu' }],
    options: { label: 'Težina', values: CH_LEVELS },
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu'), level = cfg.opt != null ? cfg.opt : 1;
      const flip = cfg.seats[0].type !== 'human' && cfg.seats[1].type === 'human';
      let b = dmInit(), side = 1, moves = dmMoves(b, 1), sel = -1, last = null, over = false, cpuT = 0.8, msg = '', quiet = 0, n = 1;
      const seat = () => side > 0 ? 0 : 1;
      const v2s = (x, y) => flip ? (7 - y) * 8 + (7 - x) : y * 8 + x;
      function apply(m) {
        const p = b[m.f];
        msg = names[seat()] + ': ' + m.path.map(dmName).join(m.caps.length ? '×' : '–') + (m.caps.length ? ' (uzima ' + m.caps.length + ')' : '');
        b = dmApply(b, m); last = m.path; sel = -1;
        if (Math.abs(b[m.t]) === 2 && Math.abs(p) === 1) msg += ' · nova dama!';
        g.fx(m.caps.length ? 'hit' : 'move');
        quiet = m.caps.length || Math.abs(p) === 1 ? 0 : quiet + 1;
        side = -side; if (side > 0) n++;
        moves = dmMoves(b, side);
        const mine = b.filter(x => Math.sign(x) === side).length;
        if (!moves.length) {
          over = true;
          const w = 1 - seat();
          return g.finish({ name: names[w], human: !cpu[w], text: names[w] + ' pobjeđuje – ' + names[seat()] + (mine ? ' nema dopuštenog poteza.' : ' je ostao bez kamenčića.') });
        }
        if (quiet >= 30) { over = true; return g.finish({ draw: true, title: 'Remi', text: '30 poteza zaredom samo damama i bez uzimanja.' }); }
        cpuT = 0.6;
      }
      function pick(x, y) {
        const sq = v2s(x, y);
        if (moves.some(m => m.f === sq)) { sel = sq; g.fx('move'); return; }
        if (sel >= 0) { const m = moves.find(mm => mm.f === sel && mm.t === sq); if (m) apply(m); }
      }
      const startSq = () => { const m = moves[0]; return m ? m.f : 0; };
      return {
        info() { return { b: b.map(p => ({ 0: '.', 1: 'w', 2: 'W', '-1': 'b', '-2': 'B' })[p]).join(''), l: last, s: sel, fl: flip ? 1 : 0, h: msg }; },
        update(dt) {
          if (over) return;
          const i = seat(), who = names[i] + ' (' + (i ? 'crni' : 'bijeli') + ')';
          const must = moves[0] && moves[0].caps.length ? ' · uzimanje je obvezno' : '';
          if (cpu[i]) {
            g.actions([], who + ' razmišlja…' + (msg ? ' · ' + msg : ''), i);
            cpuT -= dt;
            if (cpuT <= 0) { cpuT = 1e9; setTimeout(() => { if (!over) apply(dmBest(b, side, level)); }, 20); }
            return;
          }
          g.actions(sel >= 0 ? [{ label: 'Natrag', fn: () => { sel = -1; } }] : [], (sel >= 0 ? who + ' · odaberi cilj' : 'Na potezu: ' + who) + must + (msg ? ' · ' + msg : ''), i, {
            w: 8, h: 8,
            ok: (x, y) => { const sq = v2s(x, y); return moves.some(m => m.f === sq) || (sel >= 0 && moves.some(m => m.f === sel && m.t === sq)); },
            pick, cancel: () => { sel = -1; }, hit: (lx, ly) => [Math.floor((lx - DM_O) / DM_S), Math.floor((ly - DM_O) / DM_S)],
            pos: sel < 0 ? (q => flip ? [7 - q % 8, 7 - Math.floor(q / 8)] : [q % 8, Math.floor(q / 8)])(startSq()) : null
          });
        },
        draw(ctx) {
          dmDraw(ctx, { b, flip, last, sel, cursor: g.cursor(), targets: sel >= 0 ? moves.filter(m => m.f === sel).map(m => m.t) : [] });
        }
      };
    }
  });

  // ---------------- 14. Mlin ----------------
  const ML_PT = [[0, 0], [3, 0], [6, 0], [6, 3], [6, 6], [3, 6], [0, 6], [0, 3], [1, 1], [3, 1], [5, 1], [5, 3], [5, 5], [3, 5], [1, 5], [1, 3], [2, 2], [3, 2], [4, 2], [4, 3], [4, 4], [3, 4], [2, 4], [2, 3]];
  const ML_ADJ = ML_PT.map((_, i) => {
    const r = Math.floor(i / 8), k = i % 8, a = [r * 8 + (k + 1) % 8, r * 8 + (k + 7) % 8];
    if (k % 2) { if (r > 0) a.push((r - 1) * 8 + k); if (r < 2) a.push((r + 1) * 8 + k); }
    return a;
  });
  const ML_MILLS = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 8; k += 2) ML_MILLS.push([r * 8 + k, r * 8 + k + 1, r * 8 + (k + 2) % 8]);
  for (let k = 1; k < 8; k += 2) ML_MILLS.push([k, 8 + k, 16 + k]);
  const ML_U = 84, ML_O = 50, ML_W = ML_O * 2 + ML_U * 6, ML_H = ML_W + 84;
  const ML_COL = ['#f8fafc', '#1f2937'];
  const mlAt = (x, y) => ML_PT.findIndex(p => p[0] === x && p[1] === y);
  const mlInMill = (b, i) => ML_MILLS.some(m => m.indexOf(i) >= 0 && m.every(j => b[j] === b[i]));
  function mlRemovable(b, who) {   // koje protivničke figure (who = vlasnik) smiju se ukloniti
    const all = b.map((v, i) => v === who ? i : -1).filter(i => i >= 0);
    const free = all.filter(i => !mlInMill(b, i));
    return free.length ? free : all;
  }
  function mlMoves(b, p, inHand, count) {   // { f (-1 = postavljanje), t }
    const out = [];
    if (inHand > 0) { b.forEach((v, i) => { if (v < 0) out.push({ f: -1, t: i }); }); return out; }
    const fly = count === 3;
    b.forEach((v, i) => { if (v !== p) return; (fly ? b.map((_, j) => j) : ML_ADJ[i]).forEach(j => { if (b[j] < 0) out.push({ f: i, t: j }); }); });
    return out;
  }
  function mlCpu(b, p, inHand, counts) {
    const ms = mlMoves(b, p, inHand[p], counts[p]);
    const makes = (bb, m, who) => { const n = bb.slice(); if (m.f >= 0) n[m.f] = -1; n[m.t] = who; return { n, mill: mlInMill(n, m.t) }; };
    let best = ms[0], bv = -1e9;
    ms.forEach(m => {
      const r = makes(b, m, p);
      let v = r.mill ? 100 : 0;
      // spriječi protivnikov mlin
      const opp = 1 - p;
      mlMoves(r.n, opp, inHand[opp], counts[opp]).forEach(om => { if (makes(r.n, om, opp).mill) v -= 60; });
      // potencijalni mlinovi: dvije moje i prazno
      ML_MILLS.forEach(ml => { const mine = ml.filter(j => r.n[j] === p).length, e = ml.filter(j => r.n[j] < 0).length; if (mine === 2 && e === 1) v += 12; });
      v += ML_ADJ[m.t].length * 2 + Math.random() * 4;
      if (v > bv) { bv = v; best = m; }
    });
    return best;
  }
  function mlCpuRemove(b, p) {
    const opts = mlRemovable(b, 1 - p);
    let best = opts[0], bv = -1e9;
    opts.forEach(i => {
      let v = Math.random();
      ML_MILLS.forEach(ml => { if (ml.indexOf(i) >= 0) { const o = ml.filter(j => b[j] === 1 - p).length, e = ml.filter(j => b[j] < 0).length; if (o === 2 && e === 1) v += 20; } });
      v += ML_ADJ[i].filter(j => b[j] < 0).length * 2;
      if (v > bv) { bv = v; best = i; }
    });
    return best;
  }
  function mlDraw(ctx, M) {
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, ML_W, ML_H);
    const X = i => ML_O + ML_PT[i][0] * ML_U, Y = i => ML_O + ML_PT[i][1] * ML_U;
    ctx.fillStyle = '#d6a96a'; rr(ctx, ML_O - 34, ML_O - 34, ML_U * 6 + 68, ML_U * 6 + 68, 16); ctx.fill();
    ctx.strokeStyle = '#5b3a1a'; ctx.lineWidth = 5;
    for (let r = 0; r < 3; r++) { const a = ML_O + r * ML_U, s = (6 - 2 * r) * ML_U; ctx.strokeRect(a, a, s, s); }
    for (let k = 1; k < 8; k += 2) { ctx.beginPath(); ctx.moveTo(X(k), Y(k)); ctx.lineTo(X(16 + k), Y(16 + k)); ctx.stroke(); }
    for (let i = 0; i < 24; i++) {
      const x = X(i), y = Y(i), v = M.b[i];
      ctx.fillStyle = '#5b3a1a'; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
      if (M.last && M.last.indexOf(i) >= 0) { ctx.strokeStyle = 'rgba(250,204,21,.9)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 34, 0, Math.PI * 2); ctx.stroke(); }
      if (v >= 0) {
        ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(x + 2, y + 4, 27, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = ML_COL[v]; ctx.beginPath(); ctx.arc(x, y, 27, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = v ? '#4b5563' : '#cbd5e1'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 19, 0, Math.PI * 2); ctx.stroke();
        if (M.rem && M.rem.indexOf(i) >= 0) { ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 12, y - 12); ctx.lineTo(x + 12, y + 12); ctx.moveTo(x + 12, y - 12); ctx.lineTo(x - 12, y + 12); ctx.stroke(); }
      }
      if (M.sel === i) { ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, 31, 0, Math.PI * 2); ctx.stroke(); }
      if (M.targets && M.targets.indexOf(i) >= 0) { ctx.fillStyle = 'rgba(34,197,94,.85)'; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); }
    }
    if (M.cursor) { const i = mlAt(M.cursor[0], M.cursor[1]); const x = ML_O + M.cursor[0] * ML_U, y = ML_O + M.cursor[1] * ML_U; ctx.strokeStyle = theme.accent; ctx.lineWidth = 5; ctx.strokeRect(x - 36, y - 36, 72, 72); void i; }
    // figure u ruci
    for (let p = 0; p < 2; p++) {
      const y = ML_H - 24, x0 = p ? ML_W - 26 : 26;
      for (let k = 0; k < M.hand[p]; k++) { const x = p ? x0 - k * 24 : x0 + k * 24; ctx.fillStyle = ML_COL[p]; ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2; ctx.stroke(); }
    }
    text(ctx, M.foot || '', ML_W / 2, ML_H - 56, 13, theme.muted, 'center', 700);
  }

  GAMES.push({
    viewSize: () => [ML_W, ML_H],
    viewDraw(ctx, inf, st) {
      const ok = st.cu ? st.cu.split(',').filter(Boolean).map(Number).map(c => mlAt(c % 7, Math.floor(c / 7))) : [];
      mlDraw(ctx, { b: inf.b.split('').map(c => c === '.' ? -1 : +c), last: inf.l, sel: inf.s, hand: inf.hd, rem: inf.ph === 'remove' ? ok : null, targets: inf.s >= 0 ? ok.filter(i => inf.b[i] === '.') : null, foot: '' });
    },
    viewCell(lx, ly) {
      const x = Math.round((lx - ML_O) / ML_U), y = Math.round((ly - ML_O) / ML_U);
      return x >= 0 && x < 7 && y >= 0 && y < 7 ? y * 7 + x : -1;
    },
    id: 'mlin', name: 'Mlin', desc: 'Postavi devet figura, slaži mlinove i uzimaj protivniku figure.', W: ML_W, H: ML_H,
    board: true, wins: true, noOff: true,
    intro: 'Svaki igrač najprije naizmjence postavlja 9 figura, a zatim ih pomiče na susjedno slobodno mjesto. Tri figure u liniji čine mlin i tada uzimaš jednu protivničku figuru (najprije one koje nisu u mlinu). Tko ostane s tri figure, smije skakati bilo kamo. Gubi tko ima manje od tri figure ili se ne može pomaknuti.',
    help: 'Strelice biraju mjesto · OK postavlja / odabire / uzima · B / X odustaje · dodir na mjesto',
    seats: [{ label: 'Bijeli', color: ML_COL[0], name: 'Igrač 1', type: 'human' }, { label: 'Crni', color: ML_COL[1], name: 'Igrač 2', type: 'cpu' }],
    create(g, cfg) {
      const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu');
      const b = Array(24).fill(-1), hand = [9, 9];
      let turn = 0, phase = 'move', sel = -1, last = null, over = false, cpuT = 0.8, msg = '', quiet = 0;
      const count = p => b.filter(v => v === p).length + hand[p];
      const onBoard = p => b.filter(v => v === p).length;
      function next() {
        turn = 1 - turn; sel = -1; phase = 'move'; cpuT = 0.6;
        if (count(turn) < 3) return end(1 - turn, names[turn] + ' ima manje od tri figure.');
        if (!mlMoves(b, turn, hand[turn], onBoard(turn)).length) return end(1 - turn, names[turn] + ' se ne može pomaknuti.');
        if (quiet >= 60) { over = true; g.finish({ draw: true, title: 'Remi', text: '60 poteza bez novog mlina.' }); }
      }
      function end(w, why) { over = true; g.fx('win'); g.finish({ name: names[w], human: !cpu[w], text: names[w] + ' pobjeđuje. ' + why }); }
      function move(m) {
        if (m.f >= 0) b[m.f] = -1; else hand[turn]--;
        b[m.t] = turn; last = m.f >= 0 ? [m.f, m.t] : [m.t];
        g.fx('move');
        msg = names[turn] + (m.f < 0 ? ' postavlja figuru' : ' pomiče figuru');
        if (mlInMill(b, m.t) && mlRemovable(b, 1 - turn).length) { phase = 'remove'; msg = names[turn] + ' slaže mlin!'; g.fx('point'); quiet = 0; cpuT = 0.7; return; }
        if (!hand[0] && !hand[1]) quiet++;
        next();
      }
      function remove(i) {
        b[i] = -1; last = [i]; g.fx('hit');
        msg = names[turn] + ' uzima figuru';
        next();
      }
      const P = (x, y) => mlAt(x, y);
      function pick(x, y) {
        const i = P(x, y); if (i < 0) return;
        if (phase === 'remove') { if (mlRemovable(b, 1 - turn).indexOf(i) >= 0) remove(i); return; }
        const ms = mlMoves(b, turn, hand[turn], onBoard(turn));
        if (hand[turn] > 0) { if (b[i] < 0) move({ f: -1, t: i }); return; }
        if (b[i] === turn && ms.some(m => m.f === i)) { sel = i; g.fx('move'); return; }
        if (sel >= 0) { const m = ms.find(mm => mm.f === sel && mm.t === i); if (m) move(m); }
      }
      return {
        info() { return { b: b.map(v => v < 0 ? '.' : v).join(''), l: last, s: sel, hd: hand, ph: phase }; },
        update(dt) {
          if (over) return;
          const who = names[turn] + ' (' + (turn ? 'crni' : 'bijeli') + ')';
          if (cpu[turn]) {
            g.actions([], who + ' razmišlja…' + (msg ? ' · ' + msg : ''), turn);
            cpuT -= dt;
            if (cpuT <= 0) { cpuT = 1e9; setTimeout(() => { if (over) return; if (phase === 'remove') remove(mlCpuRemove(b, turn)); else move(mlCpu(b, turn, hand, [onBoard(0), onBoard(1)])); }, 20); }
            return;
          }
          const ms = phase === 'remove' ? [] : mlMoves(b, turn, hand[turn], onBoard(turn));
          const what = phase === 'remove' ? 'uzmi protivničku figuru' : hand[turn] > 0 ? 'postavi figuru (još ' + hand[turn] + ')' : sel >= 0 ? 'odaberi kamo' : onBoard(turn) === 3 ? 'odaberi figuru – smiješ skakati' : 'odaberi figuru';
          g.actions(sel >= 0 ? [{ label: 'Natrag', fn: () => { sel = -1; } }] : [], who + ' · ' + what + (msg ? ' · ' + msg : ''), turn, {
            w: 7, h: 7,
            ok: (x, y) => {
              const i = P(x, y); if (i < 0) return false;
              if (phase === 'remove') return mlRemovable(b, 1 - turn).indexOf(i) >= 0;
              if (hand[turn] > 0) return b[i] < 0;
              return (b[i] === turn && ms.some(m => m.f === i)) || (sel >= 0 && ms.some(m => m.f === sel && m.t === i));
            },
            pick, cancel: () => { sel = -1; },
            hit: (lx, ly) => [Math.round((lx - ML_O) / ML_U), Math.round((ly - ML_O) / ML_U)]
          });
        },
        draw(ctx) {
          const c = g.cursor();
          const ms = phase === 'remove' || sel < 0 ? [] : mlMoves(b, turn, hand[turn], onBoard(turn)).filter(m => m.f === sel).map(m => m.t);
          mlDraw(ctx, { b, last, sel, hand, cursor: c, targets: ms, rem: phase === 'remove' && !cpu[turn] ? mlRemovable(b, 1 - turn) : null, foot: names[0] + ' ' + count(0) + ' · ' + names[1] + ' ' + count(1) });
        }
      };
    }
  });

  // ---------------- Talijanske (trevizanske) karte: briškula i trešeta ----------------
  // karta c = boja * 10 + r; r: 0 A, 1 2, 2 3, 3 4, 4 5, 5 6, 6 7, 7 fanat, 8 konj, 9 kralj
  const IT_RANK = ['A', '2', '3', '4', '5', '6', '7', 'F', 'C', 'K'];
  const IT_RNAME = ['as', 'duja', 'trica', 'četvorka', 'petica', 'šestica', 'sedmica', 'fanat', 'konj', 'kralj'];
  const IT_SUIT = ['kupe', 'dinari', 'špade', 'baštoni'];
  const IT_SCOL = ['#dc2626', '#ca8a04', '#2563eb', '#15803d'];
  const IT_EMO = ['🏆', '🪙', '⚔️', '🪵'];
  const itS = c => Math.floor(c / 10), itR = c => c % 10;
  const itName = c => IT_RNAME[itR(c)] + ' ' + IT_SUIT[itS(c)];
  function itSuit(ctx, s, x, y, z) {
    ctx.save(); ctx.translate(x, y); ctx.scale(z, z);
    ctx.fillStyle = IT_SCOL[s]; ctx.strokeStyle = IT_SCOL[s]; ctx.lineWidth = 2;
    if (s === 0) { ctx.beginPath(); ctx.moveTo(-9, -9); ctx.lineTo(9, -9); ctx.quadraticCurveTo(9, 3, 2, 4); ctx.lineTo(2, 8); ctx.lineTo(6, 10); ctx.lineTo(-6, 10); ctx.lineTo(-2, 8); ctx.lineTo(-2, 4); ctx.quadraticCurveTo(-9, 3, -9, -9); ctx.fill(); }
    if (s === 1) { ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fde68a'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill(); }
    if (s === 2) { ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(3, 4); ctx.lineTo(-3, 4); ctx.closePath(); ctx.fill(); ctx.fillRect(-7, 4, 14, 3); ctx.fillRect(-1.5, 7, 3, 5); }
    if (s === 3) { ctx.lineCap = 'round'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-6, 10); ctx.lineTo(5, -9); ctx.stroke(); ctx.beginPath(); ctx.arc(5, -9, 4.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  function itCard(ctx, c, x, y, w, hgt, opt) {
    opt = opt || {};
    ctx.save();
    if (opt.lift) y -= 18;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; rr(ctx, x + 2, y + 3, w, hgt, 8); ctx.fill();
    if (c == null) {
      const g2 = ctx.createLinearGradient(x, y, x + w, y + hgt); g2.addColorStop(0, '#7f1d1d'); g2.addColorStop(1, '#b45309');
      ctx.fillStyle = g2; rr(ctx, x, y, w, hgt, 8); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; rr(ctx, x + 5, y + 5, w - 10, hgt - 10, 5); ctx.stroke();
      ctx.restore(); return;
    }
    ctx.fillStyle = opt.dim ? '#d6d3d1' : '#fffbeb'; rr(ctx, x, y, w, hgt, 8); ctx.fill();
    if (opt.sel) { ctx.strokeStyle = theme.accent; ctx.lineWidth = 4; rr(ctx, x - 2, y - 2, w + 4, hgt + 4, 10); ctx.stroke(); }
    const s = itS(c), col = IT_SCOL[s];
    text(ctx, IT_RANK[itR(c)], x + 9, y + 15, w * 0.27, col, 'left', 800);
    itSuit(ctx, s, x + w / 2, y + hgt * 0.58, w / 34);
    if (opt.trump) { ctx.fillStyle = 'rgba(250,204,21,.95)'; rr(ctx, x + w - 16, y + 6, 10, 10, 3); ctx.fill(); }
    ctx.restore();
  }
  const IT_W = 1000, IT_H = 640, IT_CW = 66, IT_CH = 100;
  // M: { seats: [{n}] (4 mjesta, null = nema), act: [aktivna mjesta], hands[4] (null skriveno), counts[4], trick [{p,c}], turn, me, tr (adut ili -1),
  //      trumpCard, deck, sc: [{lab, v}], msg, sel, legal, head }
  function itTable(ctx, M, W, H) {
    ctx.fillStyle = '#0f3d2e'; ctx.fillRect(0, 0, W, H);
    const g2 = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7); g2.addColorStop(0, 'rgba(255,255,255,.08)'); g2.addColorStop(1, 'rgba(0,0,0,.35)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    const act = M.act, n = act.length, mi = Math.max(0, act.indexOf(M.me));
    const relPos = p => { const k = (act.indexOf(p) - mi + n) % n; return n === 2 ? [0, 2][k] : n === 3 ? [0, 1, 3][k] : k; };   // 0 dolje, 1 lijevo, 2 gore, 3 desno
    const spots = [[W / 2, H - 70], [90, H / 2 - 20], [W / 2, 58], [W - 90, H / 2 - 20]];
    const tspots = [[W / 2 - IT_CW / 2, H / 2 + 8], [W / 2 - IT_CW * 1.8, H / 2 - IT_CH / 2 - 12], [W / 2 - IT_CW / 2, H / 2 - IT_CH - 30], [W / 2 + IT_CW * 0.8, H / 2 - IT_CH / 2 - 12]];
    // bodovi
    ctx.fillStyle = 'rgba(0,0,0,.35)'; rr(ctx, 14, 14, 250, 24 + M.sc.length * 26, 12); ctx.fill();
    M.sc.forEach((r, k) => { text(ctx, r.lab.slice(0, 24), 30, 34 + k * 26, 13, '#d1fae5', 'left', 800); text(ctx, String(r.v), 250, 34 + k * 26, 17, '#fff', 'right', 800); });
    if (M.head) text(ctx, M.head, 30, 34 + M.sc.length * 26, 12, '#a7f3d0', 'left', 600);
    // adut i špil
    if (M.deck > 0 && M.trumpCard != null) {
      ctx.fillStyle = 'rgba(0,0,0,.3)'; rr(ctx, W - 176, 14, 162, 136, 12); ctx.fill();
      itCard(ctx, M.trumpCard, W - 166, 24, 60, 92, {});
      itCard(ctx, null, W - 94, 24, 60, 92); text(ctx, String(M.deck), W - 64, 70, 18, '#fff', 'center', 800);
      text(ctx, 'adut', W - 136, 134, 12, '#a7f3d0', 'center', 700);
      text(ctx, 'u špilu', W - 64, 134, 12, '#a7f3d0', 'center', 700);
    } else if (M.deck > 0) {
      ctx.fillStyle = 'rgba(0,0,0,.3)'; rr(ctx, W - 104, 14, 90, 136, 12); ctx.fill();
      itCard(ctx, null, W - 89, 24, 60, 92); text(ctx, String(M.deck), W - 59, 70, 18, '#fff', 'center', 800);
      text(ctx, 'u špilu', W - 59, 134, 12, '#a7f3d0', 'center', 700);
    } else if (M.tr >= 0) {
      ctx.fillStyle = 'rgba(0,0,0,.3)'; rr(ctx, W - 130, 14, 116, 60, 12); ctx.fill();
      text(ctx, 'Adut', W - 90, 44, 13, '#a7f3d0', 'center', 700); itSuit(ctx, M.tr, W - 44, 44, 0.9);
    }
    act.forEach(p => {
      const r = relPos(p), sp = spots[r], hand = M.hands[p], cnt = M.counts[p], on = p === M.turn;
      const nm = M.seats[p] ? M.seats[p].n : '';
      if (r === 0 && hand) {
        const total = hand.length, cw = Math.min(IT_CW + 10, (W - 200) / Math.max(1, total)), x0 = W / 2 - (cw * (total - 1) + IT_CW) / 2;
        hand.forEach((c, k) => itCard(ctx, c, x0 + k * cw, H - IT_CH - 34, IT_CW, IT_CH, { sel: M.sel === c, lift: M.sel === c, dim: M.legal && M.legal.indexOf(c) < 0, trump: itS(c) === M.tr }));
        ctx.fillStyle = on ? theme.accent : 'rgba(0,0,0,.4)'; rr(ctx, W / 2 - 90, H - 30, 180, 24, 12); ctx.fill();
        text(ctx, nm, W / 2, H - 18, 13, on ? '#111' : '#fff', 'center', 800);
        return;
      }
      const fan = Math.min(cnt, 13), dir = r === 1 || r === 3, step = Math.min(10, 100 / Math.max(1, fan - 1));
      for (let k = 0; k < fan; k++) {
        if (dir) itCard(ctx, null, sp[0] - 26 + (r === 1 ? -10 : 10), sp[1] - 60 + k * step, 52, 76);
        else itCard(ctx, null, sp[0] - (fan * 12) / 2 + k * 12 - 14, sp[1] - 34, 52, 76);
      }
      const ly = dir ? sp[1] + 120 : (r === 2 ? sp[1] + 56 : sp[1] + 50);
      ctx.fillStyle = on ? theme.accent : 'rgba(0,0,0,.45)'; rr(ctx, sp[0] - 80, ly - 12, 160, 24, 12); ctx.fill();
      text(ctx, nm, sp[0], ly, 13, on ? '#111' : '#fff', 'center', 800);
    });
    M.trick.forEach(t => { const sp = tspots[relPos(t.p)]; itCard(ctx, t.c, sp[0], sp[1], IT_CW, IT_CH, { trump: itS(t.c) === M.tr }); });
    if (M.msg) { ctx.fillStyle = 'rgba(0,0,0,.45)'; rr(ctx, W / 2 - 250, H / 2 + IT_CH + 18, 500, 30, 15); ctx.fill(); text(ctx, M.msg.slice(0, 76), W / 2, H / 2 + IT_CH + 33, 13, '#fff', 'center', 700); }
  }
  // zajednički kostur kartaške igre za 2–4 igrača (mjesta koja su „Nema” preskaču se)
  function itGame(spec) {
    return {
      viewSize: () => [IT_W, IT_H],
      viewDraw(ctx, inf, st, me) {
        itTable(ctx, { seats: st.seats, act: inf.ac, hands: inf.h.map((x, p) => p === me ? x : null), counts: inf.h.map(x => x ? x.length : 0), trick: inf.t, turn: st.turn, me, tr: inf.tr,
          trumpCard: inf.tc, deck: inf.dk, sc: inf.sc, head: inf.hd, msg: inf.m, sel: null, legal: st.turn === me ? inf.lg : null }, IT_W, IT_H);
      },
      infoFirst: true,
      ctrlInfo(inf, me) {
        const frag = h('div');
        const hand = h('div', 'g-ctrl-card');
        hand.append(h('div', 'g-ctrl-sub', 'Tvoje karte' + (inf.tr >= 0 ? ' · adut ' + IT_SUIT[inf.tr] + ' ' + IT_EMO[inf.tr] : '')));
        const row = h('div', 'g-hand');
        (inf.h[me] || []).forEach(c => {
          const k = h('div', 'g-pcard' + (itS(c) === 0 ? ' red' : '') + (itS(c) === inf.tr ? ' trump' : '') + (inf.lg && inf.lg.indexOf(c) < 0 ? ' dim' : ''));
          k.innerHTML = '<b>' + IT_RANK[itR(c)] + '</b><span>' + IT_EMO[itS(c)] + '</span>';
          row.append(k);
        });
        hand.append(row); frag.append(hand);
        const box = h('div', 'g-ctrl-card g-ctrl-msg'); box.textContent = inf.m || ''; frag.append(box);
        return frag;
      },
      W: IT_W, H: IT_H,
      board: true, wins: true, minPlayers: 2,
      help: 'Strelice biraju kartu · OK je igra · dodir na kartu',
      seats: ['Jug', 'Zapad', 'Sjever', 'Istok'].map((l, i) => ({ label: l, color: ['#ef4444', '#3b82f6', '#f97316', '#06b6d4'][i], name: 'Igrač ' + (i + 1), type: i === 0 ? 'human' : i === 2 ? 'cpu' : 'off' })),
      ...spec,
      create(g, cfg) {
        const names = cfg.seats.map(x => x.name), cpu = cfg.seats.map(x => x.type === 'cpu');
        const act = [0, 1, 2, 3].filter(i => cfg.seats[i].type !== 'off');
        const n = act.length, teams = n === 4;
        const kind = i => g.seatKind(i);
        const nextP = p => act[(act.indexOf(p) + 1) % n];
        const teamOf = p => teams ? p % 2 : p;
        const sideName = t => teams ? names[t] + ' i ' + names[t + 2] : names[t];
        const S = { hands: [[], [], [], []], deck: [], trick: [], played: [], tr: -1, trumpCard: null, turn: act[0], dealer: act[n - 1], msg: '', wait: 0, phase: 'play', revealed: -1, cpuT: 1, over: false };
        const localHumans = () => act.filter(i => kind(i) === 'human');
        const showHand = p => { const lh = localHumans(); return lh.indexOf(p) >= 0 && (lh.length === 1 || S.revealed === p); };
        const viewer = () => { const lh = localHumans(); return lh.length === 1 ? lh[0] : (lh.indexOf(S.turn) >= 0 && S.revealed === S.turn ? S.turn : (lh.length ? lh[0] : act[0])); };
        const rules = spec.rules({ g, names, cpu, act, n, teams, teamOf, sideName, nextP, S, opt: cfg.opt });
        const legalOf = p => rules.legal(S.hands[p], S.trick);
        function play(c) {
          const hd = S.hands[S.turn];
          if (legalOf(S.turn).indexOf(c) < 0) return;
          hd.splice(hd.indexOf(c), 1); S.trick.push({ p: S.turn, c }); S.played.push(c); g.fx('move');
          S.revealed = -1;
          if (S.trick.length === n) { S.wait = 1.3; S.phase = 'trick'; } else { S.turn = nextP(S.turn); S.cpuT = 0.8; }
        }
        rules.deal();
        return {
          info() {
            return { ac: act, h: S.hands, t: S.trick, tr: S.tr, tc: S.trumpCard, dk: S.deck.length, sc: rules.score(), hd: rules.head ? rules.head() : '', m: S.msg,
              lg: S.phase === 'play' && S.wait <= 0 ? legalOf(S.turn) : null };
          },
          update(dt) {
            if (S.over) return;
            if (S.wait > 0) {
              S.wait -= dt;
              if (S.wait <= 0) { if (S.phase === 'trick') rules.collect(); else if (S.phase === 'handEnd') rules.deal(); }
              return g.actions([], S.msg, S.turn);
            }
            if (S.over) return;
            const p = S.turn, who = names[p];
            if (cpu[p]) {
              g.actions([], who + ' (računalo) igra…' + (S.msg ? ' · ' + S.msg : ''), p);
              S.cpuT -= dt;
              if (S.cpuT <= 0) play(rules.cpu(p));
              return;
            }
            if (kind(p) === 'human' && localHumans().length > 1 && S.revealed !== p) return g.actions([{ label: 'Prikaži karte (' + who + ')', fn: () => { S.revealed = p; }, primary: true }], 'Na redu je ' + who + ' – ostali neka ne gledaju!', p);
            const lg = legalOf(p);
            g.actions(S.hands[p].map(c => ({ label: itName(c), fn: () => play(c), disabled: lg.indexOf(c) < 0 })), who + ' · tvoj red' + (S.msg ? ' · ' + S.msg : ''), p);
            if (g.pointer.tap && showHand(p)) {
              g.pointer.tap = false;
              const hd = S.hands[p], cw = Math.min(IT_CW + 10, (IT_W - 200) / Math.max(1, hd.length)), x0 = IT_W / 2 - (cw * (hd.length - 1) + IT_CW) / 2;
              if (g.pointer.y > IT_H - IT_CH - 60) { for (let k = hd.length - 1; k >= 0; k--) { if (g.pointer.x >= x0 + k * cw && g.pointer.x <= x0 + k * cw + IT_CW) { if (lg.indexOf(hd[k]) >= 0) play(hd[k]); break; } } }
            }
          },
          draw(ctx) {
            const v = viewer(), sel = !cpu[S.turn] && showHand(S.turn) && S.phase === 'play' && S.wait <= 0 ? S.hands[S.turn][g.actionSel()] : null;
            itTable(ctx, { seats: names.map((nm, i) => cfg.seats[i].type === 'off' ? null : { n: nm }), act, hands: [0, 1, 2, 3].map(p => showHand(p) ? S.hands[p] : null), counts: S.hands.map(x => x.length),
              trick: S.trick, turn: S.turn, me: v, tr: S.tr, trumpCard: S.trumpCard, deck: S.deck.length, sc: rules.score(), head: rules.head ? rules.head() : '', msg: S.msg, sel, legal: sel != null ? legalOf(S.turn) : null }, IT_W, IT_H);
          }
        };
      }
    };
  }
  // ---- Briškula ----
  const BR_STR = [10, 1, 9, 2, 3, 4, 5, 6, 7, 8];      // jačina: A > 3 > K > C > F > 7 > 6 > 5 > 4 > 2
  const BR_PTS = [11, 0, 10, 0, 0, 0, 0, 2, 3, 4];
  const brWinner = (trick, tr) => { let w = 0; for (let k = 1; k < trick.length; k++) { const a = trick[w].c, b = trick[k].c; if ((itS(b) === itS(a) && BR_STR[itR(b)] > BR_STR[itR(a)]) || (itS(b) === tr && itS(a) !== tr)) w = k; } return w; };
  GAMES.push(itGame({
    id: 'briskula', name: 'Briškula', desc: 'Dalmatinska klasika s trevizanskim kartama: adut, štihovi i 61 bod za pobjedu.',
    intro: 'Igraju 2, 3 ili 4 igrača (četvorica u parovima: Jug i Sjever protiv Zapada i Istoka). Svatko ima 3 karte, a zadnja karta špila određuje aduta. Boja se ne mora poštovati. Štih nosi najjača karta tražene boje ili najjači adut, a nakon svakog štiha igrači vuku po kartu. Bodovi: as 11, trica 10, kralj 4, konj 3, fanat 2 – ukupno 120. Pobjeđuje tko skupi više od 60.',
    rules(R) {
      const { g, names, cpu, act, n, teams, teamOf, sideName, nextP, S } = R;
      let pts = [0, 0, 0, 0];
      function draw() {
        let p = S.lastWin != null ? S.lastWin : nextP(S.dealer);
        for (let k = 0; k < n; k++) { if (S.deck.length) S.hands[p].push(S.deck.shift()); else if (S.trumpCard != null && !S.trumpTaken) { S.hands[p].push(S.trumpCard); S.trumpTaken = true; } p = nextP(p); }
        S.hands.forEach(hd => hd.sort((a, b) => itS(a) - itS(b) || BR_STR[itR(a)] - BR_STR[itR(b)]));
      }
      return {
        deal() {
          let deck = shuffle(Array.from({ length: 40 }, (_, k) => k));
          if (n === 3) deck = deck.filter(c => c !== 21);            // u troje: bez duje špada
          S.trumpCard = deck.pop(); S.tr = itS(S.trumpCard); S.trumpTaken = false;
          S.deck = deck; S.hands = [[], [], [], []]; S.trick = []; S.played = []; S.lastWin = null;
          for (let r = 0; r < 3; r++) draw();
          S.turn = nextP(S.dealer); S.phase = 'play'; S.cpuT = 1;
          S.msg = 'Adut je ' + IT_SUIT[S.tr] + ' (' + itName(S.trumpCard) + ').';
        },
        legal: hand => hand.slice(),
        collect() {
          const wi = brWinner(S.trick, S.tr), w = S.trick[wi].p, got = S.trick.reduce((a, t) => a + BR_PTS[itR(t.c)], 0);
          pts[teamOf(w)] += got;
          S.msg = names[w] + ' nosi štih' + (got ? ' (+' + got + ')' : '') + '.';
          S.trick = []; S.lastWin = w;
          draw();
          if (!S.hands.some(hd => hd.length)) return this.end();
          S.turn = w; S.phase = 'play'; S.cpuT = 0.9;
        },
        end() {
          S.over = true;
          const sides = teams ? [0, 1] : act;
          const best = sides.slice().sort((a, b) => pts[b] - pts[a]);
          if (pts[best[0]] === pts[best[1]]) return g.finish({ draw: true, title: 'Neriješeno', text: 'Obje strane imaju po ' + pts[best[0]] + ' bodova.' });
          const t = best[0], members = teams ? [t, t + 2] : [t];
          g.fx('win');
          return g.finish({ name: sideName(t), human: members.some(p => !cpu[p]), winners: members.filter(p => !cpu[p]).map(p => names[p]),
            text: sideName(t) + ' ' + (teams ? 'pobjeđuju' : 'pobjeđuje') + ' s ' + pts[t] + ' bodova. ' + sides.map(s => sideName(s) + ' ' + pts[s]).join(' · ') });
        },
        score: () => (teams ? [0, 1] : act).map(s => ({ lab: sideName(s), v: pts[s] })),
        head: () => 'briškula · ukupno 120 bodova',
        cpu(p) {
          const hd = S.hands[p], tr = S.tr, tk = S.trick;
          const val = c => BR_PTS[itR(c)] + (itS(c) === tr ? 6 + BR_STR[itR(c)] * 0.5 : BR_STR[itR(c)] * 0.1);
          const cheap = arr => arr.slice().sort((a, b) => val(a) - val(b))[0];
          if (!tk.length) return cheap(hd.filter(c => itS(c) !== tr && BR_PTS[itR(c)] < 10).length ? hd.filter(c => itS(c) !== tr && BR_PTS[itR(c)] < 10) : hd);
          const wi = brWinner(tk, tr), wc = tk[wi].c, wp = tk[wi].p, lastToPlay = tk.length === n - 1;
          const onPts = tk.reduce((a, t) => a + BR_PTS[itR(t.c)], 0);
          if (teams && teamOf(wp) === teamOf(p) && (lastToPlay || itS(wc) === tr || BR_STR[itR(wc)] >= 9)) {
            const give = hd.filter(c => itS(c) !== tr).sort((a, b) => BR_PTS[itR(b)] - BR_PTS[itR(a)]);
            return give.length ? give[0] : cheap(hd);
          }
          const beats = hd.filter(c => brWinner(tk.concat([{ p, c }]), tr) === tk.length);
          const sameSuit = beats.filter(c => itS(c) === itS(wc) && itS(c) !== tr);
          if (sameSuit.length) return cheap(sameSuit);
          if (beats.length && (onPts >= 10 || (lastToPlay && onPts >= 3) || S.deck.length < n)) return cheap(beats);
          const lisci = hd.filter(c => !BR_PTS[itR(c)] && itS(c) !== tr);
          return lisci.length ? cheap(lisci) : cheap(hd);
        }
      };
    }
  }));
  // ---- Trešeta ----
  const TR_STR = [7, 8, 9, 0, 1, 2, 3, 4, 5, 6];       // jačina: 3 > 2 > A > K > C > F > 7 > 6 > 5 > 4
  const TR_THIRDS = [3, 1, 1, 0, 0, 0, 0, 1, 1, 1];     // as 1 bod, figure, dvojke i trice po 1/3
  const trWinner = trick => { let w = 0; for (let k = 1; k < trick.length; k++) { const a = trick[w].c, b = trick[k].c; if (itS(b) === itS(a) && TR_STR[itR(b)] > TR_STR[itR(a)]) w = k; } return w; };
  const TR_TARGETS = [[21, 'Do 21'], [31, 'Do 31'], [41, 'Do 41']];
  function trAkuze(hand) {    // akuže: napolitana (A, 2, 3 iste boje) 3 boda; tri ili četiri asa/duje/trice 3 ili 4 boda
    const out = [];
    for (let s = 0; s < 4; s++) if ([0, 1, 2].every(r => hand.indexOf(s * 10 + r) >= 0)) out.push({ v: 3, t: 'napolitana ' + IT_SUIT[s] });
    [[0, 'asa'], [1, 'duje'], [2, 'trice']].forEach(([r, nm]) => { const k = [0, 1, 2, 3].filter(s => hand.indexOf(s * 10 + r) >= 0).length; if (k >= 3) out.push({ v: k, t: k + ' ' + nm }); });
    return out;
  }
  GAMES.push(itGame({
    id: 'treseta', name: 'Trešeta', desc: 'Trešeta bez aduta: poštuj boju, skupljaj aseve i figure, s akužama, do 21, 31 ili 41.',
    options: { label: 'Igra se', values: TR_TARGETS, def: 1 },
    intro: 'Igraju 2, 3 ili 4 igrača (četvorica u parovima: Jug i Sjever protiv Zapada i Istoka). Nema aduta i boja se mora poštovati. Jačina: trica, duja, as, kralj, konj, fanat, 7 … 4. As vrijedi 1 bod, a trica, duja i figure po trećinu boda; zadnji štih nosi još 1 bod. Akuže (napolitana, tri ili četiri asa, duje ili trice) zbrajaju se automatski na početku ruke. U dvoje se nakon svakog štiha vuče iz špila.',
    rules(R) {
      const { g, names, cpu, act, n, teams, teamOf, sideName, nextP, S } = R;
      let total = [0, 0, 0, 0], thirds = [0, 0, 0, 0], ak = [0, 0, 0, 0], lastPts = [0, 0, 0, 0], goal = 31, handNo = 0;
      const sides = () => teams ? [0, 1] : act;
      const handPts = s => Math.floor(thirds[s] / 3) + ak[s];
      const rule = {
        setGoal(v) { goal = v; },
        deal() {
          handNo++;
          let deck = shuffle(Array.from({ length: 40 }, (_, k) => k));
          if (n === 3) deck = deck.filter(c => c !== 23);         // u troje: bez četvorke špada (13 karata svakome)
          const each = n === 3 ? 13 : 10;
          S.hands = [[], [], [], []];
          act.forEach((p, k) => { S.hands[p] = deck.slice(k * each, k * each + each); });
          S.deck = deck.slice(n * each);
          S.hands.forEach(hd => hd.sort((a, b) => itS(a) - itS(b) || TR_STR[itR(b)] - TR_STR[itR(a)]));
          S.trick = []; S.played = []; S.tr = -1; S.trumpCard = null;
          thirds = [0, 0, 0, 0]; ak = [0, 0, 0, 0];
          const said = [];
          act.forEach(p => trAkuze(S.hands[p]).forEach(a => { ak[teamOf(p)] += a.v; said.push(names[p] + ': ' + a.t); }));
          S.dealer = nextP(S.dealer); S.turn = nextP(S.dealer); S.phase = 'play'; S.cpuT = 1;
          S.msg = (handNo > 1 ? handNo + '. ruka. ' : '') + (said.length ? 'Akuže – ' + said.join(', ') : names[S.turn] + ' počinje.');
        },
        legal(hand, trick) { if (!trick.length) return hand.slice(); const s = itS(trick[0].c), f = hand.filter(c => itS(c) === s); return f.length ? f : hand.slice(); },
        collect() {
          const w = S.trick[trWinner(S.trick)].p;
          thirds[teamOf(w)] += S.trick.reduce((a, t) => a + TR_THIRDS[itR(t.c)], 0);
          const shown = [];
          let p = w;
          if (S.deck.length) for (let k = 0; k < n && S.deck.length; k++) { const c = S.deck.shift(); S.hands[p].push(c); shown.push(names[p] + ' vuče ' + itName(c)); p = nextP(p); }
          S.hands.forEach(hd => hd.sort((a, b) => itS(a) - itS(b) || TR_STR[itR(b)] - TR_STR[itR(a)]));
          S.trick = [];
          if (!S.hands.some(hd => hd.length)) { thirds[teamOf(w)] += 3; return this.handEnd(w); }
          S.msg = names[w] + ' nosi štih.' + (shown.length ? ' ' + shown.join(', ') + '.' : '');
          S.turn = w; S.phase = 'play'; S.cpuT = 0.9;
        },
        handEnd(w) {
          sides().forEach(s => { lastPts[s] = handPts(s); total[s] += lastPts[s]; });
          S.msg = 'Ruka: ' + sides().map(s => sideName(s) + ' ' + lastPts[s]).join(', ') + ' (zadnji štih: ' + names[w] + ').';
          const top = sides().slice().sort((a, b) => total[b] - total[a]);
          if (total[top[0]] >= goal && total[top[0]] > total[top[1]]) {
            S.over = true;
            const t = top[0], members = teams ? [t, t + 2] : [t];
            g.fx('win');
            return g.finish({ name: sideName(t), human: members.some(p => !cpu[p]), winners: members.filter(p => !cpu[p]).map(p => names[p]),
              text: sideName(t) + ' ' + (teams ? 'pobjeđuju' : 'pobjeđuje') + '. Konačno: ' + sides().map(s => sideName(s) + ' ' + total[s]).join(' · ') });
          }
          g.fx('point');
          S.phase = 'handEnd'; S.wait = 3.4;
        },
        score: () => sides().map(s => ({ lab: sideName(s), v: total[s] + ' (+' + handPts(s) + ')' })),
        head: () => 'trešeta · do ' + goal,
        cpu(p) {
          const hd = S.hands[p], tk = S.trick, lg = rule.legal(hd, tk);
          if (lg.length === 1) return lg[0];
          const str = c => TR_STR[itR(c)], th = c => TR_THIRDS[itR(c)];
          const master = c => { for (let r = 0; r < 10; r++) if (TR_STR[r] > str(c)) { const x = itS(c) * 10 + r; if (S.played.indexOf(x) < 0 && hd.indexOf(x) < 0) return false; } return true; };
          const low = arr => arr.slice().sort((a, b) => th(a) - th(b) || str(a) - str(b))[0];
          if (!tk.length) {
            const m = lg.filter(master).sort((a, b) => th(b) - th(a));
            if (m.length) return m[0];
            const bySuit = [0, 1, 2, 3].map(s => lg.filter(c => itS(c) === s)).filter(a => a.length).sort((a, b) => b.length - a.length);
            return low(bySuit[0]);
          }
          const wi = trWinner(tk), wc = tk[wi].c, wp = tk[wi].p, lead = itS(tk[0].c), lastToPlay = tk.length === n - 1;
          const follow = lg.filter(c => itS(c) === lead);
          if (follow.length) {
            const win = follow.filter(c => str(c) > str(wc));
            const partnerWins = teams && teamOf(wp) === teamOf(p);
            if (partnerWins && (lastToPlay || master(wc))) return follow.slice().sort((a, b) => th(b) - th(a) || str(a) - str(b))[0];
            if (win.length && (lastToPlay || win.some(master))) { const wm = win.filter(c => lastToPlay || master(c)); return wm.sort((a, b) => str(a) - str(b))[0]; }
            return low(follow);
          }
          const partnerWins = teams && teamOf(wp) === teamOf(p) && (lastToPlay || master(wc));
          if (partnerWins) { const aces = lg.filter(c => itR(c) === 0 && !master(c)); if (aces.length) return aces[0]; return lg.slice().sort((a, b) => th(b) - th(a))[0]; }
          return low(lg);
        }
      };
      rule.setGoal(TR_TARGETS[R.opt != null ? R.opt : 1][0]);
      return rule;
    }
  }));

  // ====================================================================
  //  Sučelje: izbornik, igra, slojevi (pauza/kraj), dodirne tipke
  // ====================================================================
  const ART = {
    zmija: '<rect x="8" y="30" width="12" height="12" rx="3"/><rect x="22" y="30" width="12" height="12" rx="3"/><rect x="36" y="30" width="12" height="12" rx="3"/><rect x="36" y="16" width="12" height="12" rx="3"/><rect x="50" y="16" width="14" height="12" rx="4"/><circle cx="76" cy="36" r="6" fill="#ff5d5d"/>',
    ping: '<rect x="8" y="14" width="6" height="26" rx="3"/><rect x="72" y="24" width="6" height="26" rx="3" opacity=".6"/><circle cx="44" cy="34" r="5"/><path d="M43 6v52" stroke-dasharray="4 5" stroke-width="2" stroke="currentColor" opacity=".3"/>',
    cigle: '<rect x="6" y="8" width="22" height="8" rx="2" fill="#ff6b6b"/><rect x="32" y="8" width="22" height="8" rx="2" fill="#ffa94d"/><rect x="58" y="8" width="22" height="8" rx="2" fill="#ffd43b"/><rect x="19" y="19" width="22" height="8" rx="2" fill="#69db7c"/><rect x="45" y="19" width="22" height="8" rx="2" fill="#4dabf7"/><circle cx="50" cy="40" r="4"/><rect x="30" y="52" width="26" height="6" rx="3"/>',
    svemirci: '<g fill="#69db7c"><rect x="14" y="10" width="4" height="4"/><rect x="26" y="10" width="4" height="4"/><rect x="10" y="14" width="24" height="8"/><rect x="10" y="22" width="4" height="4"/><rect x="30" y="22" width="4" height="4"/></g><g fill="#f783ac"><rect x="52" y="10" width="4" height="4"/><rect x="64" y="10" width="4" height="4"/><rect x="48" y="14" width="24" height="8"/><rect x="48" y="22" width="4" height="4"/><rect x="68" y="22" width="4" height="4"/></g><rect x="42" y="34" width="2" height="8"/><path d="M43 46l9 12H34z"/>',
    covjece: '<circle cx="14" cy="14" r="8" fill="#ef4444"/><circle cx="72" cy="14" r="8" fill="#3b82f6"/><circle cx="72" cy="50" r="8" fill="#22c55e"/><circle cx="14" cy="50" r="8" fill="#eab308"/><rect x="30" y="19" width="26" height="26" rx="6"/><g style="fill:var(--card-2)"><circle cx="37" cy="26" r="2.6"/><circle cx="49" cy="26" r="2.6"/><circle cx="43" cy="32" r="2.6"/><circle cx="37" cy="38" r="2.6"/><circle cx="49" cy="38" r="2.6"/></g>',
    kvart: '<circle cx="62" cy="18" r="11" fill="#fb923c"/><path d="M4 56h78" stroke="#22d3ee" stroke-width="4" stroke-linecap="round"/><path d="M24 55c0-14 2-23 7-32" fill="none" stroke="#a16207" stroke-width="3.5" stroke-linecap="round"/><g fill="#34d399"><ellipse cx="22" cy="22" rx="11" ry="4" transform="rotate(20 22 22)"/><ellipse cx="38" cy="18" rx="11" ry="4" transform="rotate(-25 38 18)"/><ellipse cx="31" cy="15" rx="10" ry="3.5" transform="rotate(-80 31 15)"/></g><rect x="44" y="36" width="24" height="18" rx="2" fill="#f472b6"/><path d="M41 37l15-10 15 10z" fill="#a78bfa"/><rect x="52" y="44" width="7" height="10" rx="1" fill="#fff" opacity=".8"/>',
    sah: '<path d="M18 56h28v-5l-4-4 1-14-7-11-11 6 2 7 6-2-9 13v6l-6 4z"/><circle cx="62" cy="26" r="7"/><path d="M52 56h20l-3-9-4-12h-6l-4 12z"/><rect x="50" y="52" width="24" height="5" rx="2"/>',
    brodovi: '<rect x="6" y="8" width="48" height="48" rx="5" fill="none" stroke="currentColor" stroke-width="2" opacity=".3"/><path d="M6 24h48M6 40h48M22 8v48M38 8v48" stroke="currentColor" stroke-width="1.5" opacity=".2"/><rect x="9" y="27" width="42" height="10" rx="5" fill="#94a3b8"/><path d="M62 14l16 16M78 14L62 30" stroke="#ef4444" stroke-width="5" stroke-linecap="round"/><circle cx="70" cy="46" r="4" fill="#94a3b8"/>',
    jamb: '<g stroke="currentColor" stroke-width="2"><rect x="4" y="22" width="24" height="24" rx="5" fill="#fff" transform="rotate(-10 16 34)"/><rect x="31" y="16" width="24" height="24" rx="5" fill="#fff"/><rect x="58" y="22" width="24" height="24" rx="5" fill="#fff" transform="rotate(12 70 34)"/></g><g fill="#111827"><circle cx="16" cy="34" r="2.8"/><circle cx="37" cy="22" r="2.6"/><circle cx="43" cy="28" r="2.6"/><circle cx="49" cy="34" r="2.6"/><circle cx="64" cy="29" r="2.6"/><circle cx="76" cy="29" r="2.6"/><circle cx="64" cy="40" r="2.6"/><circle cx="76" cy="40" r="2.6"/></g>',
    bela: '<g stroke="currentColor" stroke-width="2"><rect x="16" y="8" width="32" height="46" rx="5" fill="#fff" transform="rotate(-12 32 31)"/><rect x="40" y="9" width="32" height="46" rx="5" fill="#fff" transform="rotate(10 56 32)"/></g><text x="25" y="38" font-size="20" font-weight="800" fill="#111827" stroke="none">J</text><text x="50" y="42" font-size="22" fill="#dc2626" stroke="none">♥</text>',
    cetiri: '<rect x="10" y="10" width="66" height="50" rx="7" fill="#1d4ed8"/><g fill="#0b1437"><circle cx="22" cy="22" r="5"/><circle cx="36" cy="22" r="5"/><circle cx="50" cy="22" r="5"/><circle cx="64" cy="22" r="5"/><circle cx="22" cy="35" r="5"/><circle cx="64" cy="35" r="5"/></g><g fill="#ef4444"><circle cx="22" cy="48" r="5"/><circle cx="36" cy="35" r="5"/><circle cx="50" cy="48" r="5"/></g><g fill="#facc15"><circle cx="36" cy="48" r="5"/><circle cx="50" cy="35" r="5"/><circle cx="64" cy="48" r="5"/></g>',
    dama: '<rect x="14" y="6" width="58" height="52" rx="4" fill="#f1d9b5"/><g fill="#8b5a2b"><rect x="14" y="6" width="14.5" height="13"/><rect x="43" y="6" width="14.5" height="13"/><rect x="28.5" y="19" width="14.5" height="13"/><rect x="57.5" y="19" width="14.5" height="13"/><rect x="14" y="32" width="14.5" height="13"/><rect x="43" y="32" width="14.5" height="13"/><rect x="28.5" y="45" width="14.5" height="13"/><rect x="57.5" y="45" width="14.5" height="13"/></g><circle cx="35.7" cy="25.5" r="9" fill="#f8fafc" stroke="#1f2937" stroke-width="1.5"/><circle cx="50" cy="38.5" r="9" fill="#1f2937"/><path d="M44 41l-1-6 4 3 3-5 3 5 4-3-1 6z" fill="#f59e0b"/>',
    mlin: '<g fill="none" stroke="currentColor" stroke-width="3"><rect x="12" y="6" width="62" height="52"/><rect x="24" y="16" width="38" height="32"/><rect x="35" y="25" width="16" height="14"/><path d="M43 6v19M43 39v19M12 32h23M51 32h23"/></g><circle cx="12" cy="6" r="6" fill="#f8fafc" stroke="#1f2937" stroke-width="1.5"/><circle cx="43" cy="6" r="6" fill="#f8fafc" stroke="#1f2937" stroke-width="1.5"/><circle cx="74" cy="6" r="6" fill="#f8fafc" stroke="#1f2937" stroke-width="1.5"/><circle cx="24" cy="48" r="6" fill="#1f2937"/><circle cx="62" cy="32" r="6" fill="#1f2937" transform="translate(12 0)"/>',
    briskula: '<g stroke="currentColor" stroke-width="2"><rect x="14" y="8" width="32" height="48" rx="5" fill="#fffbeb" transform="rotate(-12 30 32)"/><rect x="40" y="8" width="32" height="48" rx="5" fill="#fffbeb" transform="rotate(10 56 32)"/></g><circle cx="29" cy="33" r="8" fill="#ca8a04"/><circle cx="29" cy="33" r="4" fill="#fde68a"/><path d="M52 22h12c0 9-3 12-6 13v6h4v3H52v-3h4v-6c-3-1-6-4-6-13z" fill="#dc2626"/>',
    treseta: '<g stroke="currentColor" stroke-width="2"><rect x="10" y="10" width="30" height="46" rx="5" fill="#fffbeb" transform="rotate(-14 25 33)"/><rect x="28" y="6" width="30" height="46" rx="5" fill="#fffbeb"/><rect x="46" y="10" width="30" height="46" rx="5" fill="#fffbeb" transform="rotate(14 61 33)"/></g><text x="35" y="26" font-size="14" font-weight="800" fill="#2563eb" stroke="none">3</text><path d="M43 30v16M38 42h10" stroke="#2563eb" stroke-width="3" stroke-linecap="round"/><path d="M60 46l8-14" stroke="#15803d" stroke-width="4" stroke-linecap="round"/>',
    blokovi: '<g><rect x="30" y="6" width="12" height="12" rx="2" fill="#9775fa"/><rect x="30" y="20" width="12" height="12" rx="2" fill="#9775fa"/><rect x="44" y="20" width="12" height="12" rx="2" fill="#9775fa"/></g><g fill="#4dabf7"><rect x="10" y="46" width="12" height="12" rx="2"/><rect x="24" y="46" width="12" height="12" rx="2"/></g><g fill="#ffd43b"><rect x="38" y="46" width="12" height="12" rx="2"/><rect x="52" y="46" width="12" height="12" rx="2"/><rect x="52" y="32" width="12" height="12" rx="2"/></g><rect x="66" y="46" width="12" height="12" rx="2" fill="#ff6b6b"/>'
  };
  const ICON = {
    back: '<path d="M15 5l-7 7 7 7"/>', pause: '<path d="M9 5v14M15 5v14"/>', full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    sound: '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>', mute: '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 9l5 6M21 9l-5 6"/>',
    pad: '<path d="M7 9h10a4 4 0 0 1 4 4v1.5a2.5 2.5 0 0 1-4.5 1.5L15 14H9l-1.5 2A2.5 2.5 0 0 1 3 14.5V13a4 4 0 0 1 4-4zM8 11.5v3M6.5 13h3"/><circle cx="15.5" cy="12" r=".6" fill="currentColor"/><circle cx="17.5" cy="14" r=".6" fill="currentColor"/>',
    up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>'
  };
  const ic = n => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + ICON[n] + '</svg>';
  function h(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  let actionsEl, actList = [], actSel = 0, actKey = '', sc;
  let root, menuEl, playEl, canvas, ctx, overlay, touchEl, scoreEl, bestEl, titleEl, toastEl;
  let cur = null, game = null, mode = 'menu', focusIdx = 3, fromMenu = false, ovSel = 0, ovOpts = [], raf = 0, lastT = 0, cssScale = 1;
  const pointer = { x: 0, y: 0, active: false, tap: false };
  const isTouch = () => ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

  const UI = {
    padStatus() {
      const el = root && root.querySelector('.g-padstat');
      if (!el) return;
      el.innerHTML = ic('pad') + '<span>' + (padName ? 'Joystick: ' + padName.replace(/\(.*?\)/g, '').trim().slice(0, 40) : 'Joystick nije spojen') + '</span>';
      el.classList.toggle('on', !!padName);
    }
  };

  function build() {
    root = document.getElementById('gamesView');
    root.innerHTML = '';
    // ---- izbornik ----
    menuEl = h('div', 'g-menu');
    const head = h('div', 'g-head');
    const backBtn = h('button', 'g-iconbtn g-nav', ic('back')); backBtn.title = 'Nadzorna ploča';
    backBtn.onclick = () => leave();
    const muteBtn = h('button', 'g-iconbtn g-nav', ic(data.mute ? 'mute' : 'sound')); muteBtn.title = 'Zvuk';
    muteBtn.onclick = () => { data.mute = !data.mute; persist(); muteBtn.innerHTML = ic(data.mute ? 'mute' : 'sound'); if (!data.mute) Sound.unlock(); };
    const ttl = h('div', 'g-ttl', '<h1>Igre</h1><p>Odaberi igru strelicama, joystickom ili dodirom.</p>');
    head.append(backBtn, ttl, muteBtn);
    const joinB = h('button', 'g-joinbar g-nav', '<span class="g-join-ic">📱</span><span><b>Igraš s mobitela?</b><span class="muted">Pridruži se društvenoj igri koja je otvorena na TV-u</span></span><span class="g-join-go">Pridruži se ›</span>');
    joinB.onclick = () => { location.hash = '#igre/soba'; };
    // pločice igara u rasteru, odvojeno arkade i društvene igre; svaka igra ima svoju boju
    const grid = h('div', 'g-sections');
    const HUES = [152, 205, 18, 265, 42, 330, 190, 0, 230, 96, 280, 170, 12, 220, 28, 120, 350, 60];
    [['Arkade', 'Brze igre za jednog igrača – joystick, tipkovnica ili dodir', GAMES.filter(g => !g.board)],
     ['Društvene igre', 'Za više igrača – na jednom ekranu, protiv računala ili s mobitelima', GAMES.filter(g => g.board)]].forEach(([name, sub, list]) => {
      if (!list.length) return;
      const sec = h('section', 'g-sec');
      sec.append(h('div', 'g-sec-head', '<h2>' + name + '</h2><span>' + sub + '</span>'));
      const g = h('div', 'g-grid');
      list.forEach(gm => {
        const hue = HUES[GAMES.indexOf(gm) % HUES.length];
        const b = h('button', 'g-card g-nav');
        b.setAttribute('data-g', gm.id);
        b.innerHTML = '<div class="g-art" style="background:linear-gradient(150deg,hsl(' + hue + ',72%,56%) 0%,hsl(' + ((hue + 38) % 360) + ',70%,34%) 100%)">' +
          '<span class="g-glow"></span><svg viewBox="0 0 86 64" fill="currentColor">' + ART[gm.id] + '</svg>' +
          (gm.board ? '<span class="g-kind">' + (gm.minPlayers === 1 ? '1–4' : '2–4') + ' igrača</span>' : '') + '</div>' +
          '<div class="g-info"><b>' + gm.name + '</b><span class="g-desc">' + gm.desc + '</span><span class="g-best">' + bestText(gm.id) + '</span></div>';
        b.onclick = () => { focusIdx = Math.max(0, navItems().indexOf(b)); go(gm.id); };
        g.append(b);
      });
      sec.append(g);
      grid.append(sec);
    });
    const foot = h('div', 'g-foot');
    foot.innerHTML = '<div class="g-padstat"></div>' +
      '<div class="g-keys"><span><b>Tipkovnica</b> strelice · razmak/Enter = A · X = B · Esc = pauza</span>' +
      '<span><b>Daljinski TV</b> strelice · OK = A · Back = pauza</span>' +
      '<span><b>Joystick</b> križ/palica · A · B · Start = pauza</span></div>';
    const lb = h('section', 'g-board');
    menuEl.append(head, joinB, grid, lb, foot);

    // ---- igra ----
    playEl = h('div', 'g-play');
    const bar = h('div', 'g-bar');
    const pb = h('button', 'g-iconbtn', ic('back')); pb.title = 'Izbornik'; pb.onclick = () => { if (mode === 'play') pause(); else toMenu(); };
    titleEl = h('div', 'g-name');
    sc = h('div', 'g-scores'); scoreEl = h('b', null, '0'); bestEl = h('span', null, '');
    sc.append(h('span', 'muted', 'Bodovi '), scoreEl, bestEl);
    const pauseB = h('button', 'g-iconbtn', ic('pause')); pauseB.title = 'Pauza'; pauseB.onclick = () => pause();
    const fsB = h('button', 'g-iconbtn', ic('full')); fsB.title = 'Cijeli zaslon';
    fsB.onclick = () => { const d = document, e = d.documentElement; if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d); else if (e.requestFullscreen || e.webkitRequestFullscreen) (e.requestFullscreen || e.webkitRequestFullscreen).call(e); };
    if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) fsB.style.display = 'none';
    bar.append(pb, titleEl, sc, pauseB, fsB);
    const stage = h('div', 'g-stage');
    canvas = h('canvas', 'g-canvas'); ctx = canvas.getContext('2d');
    toastEl = h('div', 'g-toast');
    overlay = h('div', 'g-ov');
    stage.append(canvas, toastEl, overlay);
    touchEl = h('div', 'g-touch');
    actionsEl = h('div', 'g-actions');
    playEl.append(bar, stage, actionsEl, touchEl);
    root.append(menuEl, playEl);

    // pokazivač (miš/prst) na platnu – za Ping, Cigle i Svemirce
    const toLogical = e => { const r = canvas.getBoundingClientRect(); pointer.x = (e.clientX - r.left) / cssScale; pointer.y = (e.clientY - r.top) / cssScale; };
    canvas.addEventListener('pointerdown', e => { toLogical(e); pointer.active = true; pointer.tap = true; Sound.unlock(); try { canvas.setPointerCapture(e.pointerId); } catch (x) { } });
    canvas.addEventListener('pointermove', e => { if (pointer.active) toLogical(e); });
    const end = () => { pointer.active = false; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    window.addEventListener('resize', fit);
    UI.padStatus();
  }

  function buildTouch(gm) {
    touchEl.innerHTML = '';
    if (!isTouch() || gm.board) { playEl.classList.remove('has-touch'); return; }
    playEl.classList.add('has-touch');
    const pad = h('div', 'g-dpad');
    ['up', 'left', 'right', 'down'].forEach(d => {
      const b = h('button', 'g-tb g-' + d, ic(d));
      if (gm.dirs.indexOf(d) < 0) b.style.visibility = 'hidden';
      bindTouch(b, d); pad.append(b);
    });
    const ab = h('div', 'g-ab');
    ['b', 'a'].forEach(k => { if (!gm.btn[k]) return; const b = h('button', 'g-tb g-btn-' + k, '<b>' + k.toUpperCase() + '</b><small>' + gm.btn[k] + '</small>'); bindTouch(b, k); ab.append(b); });
    touchEl.append(pad, ab);
  }
  function bindTouch(b, k) {
    const on = e => { e.preventDefault(); b.classList.add('down'); Input.set('touch', k, true); };
    const off = e => { e.preventDefault(); b.classList.remove('down'); Input.set('touch', k, false); };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    b.addEventListener('contextmenu', e => e.preventDefault());
  }

  function fit() {
    if (!game || !canvas) return;
    const st = canvas.parentNode, cs = getComputedStyle(st);
    const w = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const hh = st.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (!w || !hh) return;
    cssScale = Math.min(w / game.W, hh / game.H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = Math.floor(game.W * cssScale) + 'px';
    canvas.style.height = Math.floor(game.H * cssScale) + 'px';
    canvas.width = Math.floor(game.W * cssScale * dpr);
    canvas.height = Math.floor(game.H * cssScale * dpr);
    ctx.setTransform(cssScale * dpr, 0, 0, cssScale * dpr, 0, 0);
  }

  // ---- traka akcija (društvene igre): strelice/joystick biraju, A/OK potvrđuje ----
  let actSeat = -1, actStatus = '', actVer = 0;
  const isRemote = i => !!(Party.seats && i >= 0 && Party.seats[i] && Party.seats[i].type === 'remote' && Party.code);
  // cursor (neobavezno): { w, h, ok(x,y), pick(x,y), cancel?(), hit?(lx,ly)->[x,y], pos? } – odabir polja strelicama/OK, dodirom ili s mobitela
  let actCursor = null, curPos = [0, 0], curSig = '';
  function setActions(list, status, seat, cursor) {
    let sig = list.map(a => a.label + (a.disabled ? '!' : '')).join('|');
    let cs = '';
    if (cursor) { for (let y = 0; y < cursor.h; y++) for (let x = 0; x < cursor.w; x++) if (cursor.ok(x, y)) cs += (y * cursor.w + x) + ','; sig += '#' + cs; }
    actCursor = cursor || null;
    if (cursor && cs !== curSig) {
      curSig = cs;
      if (cursor.pos) curPos = cursor.pos.slice();
      else if (!cursor.ok(curPos[0], curPos[1]) && cs) { const c0 = +cs.split(',')[0]; curPos = [c0 % cursor.w, Math.floor(c0 / cursor.w)]; }
    }
    const remote = isRemote(seat);
    const key = (status || '') + '|' + (seat == null ? '' : seat) + (remote ? 'R' : '') + '|' + sig;
    if (key === actKey) return;
    const keepSel = actKey.split('|').slice(2).join('|') === sig;
    actKey = key; actList = list; actSeat = seat == null ? -1 : seat; actStatus = status || ''; actVer++;
    if (!keepSel) actSel = Math.max(0, list.findIndex(a => !a.disabled));
    actionsEl.innerHTML = '';
    const st = h('div', 'g-act-status'); st.textContent = (status || '') + (remote && list.length ? ' · igra na mobitelu' : ''); actionsEl.append(st);
    const row = h('div', 'g-act-btns');
    if (!remote) list.forEach((a, i) => {
      const b = h('button', 'g-act' + (a.primary ? ' primary' : '') + (i === actSel && !cursor ? ' sel' : ''));
      b.textContent = a.label; b.disabled = !!a.disabled;
      b.onclick = () => { if (!a.disabled && mode === 'play') { actSel = i; a.fn(); } };
      row.append(b);
    });
    else if (list.length || cursor) row.append(h('div', 'g-act-wait', '📱 Čeka se potez s mobitela…'));
    if (cursor && !remote) row.append(h('div', 'g-act-hint', 'Strelice biraju polje · OK potvrđuje' + (cursor.cancel ? ' · B / X odustaje' : '')));
    actionsEl.append(row);
    Party.kick();
  }
  function actionNav() {
    if (isRemote(actSeat)) return;
    if (actCursor) {
      const c = actCursor;
      if (pointer.tap && c.hit) {
        pointer.tap = false;
        const xy = c.hit(pointer.x, pointer.y);
        if (xy && xy[0] >= 0 && xy[1] >= 0 && xy[0] < c.w && xy[1] < c.h) { curPos = xy; if (c.ok(xy[0], xy[1])) { c.pick(xy[0], xy[1]); return; } }
      }
      let mv = false;
      if (Input.repeat('left', 140)) { curPos[0] = (curPos[0] - 1 + c.w) % c.w; mv = true; }
      if (Input.repeat('right', 140)) { curPos[0] = (curPos[0] + 1) % c.w; mv = true; }
      if (Input.repeat('up', 140)) { curPos[1] = (curPos[1] - 1 + c.h) % c.h; mv = true; }
      if (Input.repeat('down', 140)) { curPos[1] = (curPos[1] + 1) % c.h; mv = true; }
      if (mv) Sound.fx('move');
      if (Input.pressed('a')) { if (c.ok(curPos[0], curPos[1])) c.pick(curPos[0], curPos[1]); else Sound.fx('wall'); }
      if (Input.pressed('b') && c.cancel) c.cancel();
      return;
    }
    if (!actList.length) return;
    let d = 0;
    if (Input.repeat('left', 170) || Input.repeat('up', 170)) d = -1;
    if (Input.repeat('right', 170) || Input.repeat('down', 170)) d = 1;
    if (d) {
      let i = actSel;
      for (let n = 0; n < actList.length; n++) { i = (i + d + actList.length) % actList.length; if (!actList[i].disabled) break; }
      actSel = i; Sound.fx('move');
      actionsEl.querySelectorAll('.g-act').forEach((b, j) => b.classList.toggle('sel', j === actSel));
    }
    if (Input.pressed('a')) { const a = actList[actSel]; if (a && !a.disabled) a.fn(); }
  }

  // ---- postavke igrača za društvene igre ----
  const SEAT_TYPES = [['human', 'Čovjek'], ['cpu', 'Računalo'], ['remote', 'Mobitel'], ['off', 'Nema']];
  let setupRefresh = null, setupHadRemote = false;
  function showSetup(gm) {
    data.setup = data.setup || {};
    const prev = data.setup[gm.id];
    const canRemote = Party.available();
    setupHadRemote = canRemote;
    const types = SEAT_TYPES.filter(t => (canRemote || t[0] !== 'remote') && !(gm.noOff && t[0] === 'off'));
    const minP = gm.minPlayers || 2;
    const seats = gm.seats.map((sd, i) => {
      let type = prev && prev.seats[i] ? prev.seats[i].type : sd.type;
      if (type === 'remote' && !canRemote) type = 'human';
      const same = Party.code && Party.gm === gm && Party.seats && Party.seats[i] && Party.seats[i].type === 'remote';
      return {
        type, id: same ? Party.seats[i].id : '', joined: same ? Party.seats[i].name : '',
        name: prev && prev.seats[i] && prev.seats[i].type === 'human' && prev.seats[i].name ? prev.seats[i].name : (i === 0 && data.nick ? data.nick : sd.name)
      };
    });
    let opt = prev && prev.opt != null ? prev.opt : (gm.options && gm.options.def != null ? gm.options.def : 1);
    if (gm.options && opt >= gm.options.values.length) opt = 0;
    mode = 'setup'; Input.flush();
    overlay.innerHTML = '';
    const box = h('div', 'g-ovbox g-setup');
    box.append(h('h2', null, esc(gm.name)), h('p', null, gm.intro));
    const els = [], fns = [], paints = [];
    const room = h('div', 'g-room');
    gm.seats.forEach((sd, i) => {
      const row = h('div', 'g-seat');
      const dot = h('span', 'g-seat-dot'); dot.style.background = sd.color;
      const tb = h('button', 'g-ovbtn g-seat-type');
      const inp = h('input', 'g-nick g-seat-name'); inp.maxLength = NICK_MAX; inp.spellcheck = false;
      inp.oninput = () => { seats[i].name = inp.value; };
      const paint = () => {
        const t = seats[i].type;
        tb.textContent = SEAT_TYPES.filter(x => x[0] === t)[0][1];
        inp.disabled = t !== 'human';
        inp.value = t === 'cpu' ? 'Robo ' + sd.label : t === 'remote' ? (seats[i].joined ? '📱 ' + seats[i].joined : 'čeka igrača…') : seats[i].name;
        inp.classList.toggle('waiting', t === 'remote' && !seats[i].joined);
        inp.style.visibility = t === 'off' ? 'hidden' : '';
        row.classList.toggle('off', t === 'off');
      };
      const cycle = () => {
        const ids = types.map(t => t[0]);
        let k = ids.indexOf(seats[i].type);
        do { k = (k + 1) % ids.length; seats[i].type = ids[k]; } while (seats.filter(x => x.type !== 'off').length < minP);
        if (seats[i].type !== 'remote') { seats[i].id = ''; seats[i].joined = ''; }
        paint(); refresh(); Sound.fx('move');
      };
      tb.onclick = cycle;
      paints.push(paint); paint();
      row.append(dot, tb, inp); box.append(row);
      els.push(tb, inp); fns.push(cycle, () => { if (!inp.disabled) inp.focus(); });
    });
    if (gm.options) {
      const row = h('div', 'g-seat g-seat-opt');
      const lab = h('span', 'g-seat-lab', esc(gm.options.label));
      const ob = h('button', 'g-ovbtn g-seat-type wide');
      const paintO = () => { ob.textContent = gm.options.values[opt][1]; };
      const cycleO = () => { opt = (opt + 1) % gm.options.values.length; paintO(); Sound.fx('move'); };
      ob.onclick = cycleO; paintO();
      row.append(lab, ob); box.append(row); els.push(ob); fns.push(cycleO);
    }
    box.append(room);
    const go = h('button', 'g-ovbtn', 'Kreni'), back = h('button', 'g-ovbtn', 'Izbornik');
    const btns = h('div', 'g-ovbtns'); btns.append(go, back); box.append(btns);
    function refresh() {
      const remote = seats.filter(x => x.type === 'remote'), joined = remote.filter(x => x.joined).length;
      if (remote.length) {
        Party.open(gm, seats);
        const url = Party.joinUrl();
        if (!room.dataset.code || room.dataset.code !== Party.code) {
          room.dataset.code = Party.code;
          room.innerHTML = '<div class="g-qr">' + Party.qr(url) + '</div><div class="g-room-txt">' +
            '<div class="muted">Na mobitelu skeniraj QR kôd ili otvori</div><b class="g-room-url"></b>' +
            '<div class="muted">i upiši kôd sobe</div><div class="g-room-code">' + Party.code + '</div><div class="g-room-count"></div></div>';
          room.querySelector('.g-room-url').textContent = url.replace(/^https?:\/\//, '').replace(/\/[^/#]*#.*$/, '') + '  →  Igre  →  Pridruži se';
        }
        room.style.display = '';
        room.querySelector('.g-room-count').textContent = joined + ' / ' + remote.length + ' mobitela spojeno';
      } else room.style.display = 'none';
      const missing = remote.length - joined;
      go.textContent = missing ? 'Čekam mobitele (' + joined + '/' + remote.length + ')' : 'Kreni';
      go.classList.toggle('waiting', !!missing);
    }
    setupRefresh = () => { paints.forEach(p => p()); refresh(); };
    const begin = () => {
      if (seats.some(x => x.type === 'remote' && !x.joined)) { Sound.fx('wall'); return; }
      const cfg = {
        seats: seats.map((x, i) => ({ type: x.type, id: x.id || '', name: x.type === 'cpu' ? 'Robo ' + gm.seats[i].label : x.type === 'remote' ? x.joined : ((x.name || '').trim().slice(0, NICK_MAX) || gm.seats[i].name) })),
        opt
      };
      data.setup[gm.id] = { seats: cfg.seats.map(x => ({ type: x.type, name: x.type === 'human' ? x.name : '' })), opt }; persist();
      setupRefresh = null;
      launch(gm, cfg);
    };
    go.onclick = begin; back.onclick = toMenu;
    els.push(go, back); fns.push(begin, toMenu);
    box.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Escape' || e.keyCode === 27) { e.preventDefault(); inp.blur(); }
    }));
    ovEls = els; ovOpts = fns.map(f => ['', f]); ovSel = els.indexOf(go);
    els.forEach((e, i) => e.classList.toggle('sel', i === ovSel));
    overlay.append(box); overlay.classList.add('show');
    refresh();
  }
  function launch(gm, cfg) {
    lastSetup = cfg; actKey = ''; actList = []; actSeat = -1; actionsEl.innerHTML = ''; lastResult = '';
    if (Party.code) Party.seats = cfg.seats;
    cur = gm.create(api, cfg);
    resume();
  }
  let lastResult = '';

  // ==================================================================
  //  Soba: TV je ploča, mobiteli su kontroleri (preko pločice R4 ili server.js)
  // ==================================================================
  const CID_KEY = 'smarthomed.cid';
  const myCid = (() => { let c = ''; try { c = localStorage.getItem(CID_KEY) || ''; } catch (e) { } if (!/^[a-z0-9]{8}$/.test(c)) { c = Math.random().toString(36).slice(2, 10).padEnd(8, '0'); try { localStorage.setItem(CID_KEY, c); } catch (e) { } } return c; })();
  const cleanNick = n => String(n || '').replace(/[|\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NICK_MAX);
  const fast = () => !!(window.SmartStore && window.SmartStore.fast && window.SmartStore.fast());
  function http(method, url, body, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('isteklo vrijeme')), ms || 6000);
      fetch(url, { method, body, cache: 'no-store', headers: body != null ? { 'Content-Type': 'text/plain' } : undefined })
        .then(r => r.text().then(x => { clearTimeout(t); if (!r.ok) { const e = new Error(x || 'HTTP ' + r.status); e.status = r.status; throw e; } resolve(x); }))
        .catch(e => { clearTimeout(t); reject(e); });
    });
  }

  const Party = {
    code: '', gm: null, seats: null, timer: 0, busy: false, last: '', lastAt: 0, opening: null,
    available() { return Scores.remote(); },
    joinUrl() { return location.protocol + '//' + location.host + location.pathname + '#igre/soba/' + this.code; },
    qr(url) {
      try { const q = qrcode(0, 'M'); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); }
      catch (e) { return ''; }
    },
    open(gm, seats) {
      this.seats = seats;
      if (this.code && this.gm === gm) return;
      this.gm = gm; this.code = String(1000 + rnd(9000)); this.last = '';
      this.opening = http('POST', '/api/room/new', this.code).catch(() => { if (api && toastEl) api.toast('Soba se ne može otvoriti'); });
      this.loop();
    },
    close() {
      if (!this.code) return;
      const code = this.code;
      this.code = ''; this.gm = null; this.seats = null; clearTimeout(this.timer);
      http('POST', '/api/room/sync', JSON.stringify({ c: code, ph: 'closed' })).catch(() => { });
    },
    takeover() { (this.seats || []).forEach(x => { if (x.type === 'remote') x.type = 'human'; }); actKey = ''; },
    kick() { if (this.code && !this.busy) { clearTimeout(this.timer); this.timer = setTimeout(() => this.tick(), 30); } },
    loop() { clearTimeout(this.timer); this.timer = setTimeout(() => this.tick(), 50); },
    state() {
      const gm = this.gm, seats = (this.seats || []).map((x, i) => ({
        n: x.type === 'cpu' ? 'Robo ' + gm.seats[i].label : x.type === 'remote' ? (x.joined || x.name || '') : x.type === 'off' ? '' : (x.name || ''),
        t: x.type, id: x.id || ''
      }));
      const ph = (mode === 'setup' || !game || game !== gm) ? 'lobby' : mode === 'play' ? 'play' : mode === 'over' ? 'over' : mode === 'pause' ? 'pause' : 'lobby';
      const mine = ph === 'play' && isRemote(actSeat) && (actList.length || actCursor);
      return {
        c: this.code, g: gm.id, ph, seats, turn: ph === 'play' ? actSeat : -1, st: ph === 'play' ? actStatus : '',
        k: actVer, a: mine ? actList.map(a => [a.label, a.disabled ? 1 : 0]) : [],
        cu: ph === 'play' && isRemote(actSeat) && actCursor ? curSig : '',
        i: ph !== 'lobby' && cur && cur.info ? cur.info() : null, r: ph === 'over' ? lastResult : '',
        hb: Math.floor(Date.now() / 4000) % 1000
      };
    },
    tick() {
      if (!this.code) return;
      this.busy = true;
      let st = JSON.stringify(this.state());
      if (st.length > 2400) { const o = JSON.parse(st); if (o.i && o.i.m) o.i.m = o.i.m.slice(0, 80); st = JSON.stringify(o); }
      const body = st !== this.last ? st : '';
      const go = () => http('POST', '/api/room/sync', body).then(txt => { if (body) this.last = st; this.handle(txt); }).catch(() => { });
      (this.opening || Promise.resolve()).then(go).then(() => {
        this.busy = false;
        if (this.code) this.timer = setTimeout(() => this.tick(), fast() ? 300 : 800);
      });
    },
    handle(txt) {
      String(txt || '').split('\n').forEach(line => {
        const f = line.trim().split('|');
        if (f.length < 3 || f[1] !== this.code || !this.seats) return;
        const cid = f[2];
        if (f[0] === 'j') {
          const nick = cleanNick(f[3]) || 'Igrač';
          let i = this.seats.findIndex(x => x.type === 'remote' && x.id === cid);
          if (i < 0 && mode === 'setup') i = this.seats.findIndex(x => x.type === 'remote' && !x.id);
          if (i < 0) return;
          this.seats[i].id = cid; this.seats[i].joined = nick; if (mode !== 'setup') this.seats[i].name = nick;
          Sound.fx('point');
          if (setupRefresh) setupRefresh();
        } else if (f[0] === 'c' && mode === 'play' && actCursor) {
          const seat = this.seats[actSeat], ver = +f[3], cell = +f[4], c = actCursor;
          if (!seat || seat.type !== 'remote' || seat.id !== cid || ver !== actVer) return;
          const x = cell % c.w, y = Math.floor(cell / c.w);
          if (c.ok(x, y)) c.pick(x, y);
        } else if (f[0] === 'a' && mode === 'play') {
          const ver = +f[3], idx = +f[4];
          const seat = this.seats[actSeat];
          if (!seat || seat.type !== 'remote' || seat.id !== cid || ver !== actVer) return;
          const a = actList[idx];
          if (a && !a.disabled) { actSel = idx; a.fn(); }
        }
      });
    }
  };

  // ---- kontroler na mobitelu ----
  const Ctrl = {
    el: null, code: '', timer: 0, last: '', lastHb: -1, hbAt: 0, sentVer: -1, myTurnVer: -1, joined: false,
    show(code) {
      this.stop();
      mode = 'ctrl'; game = null; cur = null; hideOverlay();
      menuEl.style.display = 'none'; playEl.style.display = 'none';
      if (!this.el) { this.el = h('div', 'g-ctrl'); root.append(this.el); }
      this.el.style.display = '';
      document.body.classList.add('g-playing');
      this.code = /^\d{4}$/.test(code || '') ? code : '';
      readTheme();
      this.form();
    },
    hide() { this.stop(); if (this.el) this.el.style.display = 'none'; },
    stop() { clearTimeout(this.timer); this.timer = 0; this.joined = false; this.last = ''; },
    head(sub) {
      const hd = h('div', 'g-ctrl-head');
      const b = h('button', 'g-iconbtn', ic('back')); b.onclick = () => { this.stop(); location.hash = '#igre'; };
      const t = h('div', 'g-ctrl-ttl', '<b>Igraj s mobitela</b>'); if (sub) { const s2 = h('span', 'muted'); s2.textContent = sub; t.append(s2); }
      hd.append(b, t); return hd;
    },
    form(err) {
      const box = h('div', 'g-ctrl-card');
      box.append(h('h2', null, 'Pridruži se igri'), h('p', 'muted', 'Upiši kôd sobe koji piše na TV-u i svoj nadimak.'));
      const code = h('input', 'g-nick g-code'); code.type = 'text'; code.inputMode = 'numeric'; code.maxLength = 4; code.placeholder = '0000'; code.value = this.code;
      const nick = h('input', 'g-nick'); nick.maxLength = NICK_MAX; nick.placeholder = 'Nadimak'; nick.value = data.nick || '';
      const go = h('button', 'g-ctrl-btn primary', 'Pridruži se');
      const e = h('p', 'g-ctrl-err'); e.textContent = err || '';
      box.append(h('label', null, 'Kôd sobe'), code, h('label', null, 'Nadimak'), nick, e, go);
      go.onclick = () => {
        const c = code.value.replace(/\D/g, ''), n = cleanNick(nick.value);
        if (c.length !== 4) { e.textContent = 'Kôd ima 4 znamenke.'; return; }
        if (!n) { e.textContent = 'Upiši nadimak.'; return; }
        data.nick = n; data.nicks = [n].concat((data.nicks || []).filter(x => x !== n)).slice(0, 6); persist();
        this.join(c, n);
      };
      [code, nick].forEach(x => x.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); go.onclick(); } }));
      this.el.innerHTML = ''; this.el.append(this.head(), box);
      if (this.code && data.nick && !err) go.onclick();
    },
    join(code, nick) {
      this.code = code; this.nick = nick;
      this.el.innerHTML = ''; this.el.append(this.head('Soba ' + code), h('div', 'g-ctrl-card', '<h2>Spajam se…</h2>'));
      http('POST', '/api/room/act', 'j|' + code + '|' + myCid + '|' + nick)
        .then(() => { this.joined = true; this.hbAt = Date.now(); this.poll(); })
        .catch(err => this.form(err && err.status === 404 ? 'Soba ' + code + ' ne postoji. Provjeri kôd na TV-u.' : 'Nema veze s pločicom ili poslužiteljem.'));
    },
    poll() {
      if (!this.joined) return;
      http('GET', '/api/room/state?c=' + this.code, null, 5000).then(txt => {
        if (txt !== this.last) { this.last = txt; let st = null; try { st = JSON.parse(txt); } catch (e) { } if (st) this.render(st); }
      }).catch(err => {
        if (err && err.status === 404) { this.joined = false; this.end('Soba je zatvorena', 'Domaćin je izašao iz igre ili je otvorio novu sobu.'); }
        else if (Date.now() - this.hbAt > 15000) this.status('Nema veze s TV-om… pokušavam ponovno');
      }).then(() => { if (this.joined) this.timer = setTimeout(() => this.poll(), fast() ? 450 : 1100); });
    },
    status(t) { const s2 = this.el.querySelector('.g-ctrl-net'); if (s2) s2.textContent = t; },
    zoom: false, scroll: [0, 0],
    board(el, gm, st, me) {
      const vs = gm.viewSize ? gm.viewSize(st, me) : [gm.W, gm.H];
      const box = h('div', 'g-ctrl-board' + (this.zoom ? ' zoom' : ''));
      const cv = h('canvas'); box.append(cv);
      const canPick = !!(st.cu && gm.viewCell && st.turn === me);
      const hint = h('div', 'g-ctrl-hint');
      const zb = h('button', 'g-ctrl-zoom', this.zoom ? 'Smanji ploču' : 'Povećaj ploču');
      hint.append(h('span', null, canPick ? 'Dodirni polje na ploči' : ''), zb);
      el.append(box, hint);
      let scale = 1;
      const draw = () => {
        const w = Math.max(200, box.clientWidth) * (this.zoom ? 1.9 : 1), dpr = Math.min(window.devicePixelRatio || 1, 2);
        const hgt = w * vs[1] / vs[0]; scale = w / vs[0];
        cv.style.width = w + 'px'; cv.style.height = hgt + 'px';
        cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr);
        const c = cv.getContext('2d'), k = w * dpr / vs[0];
        c.setTransform(k, 0, 0, k, 0, 0);
        try { gm.viewDraw(c, st.i, st, me); } catch (e) { console.error(e); }
        box.scrollLeft = this.scroll[0]; box.scrollTop = this.scroll[1];
      };
      box.addEventListener('scroll', () => { this.scroll = [box.scrollLeft, box.scrollTop]; });
      let moved = false;
      box.addEventListener('pointerdown', () => { moved = false; });
      box.addEventListener('pointermove', () => { moved = true; });
      zb.onclick = () => { this.zoom = !this.zoom; this.scroll = this.zoom ? [box.clientWidth * 0.45, box.clientWidth * 0.45] : [0, 0]; this.render(this.lastSt); };
      cv.addEventListener('click', ev => {
        if (moved && this.zoom) return;
        if (!canPick) return;
        const r = cv.getBoundingClientRect(), lx = (ev.clientX - r.left) / scale, ly = (ev.clientY - r.top) / scale;
        const cell = gm.viewCell(lx, ly, st, me);
        if (cell < 0 || st.cu.split(',').indexOf(String(cell)) < 0 || this.sentVer === st.k) return;
        this.sentVer = st.k;
        if (navigator.vibrate) try { navigator.vibrate(30); } catch (e) { }
        http('POST', '/api/room/act', 'c|' + this.code + '|' + myCid + '|' + st.k + '|' + cell).catch(() => { this.sentVer = -1; this.last = ''; });
      });
      requestAnimationFrame(draw);
    },
    end(t, sub) {
      this.el.innerHTML = '';
      const c = h('div', 'g-ctrl-card'); c.append(h('h2', null, esc(t)), h('p', 'muted', esc(sub || '')));
      const b = h('button', 'g-ctrl-btn primary', 'Pridruži se drugoj sobi'); b.onclick = () => this.form();
      c.append(b); this.el.append(this.head(), c);
    },
    render(st) {
      this.lastSt = st;
      if (st.hb !== this.lastHb) { this.lastHb = st.hb; this.hbAt = Date.now(); }
      if (st.ph === 'closed') { this.joined = false; return this.end('Igra je završena', 'Domaćin je zatvorio sobu.'); }
      const gm = GAMES.filter(x => x.id === st.g)[0];
      const me = (st.seats || []).findIndex(x => x.id === myCid);
      const el = this.el; el.innerHTML = '';
      el.append(this.head((gm ? gm.name : 'Igra') + ' · soba ' + this.code));
      const net = h('div', 'g-ctrl-net'); el.append(net);
      if (me < 0) {
        el.append(h('div', 'g-ctrl-card', '<h2>Čekam mjesto…</h2><p class="muted">Na TV-u postavi jedno mjesto na „Mobitel”. Ako je igra već počela, pričekaj sljedeću.</p>'));
        if (st.ph === 'lobby') http('POST', '/api/room/act', 'j|' + this.code + '|' + myCid + '|' + this.nick).catch(() => { });
        return;
      }
      const color = gm ? gm.seats[me].color : '#888';
      const card = h('div', 'g-ctrl-me');
      card.style.setProperty('--seat', color);
      const nm = h('b'); nm.textContent = st.seats[me].n || this.nick;
      card.append(h('span', 'g-seat-dot'), nm);
      card.querySelector('.g-seat-dot').style.background = color;
      el.append(card);
      if (st.ph === 'lobby') {
        const c = h('div', 'g-ctrl-card', '<h2>Spojen si! 🎉</h2><p class="muted">Pričekaj da domaćin na TV-u pokrene igru.</p>');
        const ul = h('div', 'g-ctrl-seats');
        st.seats.forEach((x, i) => { if (x.t === 'off') return; const r2 = h('div', 'g-ctrl-seat'); const d = h('span', 'g-seat-dot'); d.style.background = gm ? gm.seats[i].color : '#888'; const n = h('span'); n.textContent = (x.n || 'čeka igrača…') + (x.t === 'cpu' ? ' (računalo)' : x.t === 'remote' ? ' 📱' : ' (TV)'); r2.append(d, n); ul.append(r2); });
        c.append(ul); el.append(c); return;
      }
      if (st.ph === 'over') {
        const c = h('div', 'g-ctrl-card'); c.append(h('h2', null, 'Kraj igre'), h('p', null, st.r || '')); c.append(h('p', 'muted', 'Za novu igru pričekaj domaćina na TV-u.'));
        el.append(c); return;
      }
      const myTurn = st.turn === me && ((st.a && st.a.length) || st.cu);
      if (!myTurn) this.lastTurnSeat = -1;
      const turnCard = h('div', 'g-ctrl-turn' + (myTurn ? ' mine' : ''));
      const who = st.seats[st.turn] ? st.seats[st.turn].n : '';
      turnCard.append(h('div', 'g-ctrl-turn-t', st.ph === 'pause' ? 'Pauza na TV-u' : myTurn ? 'Tvoj red!' : who ? 'Na redu: ' + esc(who) : 'Čekaj…'));
      const stt = h('div', 'g-ctrl-turn-s'); stt.textContent = st.st || ''; turnCard.append(stt);
      if (myTurn && st.ph === 'play') {
        if (this.myTurnVer === -1 || (this.myTurnVer !== st.k && this.lastTurnSeat !== st.turn)) { if (navigator.vibrate) try { navigator.vibrate(120); } catch (e) { } }
        this.lastTurnSeat = st.turn;
        this.myTurnVer = st.k;
        const btns = h('div', 'g-ctrl-acts');
        st.a.forEach((a, i) => {
          const b = h('button', 'g-ctrl-btn' + (i === 0 ? ' primary' : '')); b.textContent = a[0]; b.disabled = !!a[1] || this.sentVer === st.k;
          b.onclick = () => {
            this.sentVer = st.k; btns.querySelectorAll('button').forEach(x => { x.disabled = true; }); b.textContent = a[0] + ' …';
            http('POST', '/api/room/act', 'a|' + this.code + '|' + myCid + '|' + st.k + '|' + i).catch(() => { this.sentVer = -1; this.last = ''; });
          };
          btns.append(b);
        });
        turnCard.append(btns);
      }
      el.append(turnCard);
      const info = gm && gm.ctrlInfo && st.i ? gm.ctrlInfo(st.i, me, st) : null;
      if (info && gm.infoFirst) el.append(info);
      if (gm && gm.viewDraw && st.i) this.board(el, gm, st, me);
      if (info && !gm.infoFirst) el.append(info);
    }
  };

  // ---- tok igre ----
  const api = {
    input: Input, pointer,
    fx: n => Sound.fx(n),
    score(n) { scoreEl.textContent = n; },
    toast(t) { toastEl.textContent = t; toastEl.classList.remove('show'); void toastEl.offsetWidth; toastEl.classList.add('show'); },
    actions: setActions,
    actionSel: () => actSel,
    cursor: () => (actCursor && !isRemote(actSeat)) ? curPos : null,
    seatKind: i => (Party.seats && Party.seats[i] && Party.code ? Party.seats[i].type : (lastSetup && lastSetup.seats[i] ? lastSetup.seats[i].type : 'human')),
    finish(r) {
      if (mode !== 'play') return;
      if (r.scores) {                                   // igre na bodove (jamb): svaki čovjek može ući na ljestvicu
        lastResult = (r.title || 'Pobjednik: ' + r.name) + '. ' + r.text;
        Sound.fx('win');
        const humans = r.scores.filter(x => x[2] && x[1] > 0);
        humans.forEach(x => { if (x[1] > (data.best[game.id] || 0)) data.best[game.id] = x[1]; }); persist();
        let chain = Promise.resolve(), notes = [];
        humans.forEach(x => { chain = chain.then(() => Scores.qualifiesFresh(game.id, x[1]).then(q => q ? Scores.add(game.id, x[0], x[1]).then(rank => notes.push(esc(x[0]) + ': ' + rank + '. mjesto')) : null)).catch(() => { }); });
        chain.then(() => showOverlay(r.title || 'Pobjednik: ' + r.name, esc(r.text) + (notes.length ? '<br><span class="g-rec">Ljestvica: ' + notes.join(' · ') + '</span>' : ''), [['Nova igra', restart], ['Izbornik', toMenu]], 'over'));
        return;
      }
      if (r.draw) {
        lastResult = r.title + '. ' + r.text; Sound.fx('point');
        return showOverlay(r.title, esc(r.text), [['Nova igra', restart], ['Izbornik', toMenu]], 'over');
      }
      lastResult = 'Pobjednik: ' + r.name + '. ' + r.text;
      const done = extra => showOverlay('Pobjednik: ' + r.name, esc(r.text) + (extra || ''), [['Nova igra', restart], ['Izbornik', toMenu]], 'over');
      Sound.fx('win');
      if (!r.human) return done('');
      data.best[game.id] = (data.best[game.id] || 0) + 1; persist();
      const ws = r.winners || [r.name];
      let chain = Promise.resolve(), ranks = [];
      ws.forEach(n => { chain = chain.then(() => Scores.addWin(game.id, n).then(rank => ranks.push(esc(n) + ' ' + rank + '.'))); });
      chain.then(() => done('<br><span class="g-rec">+1 pobjeda · ' + (ws.length > 1 ? 'mjesta: ' + ranks.join(', ') : ranks[0].split(' ').pop() + ' mjesto') + ' ovog kvartala</span>'))
        .catch(() => done('<br>Ljestvica trenutno nije dostupna.'));
    },
    hint(k, what) {
      const src = Input.last;
      const name = src === 'pad' ? (k === 'a' ? 'A' : 'B') : src === 'touch' ? k.toUpperCase() : (k === 'a' ? 'Razmak' : 'X');
      return name + ' ' + what;
    },
    over(score, title, sub) {
      if (mode !== 'play') return;
      const best = data.best[game.id] || 0, rec = score > best;
      if (rec) { data.best[game.id] = score; persist(); }
      const msg = (sub ? esc(sub) + '<br>' : '') + 'Bodovi: <b>' + score + '</b>' + (rec && score ? ' · <span class="g-rec">Tvoj novi rekord!</span>' : ' · Tvoj rekord: ' + best);
      const finish = extra => showOverlay(title || 'Kraj igre', msg + (extra || ''), [['Igraj ponovno', restart], ['Izbornik', toMenu]], 'over');
      if (Scores.qualifies(game.id, score)) showNameEntry(score, msg, finish);
      else finish();
    }
  };

  function start(id, useSetup) {
    const gm = GAMES.filter(x => x.id === id)[0];
    if (Party.code && Party.gm !== gm) Party.close();
    if (!gm) return showMenu();
    readTheme();
    game = gm; mode = 'start'; Input.flush(); pointer.active = false;
    titleEl.textContent = gm.name; scoreEl.textContent = '0';
    bestEl.textContent = gm.wins ? '' : data.best[gm.id] ? ' · Rekord ' + data.best[gm.id] : '';
    sc.style.display = gm.board ? 'none' : '';
    menuEl.style.display = 'none'; playEl.style.display = '';
    document.body.classList.add('g-playing');
    playEl.classList.toggle('is-board', !!gm.board);
    buildTouch(gm);
    fit(); setTimeout(fit, 50);
    if (gm.board) {
      cur = null; actKey = ''; actList = []; actionsEl.innerHTML = '';
      if (useSetup) launch(gm, useSetup); else showSetup(gm);
      return;
    }
    cur = gm.create(api);
    showOverlay(gm.name, gm.help, [['Kreni', resume], ['Izbornik', toMenu]], 'start');
  }
  let lastSetup = null;
  function restart() { if (game.board) start(game.id, lastSetup); else { start(game.id); resume(); } }
  function resume() { hideOverlay(); mode = 'play'; Input.flush(); lastT = now(); }
  function pause() {
    if (mode === 'play') showOverlay('Pauza', game.help, [['Nastavi', resume], [game.board ? 'Nova igra' : 'Ispočetka', game.board ? () => start(game.id) : restart]]
      .concat(game.board && Party.code && (Party.seats || []).some(x => x.type === 'remote') ? [['Igraj poteze mobitela na TV-u', () => { Party.takeover(); resume(); }]] : [])
      .concat([['Izbornik', toMenu]]), 'pause');
    else if (mode === 'pause' || mode === 'start') resume();
  }
  function toMenu() {
    hideOverlay();
    if (fromMenu && location.hash.indexOf('#igre/') === 0) { fromMenu = false; history.back(); }
    else if (location.hash !== '#igre') location.hash = '#igre';
    else showMenu();
  }
  function go(id) { fromMenu = true; location.hash = '#igre/' + id; }
  function leave() { location.hash = ''; }

  let ovEls = [];
  function showOverlay(t, sub, opts, m) {
    mode = m; ovOpts = opts; ovSel = 0; Input.flush();
    overlay.innerHTML = '';
    const box = h('div', 'g-ovbox');
    box.append(h('h2', null, esc(t)), h('p', null, sub));
    const row = h('div', 'g-ovbtns');
    ovEls = opts.map((o, i) => { const b = h('button', 'g-ovbtn' + (i === 0 ? ' sel' : ''), esc(o[0])); b.onclick = () => o[1](); row.append(b); return b; });
    box.append(row); overlay.append(box);
    overlay.classList.add('show');
  }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function showNameEntry(score, msg, finish) {
    mode = 'name'; Input.flush();
    overlay.innerHTML = '';
    const box = h('div', 'g-ovbox g-namebox');
    box.append(h('h2', null, 'Ulaziš na ljestvicu!'),
      h('p', null, 'Bodovi: <b>' + score + '</b> – među 5 najboljih ovog kvartala.<br>Upiši nadimak:'));
    const input = h('input', 'g-nick');
    input.type = 'text'; input.maxLength = NICK_MAX; input.value = data.nick || ''; input.placeholder = 'Nadimak';
    input.setAttribute('autocomplete', 'off'); input.setAttribute('enterkeyhint', 'done'); input.spellcheck = false;
    box.append(input);
    const recent = (data.nicks || []).slice(0, 5);
    const chips = h('div', 'g-chips');
    const chipEls = recent.map(n => { const c = h('button', 'g-chip g-ovbtn'); c.textContent = n; c.onclick = () => { input.value = n; Sound.fx('move'); }; chips.append(c); return c; });
    if (chipEls.length) box.append(chips);
    const row = h('div', 'g-ovbtns');
    const save = h('button', 'g-ovbtn', 'Spremi'), skip = h('button', 'g-ovbtn', 'Preskoči');
    row.append(save, skip); box.append(row);
    overlay.append(box); overlay.classList.add('show');

    let busy = false;
    function submit() {
      if (busy) return;
      const nick = input.value.replace(/\s+/g, ' ').trim().slice(0, NICK_MAX) || 'Igrač';
      busy = true; input.blur();
      data.nick = nick; data.nicks = [nick].concat((data.nicks || []).filter(n => n !== nick)).slice(0, 6); persist();
      save.textContent = 'Spremam…';
      Scores.add(game.id, nick, score)
        .then(rank => finish('<br><span class="g-rec">' + rank + '. mjesto ovog kvartala</span> · ' + esc(nick)))
        .catch(() => finish('<br>Ljestvica trenutno nije dostupna – rezultat nije spremljen.'));
    }
    save.onclick = submit;
    skip.onclick = () => finish();
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); submit(); }
      else if (e.key === 'Escape' || e.keyCode === 27 || e.keyCode === 461 || e.keyCode === 10009) { e.preventDefault(); input.blur(); }
    });
    ovEls = [input].concat(chipEls, [save, skip]);
    ovOpts = [['', () => input.focus()]].concat(chipEls.map(c => ['', () => c.onclick()]), [['', submit], ['', () => finish()]]);
    ovSel = ovEls.indexOf(save);
    ovEls.forEach((el, i) => el.classList.toggle('sel', i === ovSel));
    if (Input.last === 'kb' && !isTouch()) { input.focus(); try { input.select(); } catch (e) { } }
  }
  function hideOverlay() { overlay.classList.remove('show'); }

  function showMenu() {
    Party.close(); if (Ctrl.el) Ctrl.hide();
    mode = 'menu'; game = null; cur = null; hideOverlay();
    if (!menuEl) return;
    menuEl.style.display = ''; playEl.style.display = 'none';
    document.body.classList.remove('g-playing');
    menuEl.querySelectorAll('.g-card').forEach(b => { b.querySelector('.g-best').textContent = bestText(b.getAttribute('data-g')); });
    renderBoard();
    Scores.load().then(renderBoard);
    setFocus(focusIdx);
  }

  function bestText(id) {
    const gm = GAMES.filter(x => x.id === id)[0];
    if (gm && gm.wins) return data.best[id] ? 'Pobjede na ovom uređaju: ' + data.best[id] : 'Još nema pobjeda';
    return data.best[id] ? 'Tvoj rekord: ' + data.best[id] : 'Još nema rekorda';
  }

  function renderBoard() {
    const el = menuEl && menuEl.querySelector('.g-board');
    if (!el) return;
    const b = Scores.board, q = Scores.quarter();
    el.innerHTML = '';
    const head = h('div', 'g-lb-head');
    head.innerHTML = '<div><h2>Ljestvica · ' + esc(q.label) + '</h2><p>' + esc(q.range) + ' · nova ljestvica za ' + q.days + ' ' + (q.days % 10 === 1 && q.days % 100 !== 11 ? 'dan' : 'dana') +
      (Scores.remote() ? ' · zajednička za sve uređaje' : ' · samo na ovom uređaju') + '</p></div>';
    el.append(head);
    const grid = h('div', 'g-lb-grid');
    GAMES.forEach(gm => {
      const card = h('div', 'g-lb');
      card.append(h('div', 'g-lb-title', '<svg viewBox="0 0 86 64" fill="currentColor">' + ART[gm.id] + '</svg><b>' + gm.name + '</b>'));
      const list = h('ol', 'g-lb-list');
      const rows = (b && b.g[gm.id]) || [];
      if (!b) list.append(h('li', 'g-lb-empty', 'Učitavam…'));
      else if (!rows.length) list.append(h('li', 'g-lb-empty', 'Još nema rezultata – budi prvi!'));
      rows.slice(0, TOP).forEach((r, i) => {
        const li = h('li', 'g-lb-row' + (i < 3 ? ' top' + (i + 1) : ''));
        const rank = h('span', 'g-lb-rank', String(i + 1)), name = h('span', 'g-lb-name'), sc = h('span', 'g-lb-score', gm.wins ? r[1] + ' ' + (r[1] % 10 === 1 && r[1] % 100 !== 11 ? 'pobjeda' : r[1] % 10 >= 2 && r[1] % 10 <= 4 && (r[1] % 100 < 12 || r[1] % 100 > 14) ? 'pobjede' : 'pobjeda') : String(r[1]));
        name.textContent = r[0];
        li.append(rank, name, sc); list.append(li);
      });
      card.append(list); grid.append(card);
    });
    el.append(grid);
    if (b && b.p && b.p.g) {
      const champs = GAMES.filter(gm => b.p.g[gm.id]).map(gm => gm.name + ': <b></b> (' + b.p.g[gm.id][1] + ')');
      if (champs.length) {
        const m = /(\d+)-Q(\d)/.exec(b.p.q || '') || [0, '', ''];
        const pr = h('p', 'g-lb-prev', '<span>Prvaci ' + m[2] + '. kvartala ' + m[1] + '.</span> ' + champs.join(' · '));
        let k = 0; pr.querySelectorAll('b').forEach(x => { const gm = GAMES.filter(g => b.p.g[g.id])[k++]; x.textContent = b.p.g[gm.id][0]; });
        el.append(pr);
      }
    }
  }

  function navItems() { return Array.prototype.slice.call(menuEl.querySelectorAll('.g-nav')); }
  function setFocus(i) {
    const items = navItems(); if (!items.length) return;
    focusIdx = clamp(i, 0, items.length - 1);
    items.forEach((b, j) => b.classList.toggle('g-focus', j === focusIdx));
    try { items[focusIdx].focus({ preventScroll: true }); } catch (e) { items[focusIdx].focus(); }
    if (items[focusIdx].scrollIntoView && Input.last !== 'touch') try { items[focusIdx].scrollIntoView({ block: 'nearest' }); } catch (e) { }
  }
  // prostorna navigacija: najbliži element u smjeru strelice
  function moveFocus(dx, dy) {
    const items = navItems(), c = items[focusIdx].getBoundingClientRect();
    const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best = -1, bd = 1e9;
    items.forEach((b, j) => {
      if (j === focusIdx) return;
      const r = b.getBoundingClientRect(), x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy;
      if (dx && Math.sign(x) !== dx || dy && Math.sign(y) !== dy) return;
      if (dx && Math.abs(x) < 4 || dy && Math.abs(y) < 4) return;
      if (dx && Math.abs(y) > c.height * 0.6) return;            // lijevo/desno samo unutar istog reda
      const d = dx ? Math.abs(x) + Math.abs(y) * 2.5 : Math.abs(y) + Math.abs(x) * 2.5;
      if (d < bd) { bd = d; best = j; }
    });
    if (best >= 0) { setFocus(best); Sound.fx('move'); }
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    pollPads();
    const t = now(), dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
    if (mode === 'menu') {
      if (Input.repeat('left', 160)) moveFocus(-1, 0);
      if (Input.repeat('right', 160)) moveFocus(1, 0);
      if (Input.repeat('up', 160)) moveFocus(0, -1);
      if (Input.repeat('down', 160)) moveFocus(0, 1);
      if (Input.pressed('a') || Input.pressed('start')) { const it = navItems()[focusIdx]; if (it) it.click(); }
      if (Input.pressed('back')) leave();
      return;
    }
    if (!game) return;
    if (mode === 'play') {
      if (Input.pressed('start') || Input.pressed('back')) { pause(); }
      else if (cur) { if (game.board) actionNav(); cur.update(dt); }
    } else if ((mode === 'name' || mode === 'setup') && document.activeElement && document.activeElement.tagName === 'INPUT') {
      Input.flush();
    } else {
      if (Input.repeat('left', 170) || Input.repeat('up', 170)) selOv(-1);
      if (Input.repeat('right', 170) || Input.repeat('down', 170)) selOv(1);
      if (Input.pressed('a') || Input.pressed('start')) { const o = ovOpts[ovSel]; if (o) o[1](); }
      else if (Input.pressed('back')) { if (mode === 'pause') resume(); else if (mode === 'name') ovOpts[ovOpts.length - 1][1](); else toMenu(); }
    }
    draw();
  }
  function selOv(d) {
    ovSel = (ovSel + d + ovOpts.length) % ovOpts.length;
    ovEls.forEach((b, i) => b.classList.toggle('sel', i === ovSel));
    Sound.fx('move');
  }
  function draw() {
    if (!cur) return;
    ctx.save();
    ctx.clearRect(0, 0, game.W, game.H);
    ctx.fillStyle = theme.card; ctx.fillRect(0, 0, game.W, game.H);
    cur.draw(ctx);
    ctx.restore();
  }

  window.SmartGames = {
    open(id, extra) {
      if (!root) build();
      active = true; Input.reset();
      if (!raf) { lastT = now(); raf = requestAnimationFrame(loop); }
      readTheme();
      if (id === 'soba') { Party.close(); return Ctrl.show(extra); }
      if (Ctrl.el) Ctrl.hide();
      if (id) start(id); else showMenu();
    },
    refresh() {
      if (active && mode === 'menu' && menuEl) Scores.load().then(renderBoard);
      if (active && mode === 'setup' && game && game.board && !setupHadRemote) showSetup(game);   // veza je stigla: ponudi i „Mobitel”
    },
    _tick(dt, n) { for (let i = 0; i < n && cur && mode === 'play'; i++) cur.update(dt); draw(); return mode; },
    _endGame(score) { if (mode === 'play') api.over(score); },
    close() {
      Party.close(); if (Ctrl.el) Ctrl.hide();
      active = false;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      mode = 'menu'; game = null; cur = null;
      document.body.classList.remove('g-playing');
      Input.reset();
    }
  };
})();
