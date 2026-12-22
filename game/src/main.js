// Turbo Kart GP — a complete top-down kart racer in plain canvas + ES modules.
// Eight karts on a winding circuit: drive with WASD/arrows or the mouse pedals,
// pick up item boxes (boost / banana peel / shield), drift with Shift, and finish
// three laps ahead of seven AI rivals. No network, no assets, no libraries:
// every tree, tire stack, grandstand and kart is drawn with canvas paths, and the
// bleeps are WebAudio oscillators.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const minimap = document.getElementById('minimap');
const mctx = minimap.getContext('2d');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // start | play | end — staged scenes for screenshots

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize); resize();

// ---------- deterministic rng (scenery + AI flavour) ----------
let seed = 1234567;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------- track: a closed Catmull-Rom loop, sampled once ----------
const CONTROL = [
  [0, -720], [520, -790], [930, -540], [770, -190], [1080, 130], [840, 490],
  [360, 390], [90, 680], [-430, 570], [-780, 790], [-1080, 390], [-840, 10],
  [-1110, -330], [-720, -640], [-360, -470],
];
const SAMPLES = 1200;
const track = []; // {x, y, tx, ty, s} — s = arc length from the finish line
{
  const n = CONTROL.length;
  for (let i = 0; i < SAMPLES; i++) {
    const u = (i / SAMPLES) * n, seg = Math.floor(u), t = u - seg;
    const p = (k) => CONTROL[(seg + k + n) % n];
    const [p0, p1, p2, p3] = [p(-1), p(0), p(1), p(2)];
    const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    track.push({ x: cr(p0[0], p1[0], p2[0], p3[0]), y: cr(p0[1], p1[1], p2[1], p3[1]), tx: 0, ty: 0, s: 0 });
  }
  let len = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const a = track[i], b = track[(i + 1) % SAMPLES];
    a.s = len; len += Math.hypot(b.x - a.x, b.y - a.y);
    const prev = track[(i - 1 + SAMPLES) % SAMPLES];
    const m = Math.hypot(b.x - prev.x, b.y - prev.y) || 1;
    a.tx = (b.x - prev.x) / m; a.ty = (b.y - prev.y) / m;
  }
  track.len = len;
}
const TRACK_HALF = 105;
function pointAt(s, lateral = 0) {
  const wrapped = ((s % track.len) + track.len) % track.len;
  let lo = 0, hi = SAMPLES - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (track[mid].s <= wrapped) lo = mid; else hi = mid - 1; }
  const a = track[lo], b = track[(lo + 1) % SAMPLES];
  const segLen = ((b.s - a.s) + track.len) % track.len || 1;
  const t = clamp((wrapped - a.s) / segLen, 0, 1);
  const x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t);
  const tx = lerp(a.tx, b.tx, t), ty = lerp(a.ty, b.ty, t);
  const m = Math.hypot(tx, ty) || 1;
  return { x: x + (-ty / m) * lateral, y: y + (tx / m) * lateral, tx: tx / m, ty: ty / m, idx: lo };
}
function nearestIdx(x, y, hint) {
  let best = hint, bestD = Infinity;
  for (let k = -70; k <= 70; k++) {
    const i = ((hint + k) % SAMPLES + SAMPLES) % SAMPLES;
    const d = (track[i].x - x) ** 2 + (track[i].y - y) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bestD) };
}

// ---------- scenery, placed once, kept clear of the asphalt ----------
const trees = [], tires = [], tents = [], flowers = [];
{
  for (let i = 0; i < 900 && trees.length < 240; i++) {
    const x = -1500 + rnd() * 3000, y = -1150 + rnd() * 2300;
    let clear = true;
    for (let j = 0; j < SAMPLES; j += 12) {
      if ((track[j].x - x) ** 2 + (track[j].y - y) ** 2 < 215 ** 2) { clear = false; break; }
    }
    if (clear) trees.push({ x, y, r: 26 + rnd() * 30, hue: rnd() });
  }
  for (let i = 0; i < 500; i++) {
    const x = -1450 + rnd() * 2900, y = -1100 + rnd() * 2200;
    flowers.push({ x, y, c: ['#ff5d8f', '#ffd23f', '#ffffff', '#c39bff'][i % 4] });
  }
  for (const frac of [0.06, 0.21, 0.38, 0.55, 0.72, 0.88]) {
    for (const side of [-1, 1]) {
      const p = pointAt(track.len * frac, side * (TRACK_HALF + 42));
      tires.push({ x: p.x, y: p.y, side });
    }
  }
  for (const [frac, side, c] of [[0.13, -1, '#e63946'], [0.47, 1, '#4361ee'], [0.8, -1, '#f77f00']]) {
    const p = pointAt(track.len * frac, side * (TRACK_HALF + 190));
    tents.push({ x: p.x, y: p.y, c, a: Math.atan2(p.ty, p.tx) });
  }
}

// ---------- racers ----------
const RACERS = [
  { name: 'YOU', color: '#e63946', dark: '#8f1d2c', helmet: '#ffd23f' },
  { name: 'PIP', color: '#4361ee', dark: '#24357e', helmet: '#ffffff' },
  { name: 'MOMO', color: '#2ec4b6', dark: '#14746a', helmet: '#ff5d8f' },
  { name: 'ZIGGY', color: '#f77f00', dark: '#9c4d00', helmet: '#173d1e' },
  { name: 'LULU', color: '#9b5de5', dark: '#5a2d96', helmet: '#ffd23f' },
  { name: 'BRUNO', color: '#43aa8b', dark: '#25634e', helmet: '#f1fa8c' },
  { name: 'KIKI', color: '#ff5d8f', dark: '#a11c4e', helmet: '#4dd0ff' },
  { name: 'OTTO', color: '#577590', dark: '#2f4356', helmet: '#ffffff' },
];
const TOTAL_LAPS = 3;
let karts = [], items = [], bananas = [], particles = [], confetti = [];
let state = 'title'; // title | countdown | racing | paused | finished
let countdownT = 0, raceTime = 0, lastBanner = '', toastT = 0, shake = 0;
let cam = { x: 0, y: -720, zoom: 0.62 };
const keys = {};
const mouse = { left: false, right: false, gas: false, brake: false };

function makeKart(i, gridS, lateral) {
  const p = pointAt(gridS, lateral);
  return {
    i, ...RACERS[i], x: p.x, y: p.y, angle: Math.atan2(p.ty, p.tx), speed: 0,
    idx: p.idx, progress: gridS, lap: 1, finished: false, finishTime: 0,
    item: null, boostT: 0, shieldT: 0, spinT: 0, skill: 0.9 + rnd() * 0.16,
    lane: lateral, laneT: 0, wheel: 0, drift: 0,
  };
}
function resetRace() {
  seed = 987654;
  karts = RACERS.map((_, i) => {
    const row = Math.floor(i / 2), col = i % 2;
    return makeKart(i, -70 - row * 95, col === 0 ? -48 : 48);
  });
  // Player starts at the back of the grid: more overtaking, more fun.
  // Swap slots with the last rival so every grid box holds exactly one kart.
  const you = karts[0], last = karts[7];
  const slot = { x: you.x, y: you.y, angle: you.angle, idx: you.idx, progress: you.progress };
  you.x = last.x; you.y = last.y; you.angle = last.angle; you.idx = last.idx; you.progress = last.progress;
  last.x = slot.x; last.y = slot.y; last.angle = slot.angle; last.idx = slot.idx; last.progress = slot.progress;
  items = [];
  for (const frac of [0.045, 0.17, 0.3, 0.44, 0.58, 0.71, 0.85, 0.925]) {
    for (const lat of [-52, 0, 52]) {
      const p = pointAt(track.len * frac, lat);
      items.push({ x: p.x, y: p.y, s: track.len * frac, active: true, respawn: 0, spin: rnd() * 6 });
    }
  }
  bananas = []; particles = []; confetti = [];
  raceTime = 0; shake = 0;
  const p = karts[0]; cam = { x: p.x + 130, y: p.y - 40, zoom: 0.66 };
  updateHud();
}
const player = () => karts[0];
function standings() { return [...karts].sort((a, b) => b.progress - a.progress); }
function ordinal(n) { return n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th'); }

// ---------- sound: tiny WebAudio bleeps, created on first gesture ----------
let audio = null, muted = false;
function beep(freq, dur = 0.12, type = 'square', gain = 0.05, slide = 0) {
  if (muted) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), audio.currentTime + dur);
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch { /* sound is optional */ }
}

// ---------- input: keyboard + mouse pedals ----------
window.addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key === ' ') useItem(player());
  if (e.key.toLowerCase() === 'p' || e.key === 'Escape') togglePause();
  if (e.key.toLowerCase() === 'r') startRace();
  if (e.key.toLowerCase() === 'm') { muted = !muted; toast(muted ? 'Sound off' : 'Sound on'); }
  if (e.key === 'Enter' && state !== 'racing') startRace();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
function bindPedal(id, prop) {
  const el = $(id);
  const on = (e) => { e.preventDefault(); mouse[prop] = true; };
  const off = () => { mouse[prop] = false; };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off);
}
bindPedal('btn-left', 'left'); bindPedal('btn-right', 'right');
bindPedal('btn-gas', 'gas'); bindPedal('btn-brake', 'brake');
$('btn-item').addEventListener('click', () => useItem(player()));
canvas.addEventListener('pointerdown', () => { if (state === 'racing') useItem(player()); });
$('start-btn').addEventListener('click', startRace);
$('again-btn').addEventListener('click', startRace);

function toast(msg) { $('toast').textContent = msg; $('toast').style.opacity = 1; toastT = 2.2; }
function banner(msg) { if (msg !== lastBanner) { $('banner').textContent = msg; lastBanner = msg; } }

function startRace() {
  resetRace();
  $('title').style.display = 'none';
  $('results').style.display = 'none';
  state = 'countdown'; countdownT = 3.6; lastBanner = '';
  beep(440, 0.1);
}
function togglePause() {
  if (state === 'racing') { state = 'paused'; banner('PAUSED'); }
  else if (state === 'paused') { state = 'racing'; banner(''); }
}

// ---------- items ----------
const ITEM_KINDS = [
  { kind: 'boost', label: '🚀 TURBO BOOST', icon: '🚀' },
  { kind: 'banana', label: '🍌 BANANA PEEL', icon: '🍌' },
  { kind: 'shield', label: '🛡 BUBBLE SHIELD', icon: '🛡' },
];
function useItem(k) {
  if (!k || !k.item || state !== 'racing' || k.spinT > 0) return;
  const kind = k.item; k.item = null;
  if (kind === 'boost') { k.boostT = 1.6; if (k.i === 0) { beep(300, 0.35, 'sawtooth', 0.05, 700); toast('🚀 TURBO!'); } }
  if (kind === 'shield') { k.shieldT = 6; if (k.i === 0) { beep(880, 0.2, 'sine', 0.06, 300); toast('🛡 Shield up!'); } }
  if (kind === 'banana') {
    bananas.push({ x: k.x - Math.cos(k.angle) * 46, y: k.y - Math.sin(k.angle) * 46, owner: k.i, age: 0 });
    if (k.i === 0) { beep(600, 0.15, 'square', 0.04, -250); toast('🍌 Peel dropped!'); }
  }
  if (k.i === 0) updateHud();
}
function burst(x, y, colors, n = 16, power = 190) {
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, v = (0.3 + rnd() * 0.7) * power;
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + rnd() * 0.6, t: 0, c: colors[i % colors.length], r: 3 + rnd() * 5 });
  }
}

// ---------- simulation ----------
function driveKart(k, dt, input) {
  const near = nearestIdx(k.x, k.y, k.idx);
  const prevS = track[k.idx].s;
  k.idx = near.idx;
  let ds = track[k.idx].s - prevS;
  if (ds > track.len / 2) ds -= track.len;
  if (ds < -track.len / 2) ds += track.len;
  if (state === 'racing' && !k.finished) k.progress += ds;
  const offroad = near.dist > TRACK_HALF - 6;

  if (k.spinT > 0) {
    k.spinT -= dt; k.angle += dt * 11; k.speed = lerp(k.speed, 0, dt * 3.2);
  } else {
    const top = (k.boostT > 0 ? 640 : 430) * (offroad && k.boostT <= 0 ? 0.42 : 1);
    if (input.gas) k.speed += (k.boostT > 0 ? 520 : 330) * dt;
    if (input.brake) k.speed -= (k.speed > 30 ? 560 : 240) * dt;
    k.speed -= k.speed * (input.gas ? 0.32 : 0.85) * dt;
    k.speed = clamp(k.speed, -150, top);
    const steerAuthority = clamp(Math.abs(k.speed) / 190, 0, 1) * (input.drift ? 1.65 : 1);
    k.angle += input.steer * 2.35 * steerAuthority * dt * Math.sign(k.speed || 1);
    k.drift = lerp(k.drift, input.drift && Math.abs(k.speed) > 200 ? input.steer : 0, dt * 7);
    if (input.drift && Math.abs(k.speed) > 200) {
      k.speed -= k.speed * 0.22 * dt;
      if (rnd() < 0.75) particles.push({ x: k.x - Math.cos(k.angle) * 26, y: k.y - Math.sin(k.angle) * 26, vx: -Math.cos(k.angle) * 40, vy: -Math.sin(k.angle) * 40, life: 0.55, t: 0, c: 'rgba(255,255,255,.75)', r: 7 + rnd() * 7 });
    }
  }
  k.boostT = Math.max(0, k.boostT - dt);
  k.shieldT = Math.max(0, k.shieldT - dt);
  k.x += Math.cos(k.angle) * k.speed * dt;
  k.y += Math.sin(k.angle) * k.speed * dt;
  k.wheel += k.speed * dt * 0.05;
  if (k.boostT > 0 && rnd() < 0.9) {
    particles.push({ x: k.x - Math.cos(k.angle) * 34, y: k.y - Math.sin(k.angle) * 34, vx: -Math.cos(k.angle) * 260, vy: -Math.sin(k.angle) * 260, life: 0.32, t: 0, c: rnd() < 0.5 ? '#ffd23f' : '#ff7b00', r: 6 + rnd() * 8 });
  }
  // laps + finish
  const lapNow = clamp(Math.floor(k.progress / track.len) + 1, 1, TOTAL_LAPS);
  if (lapNow > k.lap) {
    k.lap = lapNow;
    if (k.i === 0 && state === 'racing') { toast(lapNow === TOTAL_LAPS ? '🏁 FINAL LAP!' : `Lap ${lapNow} of ${TOTAL_LAPS}`); beep(784, 0.16, 'square', 0.05); }
  }
  if (!k.finished && k.progress >= TOTAL_LAPS * track.len) {
    k.finished = true; k.finishTime = raceTime;
    if (k.i === 0) finishRace();
  }
  // item pickup
  if (!k.item && state === 'racing') {
    for (const box of items) {
      if (box.active && (box.x - k.x) ** 2 + (box.y - k.y) ** 2 < 52 ** 2) {
        box.active = false; box.respawn = 7;
        const got = ITEM_KINDS[Math.floor(rnd() * 3)];
        k.item = got.kind;
        burst(box.x, box.y, ['#ffd23f', '#4dd0ff', '#ff5d8f', '#7cfc9b'], 18, 220);
        if (k.i === 0) { toast(`Got ${got.label}!`); beep(1046, 0.14, 'square', 0.05, 300); updateHud(); }
        break;
      }
    }
  }
  // banana peel
  for (const b of bananas) {
    if (b.age > 0.8 && b.owner !== k.i && (b.x - k.x) ** 2 + (b.y - k.y) ** 2 < 40 ** 2) {
      b.dead = true;
      if (k.shieldT > 0) {
        k.shieldT = 0; burst(k.x, k.y, ['#4dd0ff', '#ffffff'], 14, 200);
        if (k.i === 0) toast('🛡 Shield saved you!');
      } else {
        k.spinT = 1.15; burst(k.x, k.y, ['#ffd23f', '#fff3b0'], 16, 180);
        if (k.i === 0) { shake = 9; beep(220, 0.3, 'sawtooth', 0.06, -140); toast('🍌 You slipped!'); }
        else if (b.owner === 0) toast(`🍌 ${k.name} slipped on your peel!`);
      }
    }
  }
}
function aiInput(k, dt) {
  k.laneT -= dt;
  if (k.laneT <= 0) { k.laneT = 2 + rnd() * 3; k.lane = (rnd() * 2 - 1) * 58; }
  const look = 130 + Math.abs(k.speed) * 0.55;
  const target = pointAt(k.progress + look, k.lane);
  const want = Math.atan2(target.y - k.y, target.x - k.x);
  const diff = angDiff(want, k.angle);
  // slow for sharp bends, rubber-band gently so the pack stays dramatic
  const ahead = pointAt(k.progress + 330, 0);
  const bend = Math.abs(angDiff(Math.atan2(ahead.ty, ahead.tx), k.angle));
  const gap = player().progress - k.progress;
  const band = clamp(1 + gap / 9000, 0.93, 1.09);
  const cruise = 425 * k.skill * band * clamp(1.12 - bend * 0.55, 0.52, 1);
  if (k.item && rnd() < dt * 0.35) useItem(k);
  return {
    steer: clamp(diff * 2.6, -1, 1),
    gas: k.speed < cruise,
    brake: k.speed > cruise + 90,
    drift: Math.abs(diff) > 0.85 && k.speed > 300,
  };
}
function playerInput() {
  const steer = ((keys['a'] || keys['arrowleft'] || mouse.left) ? -1 : 0)
              + ((keys['d'] || keys['arrowright'] || mouse.right) ? 1 : 0);
  return {
    steer,
    gas: !!(keys['w'] || keys['arrowup'] || mouse.gas),
    brake: !!(keys['s'] || keys['arrowdown'] || mouse.brake),
    drift: !!keys['shift'],
  };
}
function step(dt) {
  if (state === 'countdown') {
    countdownT -= dt;
    const n = Math.ceil(countdownT - 0.6);
    banner(countdownT > 0.6 ? String(clamp(n, 1, 3)) : 'GO!');
    if (countdownT <= 0) { state = 'racing'; banner(''); beep(1046, 0.3, 'square', 0.06); }
    return;
  }
  if (state !== 'racing' && state !== 'finished') return;
  if (state === 'racing') raceTime += dt;
  for (const k of karts) driveKart(k, dt, k.i === 0 ? playerInput() : aiInput(k, dt));
  // kart-to-kart bumps
  for (let a = 0; a < karts.length; a++) for (let b = a + 1; b < karts.length; b++) {
    const A = karts[a], B = karts[b];
    const dx = B.x - A.x, dy = B.y - A.y, d2 = dx * dx + dy * dy;
    if (d2 > 1 && d2 < 58 ** 2) {
      const d = Math.sqrt(d2), push = (58 - d) / 2;
      A.x -= dx / d * push; A.y -= dy / d * push;
      B.x += dx / d * push; B.y += dy / d * push;
      if ((a === 0 || b === 0) && Math.abs(A.speed - B.speed) > 130) { shake = Math.max(shake, 5); beep(150, 0.1, 'square', 0.04); }
    }
  }
  for (const box of items) if (!box.active) { box.respawn -= dt; if (box.respawn <= 0) box.active = true; }
  for (const b of bananas) b.age += dt;
  bananas = bananas.filter((b) => !b.dead);
  updateParticles(dt);
  toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0;
  updateHud();
}
function updateParticles(dt) {
  for (const p of particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; }
  particles = particles.filter((p) => p.t < p.life);
  for (const c of confetti) { c.t += dt; c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 260 * dt; c.rot += c.vr * dt; }
  confetti = confetti.filter((c) => c.t < 4.5);
}
function finishRace() {
  state = 'finished';
  const order = standings();
  const place = order.findIndex((k) => k.i === 0) + 1;
  $('results-title').textContent = place === 1 ? '🏆 YOU WIN!' : `You finished ${ordinal(place)}`;
  $('results-sub').textContent = place === 1
    ? 'First across the line — the trophy is yours, champion!'
    : 'So close! One more race and that trophy is yours.';
  const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  $('results-table').innerHTML = order.map((k, idx) => {
    const t = k.i === 0 ? raceTime : raceTime + (player().progress - k.progress) / 400;
    return `<tr class="${k.i === 0 ? 'you' : ''}"><td>${ordinal(idx + 1)}</td><td><span style="color:${k.color}">●</span> ${k.name}</td><td class="r">${fmt(Math.max(0, t))}</td></tr>`;
  }).join('');
  $('results').style.display = 'flex';
  banner('');
  const p = player();
  for (let i = 0; i < 130; i++) {
    confetti.push({ x: p.x + (rnd() - 0.5) * 700, y: p.y - 260 - rnd() * 240, vx: (rnd() - 0.5) * 130, vy: 40 + rnd() * 90, rot: rnd() * 6, vr: (rnd() - 0.5) * 9, t: 0, c: ['#ffd23f', '#e63946', '#4dd0ff', '#7cfc9b', '#ff5d8f'][i % 5] });
  }
  beep(784, 0.18); setTimeout(() => beep(988, 0.18), 160); setTimeout(() => beep(1319, 0.34), 330);
}

// ---------- HUD ----------
function updateHud() {
  const p = player(); if (!p) return;
  $('lap-val').textContent = `${p.lap} / ${TOTAL_LAPS}`;
  $('pos-val').textContent = ordinal(standings().findIndex((k) => k.i === 0) + 1);
  $('time-val').textContent = `${Math.floor(raceTime / 60)}:${(raceTime % 60).toFixed(1).padStart(4, '0')}`;
  $('speed-val').textContent = Math.round(Math.abs(p.speed) * 0.36);
  const held = ITEM_KINDS.find((x) => x.kind === p.item);
  $('item-val').textContent = held ? `${held.icon} ${held.kind.toUpperCase()} — SPACE!` : '— empty —';
}

// ---------- drawing ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function trackPath() {
  ctx.beginPath();
  ctx.moveTo(track[0].x, track[0].y);
  for (let i = 4; i < SAMPLES; i += 4) ctx.lineTo(track[i].x, track[i].y);
  ctx.closePath();
}
function drawWorld(now) {
  // grass with mow stripes
  ctx.fillStyle = '#3f9e4d'; ctx.fillRect(cam.x - W, cam.y - H, W * 2, H * 2);
  ctx.fillStyle = 'rgba(255,255,255,.055)';
  const stripe = 190, x0 = Math.floor((cam.x - W) / stripe) * stripe;
  for (let x = x0; x < cam.x + W; x += stripe * 2) ctx.fillRect(x, cam.y - H, stripe, H * 2);
  for (const f of flowers) {
    if (Math.abs(f.x - cam.x) > W || Math.abs(f.y - cam.y) > H) continue;
    ctx.fillStyle = f.c; ctx.beginPath(); ctx.arc(f.x, f.y, 4, 0, 7); ctx.fill();
  }
  // curbs, asphalt, edge lines, centre dashes
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  trackPath(); ctx.strokeStyle = '#f4f4f4'; ctx.lineWidth = TRACK_HALF * 2 + 34; ctx.stroke();
  ctx.setLineDash([46, 46]); trackPath(); ctx.strokeStyle = '#e63946'; ctx.lineWidth = TRACK_HALF * 2 + 34; ctx.stroke();
  ctx.setLineDash([]);
  trackPath(); ctx.strokeStyle = '#4a4e57'; ctx.lineWidth = TRACK_HALF * 2; ctx.stroke();
  trackPath(); ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = TRACK_HALF * 1.45; ctx.stroke();
  ctx.setLineDash([34, 40]); trackPath(); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 7; ctx.stroke();
  ctx.setLineDash([]);
  drawStartLine(); drawGrid(); drawGrandstand(); drawTents(); drawTires();
  for (const t of trees) drawTree(t);
  for (const box of items) if (box.active) drawItemBox(box, now);
  for (const b of bananas) drawBanana(b);
  for (const p of particles) {
    ctx.globalAlpha = 1 - p.t / p.life; ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const k of sorted) drawKart(k, now);
  for (const c of confetti) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot); ctx.fillStyle = c.c;
    ctx.fillRect(-7, -4, 14, 8); ctx.restore();
  }
}
function drawStartLine() {
  const p = pointAt(0, 0), ang = Math.atan2(p.ty, p.tx);
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
  const rows = 8, cols = 3, cw = (TRACK_HALF * 2) / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#141414' : '#ffffff';
    ctx.fillRect(-16 + c * 11, -TRACK_HALF + r * cw, 11, cw);
  }
  // gantry banner
  ctx.fillStyle = '#26355e';
  ctx.fillRect(-14, -TRACK_HALF - 64, 28, 52); ctx.fillRect(-14, TRACK_HALF + 12, 28, 52);
  ctx.fillStyle = '#ffd23f'; roundRect(-30, -TRACK_HALF - 96, 60, TRACK_HALF * 2 + 192, 18); ctx.fill();
  ctx.strokeStyle = '#7a2d00'; ctx.lineWidth = 5; ctx.stroke();
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#7a2d00'; ctx.font = '900 44px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('★ TURBO KART GP ★', 0, 2);
  ctx.restore();
}
function drawGrid() {
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 5;
  for (let row = 0; row < 4; row++) for (const lat of [-48, 48]) {
    const p = pointAt(-70 - row * 95, lat), ang = Math.atan2(p.ty, p.tx);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
    ctx.strokeRect(-42, -30, 84, 60); ctx.restore();
  }
}
function drawGrandstand() {
  const p = pointAt(track.len * 0.012, -(TRACK_HALF + 235));
  const ang = Math.atan2(p.ty, p.tx);
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(-268, -88, 560, 196, 18); ctx.fill();
  ctx.fillStyle = '#e9edf5'; roundRect(-280, -100, 560, 196, 18); ctx.fill();
  ctx.strokeStyle = '#26355e'; ctx.lineWidth = 6; ctx.stroke();
  const crowd = ['#e63946', '#ffd23f', '#4dd0ff', '#7cfc9b', '#ff5d8f', '#ffffff'];
  let s = 4242;
  for (let row = 0; row < 5; row++) for (let i = 0; i < 34; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    ctx.fillStyle = crowd[s % crowd.length];
    ctx.beginPath(); ctx.arc(-258 + i * 15.5, -72 + row * 30, 6.5, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#e63946'; roundRect(-280, -128, 560, 34, 12); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.font = '900 25px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.fillText('GRAND PRIX GRANDSTAND', 0, -103);
  ctx.restore();
}
function drawTents() {
  for (const t of tents) {
    ctx.save(); ctx.translate(t.x, t.y); ctx.rotate(t.a);
    ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(8, 12, 92, 66, 0, 0, 7); ctx.fill();
    ctx.fillStyle = t.c; ctx.beginPath();
    ctx.moveTo(-88, 52); ctx.lineTo(0, -72); ctx.lineTo(88, 52); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath();
    ctx.moveTo(-34, 52); ctx.lineTo(0, -72); ctx.lineTo(34, 52); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#26355e'; ctx.fillRect(-3, -104, 6, 34);
    ctx.fillStyle = '#ffd23f'; ctx.beginPath();
    ctx.moveTo(3, -104); ctx.lineTo(40, -94); ctx.lineTo(3, -84); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
function drawTires() {
  for (const t of tires) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : '#e63946';
      ctx.beginPath(); ctx.arc(t.x + (i - 1) * 30, t.y, 17, 0, 7); ctx.fill();
      ctx.fillStyle = '#2b2b2b'; ctx.beginPath(); ctx.arc(t.x + (i - 1) * 30, t.y, 8, 0, 7); ctx.fill();
    }
  }
}
function drawTree(t) {
  if (Math.abs(t.x - cam.x) > W * 0.85 || Math.abs(t.y - cam.y) > H * 0.85) return;
  ctx.fillStyle = 'rgba(0,0,0,.20)';
  ctx.beginPath(); ctx.ellipse(t.x + 12, t.y + 14, t.r, t.r * 0.8, 0, 0, 7); ctx.fill();
  ctx.fillStyle = t.hue < 0.5 ? '#1e6b34' : '#2c8a44';
  ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, 7); ctx.fill();
  ctx.fillStyle = t.hue < 0.5 ? '#2c8a44' : '#43b35e';
  ctx.beginPath(); ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.68, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.18)';
  ctx.beginPath(); ctx.arc(t.x - t.r * 0.42, t.y - t.r * 0.45, t.r * 0.3, 0, 7); ctx.fill();
}
function drawItemBox(box, now) {
  const bob = Math.sin(now * 3.2 + box.spin) * 6;
  ctx.save(); ctx.translate(box.x, box.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(0, 30 - bob, 30, 10, 0, 0, 7); ctx.fill();
  ctx.rotate(Math.sin(now * 2 + box.spin) * 0.16);
  const grad = ctx.createLinearGradient(-28, -28, 28, 28);
  grad.addColorStop(0, '#7be7ff'); grad.addColorStop(0.55, '#4361ee'); grad.addColorStop(1, '#9b5de5');
  ctx.fillStyle = grad; roundRect(-28, -28, 56, 56, 13); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5; ctx.stroke();
  ctx.fillStyle = '#ffd23f'; ctx.font = '900 42px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 0, 3);
  ctx.restore();
}
function drawBanana(b) {
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(0.7);
  ctx.font = '40px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('🍌', 0, 0); ctx.restore();
}
function drawKart(k, now) {
  ctx.save(); ctx.translate(k.x, k.y);
  ctx.fillStyle = 'rgba(0,0,0,.32)';
  ctx.beginPath(); ctx.ellipse(5, 9, 46, 30, k.angle, 0, 7); ctx.fill();
  ctx.rotate(k.angle + k.drift * 0.32);
  // wheels
  ctx.fillStyle = '#191919';
  for (const [wx, wy] of [[24, -27], [24, 27], [-26, -29], [-26, 29]]) {
    roundRect(wx - 13, wy - 8, 26, 16, 6); ctx.fill();
    ctx.fillStyle = '#cfd6e4'; ctx.beginPath(); ctx.arc(wx, wy, 5, 0, 7); ctx.fill(); ctx.fillStyle = '#191919';
  }
  // body
  const grad = ctx.createLinearGradient(-40, 0, 44, 0);
  grad.addColorStop(0, k.dark); grad.addColorStop(0.5, k.color); grad.addColorStop(1, k.color);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(46, 0); ctx.quadraticCurveTo(40, -24, 12, -25); ctx.lineTo(-30, -25);
  ctx.quadraticCurveTo(-44, -22, -44, 0); ctx.quadraticCurveTo(-44, 22, -30, 25);
  ctx.lineTo(12, 25); ctx.quadraticCurveTo(40, 24, 46, 0); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3; ctx.stroke();
  // nose stripe + number roundel
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(46, 0); ctx.quadraticCurveTo(38, -11, 18, -11); ctx.lineTo(18, 11);
  ctx.quadraticCurveTo(38, 11, 46, 0); ctx.fill();
  ctx.fillStyle = k.dark; ctx.font = '900 19px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(k.i + 1), 30, 1);
  // spoiler
  ctx.fillStyle = k.dark; roundRect(-50, -30, 12, 60, 5); ctx.fill();
  ctx.fillStyle = '#ffd23f'; ctx.fillRect(-50, -30, 12, 9); ctx.fillRect(-50, 21, 12, 9);
  // seat + driver
  ctx.fillStyle = '#26355e'; roundRect(-24, -17, 30, 34, 10); ctx.fill();
  ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(-8, 0, 15, 0, 7); ctx.fill(); // suit
  ctx.fillStyle = k.helmet; ctx.beginPath(); ctx.arc(-6, 0, 12.5, 0, 7); ctx.fill(); // helmet
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.beginPath(); ctx.ellipse(-1, 0, 6, 9.5, 0, 0, 7); ctx.fill(); // visor
  ctx.strokeStyle = k.dark; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(12, 0, 10, 0, 7); ctx.stroke(); // steering wheel
  ctx.restore();
  if (k.shieldT > 0) {
    ctx.save(); ctx.translate(k.x, k.y);
    ctx.fillStyle = 'rgba(77,208,255,.22)'; ctx.strokeStyle = 'rgba(140,230,255,.95)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, 56 + Math.sin(now * 6) * 3, 0, 7); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // name tag / YOU marker
  ctx.save(); ctx.translate(k.x, k.y - 62);
  if (k.i === 0) {
    const bob = Math.sin(now * 5) * 4;
    ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#7a2d00'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-13, -16 + bob); ctx.lineTo(13, -16 + bob); ctx.lineTo(0, 2 + bob); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.font = '900 19px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.65)';
    ctx.strokeText('YOU', 0, -24 + bob); ctx.fillStyle = '#ffffff'; ctx.fillText('YOU', 0, -24 + bob);
  } else {
    ctx.font = '900 16px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.strokeText(k.name, 0, 0); ctx.fillStyle = '#ffffff'; ctx.fillText(k.name, 0, 0);
  }
  ctx.restore();
}
function drawMinimap() {
  const mw = minimap.width, mh = minimap.height;
  mctx.clearRect(0, 0, mw, mh);
  const sx = (x) => ((x + 1250) / 2500) * mw, sy = (y) => ((y + 950) / 1900) * mh;
  mctx.beginPath();
  mctx.moveTo(sx(track[0].x), sy(track[0].y));
  for (let i = 8; i < SAMPLES; i += 8) mctx.lineTo(sx(track[i].x), sy(track[i].y));
  mctx.closePath();
  mctx.strokeStyle = '#ffffff'; mctx.lineWidth = 15; mctx.lineJoin = 'round'; mctx.stroke();
  mctx.strokeStyle = '#4a4e57'; mctx.lineWidth = 10; mctx.stroke();
  mctx.fillStyle = '#ffd23f'; mctx.fillRect(sx(track[0].x) - 4, sy(track[0].y) - 10, 8, 20);
  for (const k of karts) {
    mctx.fillStyle = k.color; mctx.strokeStyle = '#fff'; mctx.lineWidth = k.i === 0 ? 4 : 2;
    mctx.beginPath(); mctx.arc(sx(k.x), sy(k.y), k.i === 0 ? 10 : 7, 0, 7); mctx.fill(); mctx.stroke();
  }
}
function render(now) {
  const p = player();
  if (p) {
    const lead = state === 'title' ? 0 : clamp(p.speed, 0, 500) * 0.34;
    const tx = p.x + Math.cos(p.angle) * lead, ty = p.y + Math.sin(p.angle) * lead;
    cam.x = lerp(cam.x, tx, 0.09); cam.y = lerp(cam.y, ty, 0.09);
    cam.zoom = lerp(cam.zoom, state === 'title' ? 0.6 : 0.78 - clamp(Math.abs(p.speed) / 650, 0, 1) * 0.13, 0.04);
  }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#2c7a3c'; ctx.fillRect(0, 0, W, H);
  ctx.translate(W / 2, H / 2);
  ctx.scale(cam.zoom, cam.zoom);
  const shx = shake > 0 ? (rnd() - 0.5) * shake : 0, shy = shake > 0 ? (rnd() - 0.5) * shake : 0;
  shake = Math.max(0, shake - 0.5);
  ctx.translate(-cam.x + shx, -cam.y + shy);
  drawWorld(now);
  drawMinimap();
}

// ---------- staged screenshot scenes (real renders, posed state) ----------
function poseKart(k, s, lateral, speed) {
  const p = pointAt(s, lateral);
  k.x = p.x; k.y = p.y; k.angle = Math.atan2(p.ty, p.tx); k.idx = p.idx;
  k.progress = s; k.speed = speed;
  k.lap = clamp(Math.floor(s / track.len) + 1, 1, TOTAL_LAPS);
}
function stageShot(kind) {
  resetRace();
  $('title').style.display = 'none';
  if (kind === 'start') {
    state = 'countdown'; countdownT = 2.6; banner('3');
    // grid as resetRace left it; camera frames grid + finish gantry + item boxes ahead
    const g = pointAt(-150, 0); cam = { x: g.x + 120, y: g.y + 30, zoom: 0.72 };
    raceTime = 0; updateHud();
  } else if (kind === 'play') {
    state = 'racing'; raceTime = 74.4;
    const base = track.len * 1.283; // lap 2, boosting toward an item row just ahead
    poseKart(karts[0], base, -34, 470); karts[0].boostT = 1.2; karts[0].item = 'banana';
    poseKart(karts[1], base + 185, 46, 420);
    poseKart(karts[2], base + 95, -60, 405);
    poseKart(karts[3], base - 120, 54, 395);
    poseKart(karts[4], base - 250, -46, 385); karts[4].shieldT = 5;
    poseKart(karts[5], base + 300, -18, 430);
    poseKart(karts[6], base - 385, 32, 375);
    poseKart(karts[7], base + 430, 12, 440);
    const bp = pointAt(base - 260, 20);
    bananas.push({ x: bp.x, y: bp.y, owner: 2, age: 3 });
    for (let i = 0; i < 26; i++) {
      particles.push({ x: karts[0].x - Math.cos(karts[0].angle) * (30 + i * 7), y: karts[0].y - Math.sin(karts[0].angle) * (30 + i * 7) + (rnd() - 0.5) * 22, vx: 0, vy: 0, life: 2, t: i * 0.03, c: i % 2 ? '#ffd23f' : '#ff7b00', r: 6 + rnd() * 8 });
    }
    toast('🚀 TURBO!'); toastT = 99;
    const p = karts[0]; cam = { x: p.x + Math.cos(p.angle) * 120, y: p.y + Math.sin(p.angle) * 120, zoom: 0.74 };
    updateHud();
  } else if (kind === 'end') {
    state = 'racing'; raceTime = 168.2;
    const base = TOTAL_LAPS * track.len - 60;
    poseKart(karts[0], base, -18, 460); karts[0].lap = 3;
    poseKart(karts[1], base - 240, 46, 420); karts[1].lap = 3;
    poseKart(karts[2], base - 390, -52, 405); karts[2].lap = 3;
    poseKart(karts[3], base - 560, 30, 390); karts[3].lap = 3;
    poseKart(karts[4], base - 760, -30, 380); karts[4].lap = 3;
    poseKart(karts[5], base - 980, 44, 370); karts[5].lap = 3;
    poseKart(karts[6], base - 1230, -46, 360); karts[6].lap = 3;
    poseKart(karts[7], base - 1500, 16, 350); karts[7].lap = 3;
    karts[0].progress = TOTAL_LAPS * track.len + 1; // just crossed first
    const p = karts[0]; cam = { x: p.x - 60, y: p.y + 20, zoom: 0.72 };
    finishRace(); state = 'finished';
    updateHud();
  }
}

// ---------- main loop ----------
resetRace();
if (SHOT) stageShot(SHOT);
let last = performance.now();
function frame(nowMs) {
  const dt = clamp((nowMs - last) / 1000, 0, 0.05);
  last = nowMs;
  if (!SHOT) step(dt); else updateParticles(dt * 0.35);
  render(nowMs / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
