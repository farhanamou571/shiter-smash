/* Shiter Smash: Dhaka Winter Badminton
   Plain JavaScript, Canvas 2D and Web Audio. No libraries.
   World units are metres. x = 0 is the net, the player is on the left (x < 0).
   Sections: helpers · config · audio · input · physics · shot solver · players & AI · rules · scene · HUD/menus · loop */
(() => {
'use strict';

// ---------- helpers ----------
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];
const sgn = v => v < 0 ? -1 : 1;
function seeded(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------- config ----------
const G = 9.81;             // gravity
const K = 0.205;            // shuttle drag: terminal speed sqrt(G/K) = 6.9 m/s, close to a real feather shuttle
const NET_H = 1.55, HALF = 6.7, SHORT = 1.98;
const DT = 1 / 120;          // fixed physics step
const REACH_R = 1.02;        // racket reach radius around the hitting centre
const BASE_X = 3.5;          // home position, distance from the net

const RIVALS = [
  { id: 'rafi', name: 'Rafi', venue: 'Mirpur lane', vkey: 'lane', age: 'Age 12, the fastest kid on the block',
    desc: 'Quick on his feet, but he loves to smash and makes mistakes.', lvl: 1,
    shirt: '#2f80ed', shorts: '#1b2a55', skin: '#a8714a', hair: '#1a1108',
    ai: { speed: 4.3, react: 0.26, err: 0.9, smash: 0.55, drop: 0.2, mistake: 0.13, leaveOut: 0.4, power: 22, def: 0.42 } },
  { id: 'kamal', name: 'Kamal Mama', venue: 'Dhanmondi rooftop', vkey: 'roof', age: 'Your uncle, 45, played for his college',
    desc: 'Slow but his smash is a hammer. The rooftop wind changes every rally.', lvl: 2,
    shirt: '#f2f2ea', shorts: '#2b2b2b', skin: '#8d5a3a', hair: '#4b4b4b', belly: 1,
    ai: { speed: 4.0, react: 0.2, err: 0.6, smash: 0.75, drop: 0.25, mistake: 0.07, leaveOut: 0.65, power: 27, def: 0.62 } },
  { id: 'shathi', name: 'Shathi Apa', venue: 'Old Dhaka alley', vkey: 'old', age: 'Para champion three winters running',
    desc: 'Patient, accurate and loves tricky drops. Then the power goes out.', lvl: 3,
    shirt: '#c2185b', shorts: '#2a1030', skin: '#9b6545', hair: '#120a06', long: 1,
    ai: { speed: 5.0, react: 0.15, err: 0.38, smash: 0.45, drop: 0.45, mistake: 0.04, leaveOut: 0.85, power: 25, def: 0.8 } },
];
const ME = { name: 'You', shirt: '#1f9a63', shorts: '#13243f', skin: '#9a6444', hair: '#120b05', band: '#e0485a' };

// ---------- state ----------
const cv = $('c'), cx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, SC = 40, OX = 0, OY = 0;
const S = { mode: 'menu', rival: 0, target: 11, score: [0, 0], server: 0, phase: 'serve', phaseT: 0, t: 0,
  rally: 0, lastHit: -1, crossed: false, serveHit: false, wind: 0, windT: 0, dark: 0, darkLeft: 0, blackoutDone: false,
  stats: null, paused: false, slow: 1, flash: 0, shake: 0, history: [] };
const save = (() => { try { return JSON.parse(localStorage.getItem('shiter-smash') || '{}'); } catch (e) { return {}; } })();
function persist() { try { localStorage.setItem('shiter-smash', JSON.stringify(save)); } catch (e) {} }
save.won = save.won || {};

const sh = { x: 0, y: 0, vx: 0, vy: 0, live: false, held: true, trail: [], spin: 0, kind: '', ground: 0 };
const players = [mkPlayer(0), mkPlayer(1)];
function mkPlayer(i) { return { i, side: i === 0 ? -1 : 1, f: i === 0 ? 1 : -1, x: 0, y: 0, vx: 0, vy: 0, swing: 0, swingKind: '', cool: 0,
  look: null, ai: null, plan: null, dirHeld: 0, run: 0, breath: rand(0, 2), lastShot: '' }; }
const parts = [];
const events = [];
function ev(k, d) { events.push({ k, t: +S.t.toFixed(2), ...d }); if (events.length > 3000) events.shift(); window.__ssEv = events; }

// ---------- audio ----------
let AC = null, master = null, muted = false, amb = null;
function audioInit() {
  if (AC) return; const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
  AC = new A(); master = AC.createGain(); master.gain.value = muted ? 0 : 0.8;
  const comp = AC.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
  master.connect(comp); comp.connect(AC.destination);
  if (AC.resume) AC.resume();
}
let noiseBuf = null;
function noise() { if (!noiseBuf) { noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const n = AC.createBufferSource(); n.buffer = noiseBuf; return n; }
function burst(freq, q, dur, vol, type = 'bandpass', when = 0) {
  if (!AC) return; const t = AC.currentTime + when; const n = noise(), f = AC.createBiquadFilter(), g = AC.createGain();
  f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  n.connect(f); f.connect(g); g.connect(master); n.start(t, Math.random() * 0.5); n.stop(t + dur + 0.02);
}
function tone(type, f0, f1, dur, vol, when = 0) {
  if (!AC) return; const t = AC.currentTime + when; const o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}
const SFX = {
  hit(p) { burst(2400 + p * 900, 1.2, 0.07, 0.22 + p * 0.1); tone('sine', 260, 120, 0.06, 0.12); },
  smash() { burst(1800, 0.8, 0.12, 0.42); tone('triangle', 420, 90, 0.12, 0.16); burst(5200, 2, 0.05, 0.12, 'highpass'); },
  drop() { burst(3200, 2, 0.05, 0.12); tone('sine', 520, 300, 0.05, 0.06); },
  net() { tone('sine', 140, 70, 0.18, 0.18); burst(900, 3, 0.18, 0.12); },
  land() { burst(700, 1, 0.08, 0.1, 'lowpass'); },
  point(w) { const b = w ? 660 : 440; tone('triangle', b, b, 0.12, 0.08); tone('triangle', b * 1.25, b * 1.25, 0.18, 0.08, 0.1); },
  cheer(v = 1) { if (!AC) return; const t = AC.currentTime; const n = noise(), f = AC.createBiquadFilter(), g = AC.createGain(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.6;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 * v, t + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    n.connect(f); f.connect(g); g.connect(master); n.start(t); n.stop(t + 1.7);
    for (let i = 0; i < 3; i++) tone('sine', rand(500, 800), rand(800, 1100), 0.35, 0.025 * v, 0.1 + i * 0.12); },
  bell() { [0, 0.16].forEach(w => { tone('sine', 2100, 2080, 0.4, 0.03, w); tone('sine', 3350, 3300, 0.25, 0.015, w); }); },
  step() { burst(300, 1, 0.03, 0.03, 'lowpass'); },
  whoosh() { burst(1500, 0.7, 0.12, 0.05); },
  power(off) { if (off) { tone('sawtooth', 120, 40, 0.4, 0.06); burst(400, 1, 0.3, 0.08, 'lowpass'); } else { tone('square', 50, 50, 0.6, 0.02); tone('sine', 100, 100, 0.6, 0.04); } },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.25, 0.08, i * 0.12)); },
  lose() { [392, 330, 262].forEach((f, i) => tone('triangle', f, f * 0.98, 0.3, 0.07, i * 0.16)); },
};
function ambience(on) {
  if (!AC) return;
  if (on && !amb) { const n = noise(); n.loop = true; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; const g = AC.createGain(); g.gain.value = 0.012;
    n.connect(f); f.connect(g); g.connect(master); n.start(); amb = { n, g }; }
  if (!on && amb) { try { amb.n.stop(); } catch (e) {} amb = null; }
}
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? 'Sound off' : 'Sound on'; if (master) master.gain.value = muted ? 0 : 0.8; };

// ---------- input ----------
const keys = {};
const press = { hit: 0, drop: 0, jump: 0 };
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return; keys[k] = true; audioInit();
  if (k === 'j' || k === ' ' || k === 'enter') press.hit = 0.14;
  if (k === 'k' || k === 'l') press.drop = 0.14;
  if (k === 'w' || k === 'arrowup') press.jump = 0.12;
  if ((k === 'escape' || k === 'p') && S.mode === 'play') togglePause();
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (S.mode === 'play' && !S.paused && !window.__ssBot) togglePause(); });
const touch = { l: false, r: false };
function bindPad(id, down, up) {
  const el = $(id);
  el.addEventListener('pointerdown', e => { e.preventDefault(); audioInit(); el.classList.add('dn'); el.setPointerCapture && el.setPointerCapture(e.pointerId); down(); });
  const off = e => { el.classList.remove('dn'); up && up(); };
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
}
bindPad('tl', () => touch.l = true, () => touch.l = false);
bindPad('tr', () => touch.r = true, () => touch.r = false);
bindPad('tj', () => press.jump = 0.12);
bindPad('td', () => press.drop = 0.14);
bindPad('th', () => press.hit = 0.14);
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;

// ---------- physics ----------
// Quadratic drag on the velocity relative to the air (wind). The same function drives the game and every prediction.
function stepShuttle(o, dt, wind) {
  const rx = o.vx - wind, ry = o.vy; const sp = Math.hypot(rx, ry);
  o.vx += -K * sp * rx * dt; o.vy += (-G - K * sp * ry) * dt;
  o.x += o.vx * dt; o.y += o.vy * dt;
}
// Fly a shuttle forward. Returns landing x, flight time, height at the net, and sampled points.
function simulate(x, y, vx, vy, wind, keep) {
  const o = { x, y, vx, vy }; let t = 0, ny = null; const pts = keep ? [] : null; let px = x;
  for (let i = 0; i < 1400; i++) {
    stepShuttle(o, DT, wind); t += DT;
    if (ny === null && sgn(px) !== sgn(o.x) && px !== 0) ny = o.y;
    px = o.x;
    if (keep && (i & 1) === 0) pts.push({ x: o.x, y: o.y, t, vx: o.vx, vy: o.vy });
    if (o.y <= 0) break;
  }
  return { lx: o.x, t, ny, pts };
}

// ---------- shot solver ----------
// Given a contact point and a wanted landing spot, search for the launch that gets there.
function bySpeed(x, y, dir, ang, dist, wind) { // fixed angle, find speed
  let lo = 2, hi = 48, best = null;
  for (let i = 0; i < 22; i++) { const v = (lo + hi) / 2; const r = simulate(x, y, Math.cos(ang) * v * dir, Math.sin(ang) * v, wind); const d = r.lx * dir;
    best = { vx: Math.cos(ang) * v * dir, vy: Math.sin(ang) * v, r, d }; if (d < dist) lo = v; else hi = v; }
  return best;
}
function byAngle(x, y, dir, speed, dist, wind, a0, a1) { // fixed speed, find angle (steeper = shorter)
  let lo = a0, hi = a1, best = null;
  for (let i = 0; i < 20; i++) { const a = (lo + hi) / 2; const r = simulate(x, y, Math.cos(a) * speed * dir, Math.sin(a) * speed, wind); const d = r.lx * dir;
    best = { vx: Math.cos(a) * speed * dir, vy: Math.sin(a) * speed, r, d }; if (d < dist) lo = a; else hi = a; }
  return best;
}
const D2R = Math.PI / 180;
function solveShot(kind, x, y, dir, dist, wind, power) {
  let s = null;
  const netOK = s => s && s.r.ny !== null && s.r.ny > NET_H + 0.12;
  if (kind === 'smash') {
    s = byAngle(x, y, dir, power, dist, wind, -50 * D2R, 6 * D2R);
    if (!netOK(s)) { s = byAngle(x, y, dir, power * 0.8, Math.max(dist, 4.6), wind, -40 * D2R, 12 * D2R); if (!netOK(s)) kind = 'drive'; else s.kind = 'smash'; }
    else s.kind = 'smash';
  }
  if (kind === 'drive') {
    s = byAngle(x, y, dir, 15.5, dist, wind, -12 * D2R, 24 * D2R);
    if (!netOK(s) || Math.abs(s.d - dist) > 0.6) kind = 'clear'; else s.kind = 'drive';
  }
  if (kind === 'drop' || kind === 'net') {
    for (let a = kind === 'net' ? 40 : 8; a <= 70; a += 6) { s = bySpeed(x, y, dir, a * D2R, dist, wind); if (netOK(s)) break; }
    if (s) s.kind = 'drop';
  }
  if (kind === 'clear' || kind === 'lift' || kind === 'serveH') {
    // Heavy drag means steep shots fall short. Start high and lower the angle until the shot reaches its target.
    const top = kind === 'lift' ? 56 : kind === 'serveH' ? 58 : 44;
    for (let a = top; a >= 26; a -= 3) { s = bySpeed(x, y, dir, a * D2R, dist, wind); if (s.d > dist - 0.25 && Math.hypot(s.vx, s.vy) < 46) break; }
    s.kind = kind === 'serveH' ? 'serve' : kind;
  }
  if (kind === 'serveS') { for (let a = 18; a <= 60; a += 6) { s = bySpeed(x, y, dir, a * D2R, dist, wind); if (netOK(s)) break; } s.kind = 'serve'; }
  return s;
}

// ---------- players & AI ----------
function hitCentre(p) { return { x: p.x + p.f * 0.3, y: p.y + 1.45 }; }
function canHit(p) { return sh.live && S.lastHit !== p.i && (sgn(sh.x) === p.side || Math.abs(sh.x) < 0.5); }

function chooseShot(p, isHuman, wantDrop) {
  const h = sh.y, opp = players[1 - p.i]; const dirNet = -p.side; // direction toward the net
  const hold = isHuman ? p.dirHeld * dirNet : 0; // +1 = toward net, -1 = away from net
  const deep = Math.abs(p.x) > 4.2;
  let kind, dist;
  if (isHuman) {
    if (wantDrop) { kind = Math.abs(p.x) < 2.2 && h < 1.6 ? 'net' : 'drop'; dist = kind === 'net' ? 1.1 : (hold > 0 ? 1.2 : 1.9); }
    else if (h > 2.25 && p.y > 0.15 || h > 2.6) { kind = 'smash'; dist = hold > 0 ? 3.0 : hold < 0 ? 5.6 : 4.4; }
    else if (h < 0.95) { kind = 'lift'; dist = hold > 0 ? 4.6 : 5.9; }
    else if (hold > 0 && h < 2.3) { kind = 'drive'; dist = 5.2; }
    else { kind = 'clear'; dist = hold > 0 ? 5.0 : 6.15; }
  } else {
    const A = p.ai; const oppDeep = Math.abs(opp.x) > 4.4, oppNet = Math.abs(opp.x) < 2.4;
    const r = Math.random();
    if ((h > 2.3 && p.y > 0.1 || h > 2.6) && r < A.smash) { kind = 'smash'; dist = oppDeep ? rand(2.6, 3.6) : rand(4.2, 5.8); }
    else if (h < 0.95) { kind = Math.random() < A.drop * 0.8 && Math.abs(p.x) < 2.4 ? 'net' : 'lift'; dist = kind === 'net' ? rand(0.8, 1.4) : rand(5.4, 6.3); }
    else if (oppDeep && r < A.drop + 0.25) { kind = 'drop'; dist = rand(1.0, 2.2); }
    else if (oppNet) { kind = 'clear'; dist = rand(5.6, 6.35); }
    else if (h > 1.0 && h < 2.2 && Math.random() < 0.35) { kind = 'drive'; dist = rand(4.4, 6.0); }
    else { kind = Math.random() < A.drop ? 'drop' : 'clear'; dist = kind === 'drop' ? rand(1.1, 2.3) : rand(5.5, 6.35); }
    if (deep && kind === 'smash') dist = Math.max(dist, 3.6);
  }
  return { kind, dist };
}

function doHit(p, wantDrop, q) {
  const isHuman = p.i === 0 && !window.__ssBot;
  const c = chooseShot(p, isHuman, wantDrop);
  let { kind, dist } = c; const dir = -p.side;
  p.inSpd = Math.hypot(sh.vx, sh.vy);
  // quality (0 = racket frame, 1 = sweet spot) shifts the target
  let err = 0;
  let netMiss = false;
  if (p.ai) {
    // pressure: little time to reach the shuttle, or a fast incoming shot, makes errors more likely
    const pr = p.plan ? clamp((0.3 - (p.plan.margin ?? 0.3)) / 0.3, 0, 1) : 0.5; const fast = clamp((p.inSpd - 12) / 14, 0, 1);
    const prs = Math.max(pr, fast * 0.8) * (1.15 - p.ai.def);
    err = p.ai.err * (Math.random() - 0.5) * (1.2 + prs * 2);
    if (Math.random() < p.ai.mistake + prs * 0.35) { if (Math.random() < 0.5) { kind = kind === 'smash' ? 'smash' : 'clear'; dist = HALF + rand(0.25, 1.1); } else netMiss = true; }
    if (prs > 0.3 && kind === 'smash') kind = 'clear';
  }
  else { err = (1 - q) * (Math.random() - 0.35) * 2.4 + (window.__ssBot ? (window.__ssBotErr || 0) * (Math.random() - 0.5) : 0); }
  dist = clamp(dist + err, 0.3, 8);
  const power = p.ai ? p.ai.power : 25 + (p.y > 0.3 ? 3 : 0);
  let s = solveShot(kind, sh.x, sh.y, dir, dist, S.wind, power);
  if (!s) return false;
  let vx = s.vx, vy = s.vy;
  if (!p.ai && q < 0.18) { vx *= 0.72; vy *= 0.8; } // frame hit
  if (netMiss) { vx *= 0.8; vy = vy > 0 ? vy * 0.45 : vy * 1.3; }
  sh.vx = vx; sh.vy = vy; sh.kind = s.kind; sh.trail.length = 0;
  S.lastHit = p.i; S.crossed = false; S.serveHit = false; S.rally++;
  p.lastShot = s.kind; p.swingKind = s.kind;
  const spd = Math.hypot(vx, vy);
  if (s.kind === 'smash') { SFX.smash(); S.shake = 0.25; S.flash = 0.12; if (p.i === 0) { S.stats.smash++; S.stats.top = Math.max(S.stats.top, spd * 3.6); } burstParts(sh.x, sh.y, '#fff3c4', 10); }
  else if (s.kind === 'drop') SFX.drop(); else SFX.hit(Math.min(1, spd / 20));
  if (p.i === 0) S.stats.shots++;
  ev('hit', { p: p.i, kind: s.kind, q: +q.toFixed(2), d: +dist.toFixed(2), spd: +spd.toFixed(1) });
  return true;
}

function burstParts(x, y, col, n) { for (let i = 0; i < n; i++) parts.push({ x, y, vx: rand(-3, 3), vy: rand(-1, 4), life: rand(0.25, 0.5), max: 0.5, col, r: rand(0.02, 0.05) }); }

// AI planning: predict the flight with the same physics, pick a reachable contact point.
function aiPlan(p) {
  const A = p.ai; const r = simulate(sh.x, sh.y, sh.vx, sh.vy, S.wind, true);
  const out = Math.abs(r.lx) > HALF + 0.05 && sgn(r.lx) === p.side;
  if (out && Math.random() < A.leaveOut) { p.plan = { leave: true, x: p.side * BASE_X, t: 99 }; return; }
  let best = null;
  for (const pt of r.pts) {
    if (sgn(pt.x) !== p.side || Math.abs(pt.x) < 0.35) continue;
    if (pt.t < A.react * 0.6) continue;
    const standX = clamp(pt.x - p.f * 0.3, p.side < 0 ? -HALF - 0.6 : 0.35, p.side < 0 ? -0.35 : HALF + 0.6);
    const need = Math.abs(standX - p.x) / A.speed + A.react;
    const jumpH = pt.y - 2.35; // need jump?
    const ok = need <= pt.t && pt.y > 0.25 && pt.y < 3.2;
    if (!ok) continue;
    let score = 0;
    if (pt.y > 2.35 && pt.y < 3.1) score = 3 + A.smash; // smash chance
    else if (pt.y >= 1.0 && pt.y <= 2.35) score = 2;
    else score = 1;
    score -= pt.t * 0.25; // earlier is better
    if (!best || score > best.score) best = { x: standX, t: pt.t, y: pt.y, jump: jumpH > 0, score, born: S.t, margin: pt.t - need };
  }
  if (!best) { // scramble to the latest point
    const last = r.pts.filter(pt => sgn(pt.x) === p.side && pt.y < 1.2).pop() || r.pts[r.pts.length - 1];
    best = { x: clamp(last.x - p.f * 0.3, -HALF - 0.6, HALF + 0.6), t: last.t, y: last.y, jump: false, born: S.t, margin: 0 };
  }
  p.plan = best; p.plan.at = S.t + best.t; p.plan.wait = A.react;
}

function updateAI(p, dt) {
  const A = p.ai; let tx;
  const incoming = sh.live && S.lastHit !== p.i && (sgn(sh.vx) === p.side || sgn(sh.x) === p.side);
  if (S.phase === 'serve') { tx = serveSpot(p); }
  else if (incoming) {
    if (!p.plan || p.plan.hitFor !== S.rally) { aiPlan(p); p.plan.hitFor = S.rally; }
    if (S.t - p.plan.born < A.react) tx = p.x; else tx = p.plan.x;
    if (p.plan.jump && p.y === 0 && p.plan.at - S.t < 0.43 && p.plan.at - S.t > 0.2) jump(p);
  } else { tx = p.side * (S.lastHit === p.i ? BASE_X - 0.4 : BASE_X); p.plan = null; }
  const d = tx - p.x; const want = Math.abs(d) < 0.05 ? 0 : sgn(d) * Math.min(A.speed, Math.abs(d) * 9);
  p.vx = lerp(p.vx, want, clamp(dt * 14, 0, 1));
  // swing when the shuttle is in reach
  if (incoming && p.plan && !p.plan.leave && canHit(p)) {
    const c = hitCentre(p); const dd = Math.hypot(sh.x - c.x, sh.y - c.y);
    if (dd < REACH_R * 0.92) { if (p.plan.whiff === undefined) p.plan.whiff = Math.random() > p.ai.def + 0.12 && (Math.hypot(sh.vx, sh.vy) > 14 || p.plan.margin < 0.05);
      swing(p); if (p.plan.whiff) { p.plan.leave = true; ev('whiff', { p: p.i }); } else { const q = 1 - dd / REACH_R; doHit(p, false, q); } }
  }
}

function botHuman(p, dt) { // autopilot for the left player (testing and demo video)
  if (!p.ai) p.ai = Object.assign({}, RIVALS[2].ai, { speed: 5.2, react: 0.18, err: 0.5, mistake: 0.05, leaveOut: 0.8, power: 26, smash: 0.6, drop: 0.35 }, window.__ssBotAI || {});
  updateAI(p, dt);
}

function swing(p) { if (p.swing <= 0) { p.swing = 0.3; SFX.whoosh(); } }
function jump(p) { if (p.y === 0) { p.vy = 4.3; } }

function updateHuman(p, dt) {
  let mv = 0;
  if (keys.a || keys.arrowleft || touch.l) mv -= 1;
  if (keys.d || keys.arrowright || touch.r) mv += 1;
  p.dirHeld = mv;
  const want = mv * 5.4; p.vx = lerp(p.vx, want, clamp(dt * (mv ? 16 : 12), 0, 1));
  if (press.jump > 0 && p.y === 0) { jump(p); press.jump = 0; }
  if (S.phase === 'serve' && S.server === 0) {
    if (press.hit > 0 || press.drop > 0) { humanServe(press.drop > 0); press.hit = press.drop = 0; }
    return;
  }
  if (press.hit > 0 || press.drop > 0) { if (p.swing <= 0) { p.swing = 0.3; p.wantDrop = press.drop > 0; SFX.whoosh(); } press.hit = press.drop = 0; }
  if (p.swing > 0.06 && canHit(p)) {
    const c = hitCentre(p); const dd = Math.hypot(sh.x - c.x, sh.y - c.y);
    if (dd < REACH_R) { const q = 1 - dd / REACH_R; doHit(p, p.wantDrop, q); p.swing = Math.min(p.swing, 0.14); }
  }
}

function movePlayer(p, dt) {
  p.x += p.vx * dt;
  const lo = p.side < 0 ? -HALF - 0.8 : 0.3, hi = p.side < 0 ? -0.3 : HALF + 0.8;
  p.x = clamp(p.x, lo, hi);
  if (p.y > 0 || p.vy > 0) { p.vy -= G * dt; p.y += p.vy * dt; if (p.y <= 0) { p.y = 0; p.vy = 0; SFX.step(); } }
  if (p.swing > 0) p.swing -= dt;
  p.run += Math.abs(p.vx) * dt * 2.2;
  p.breath -= dt; if (p.breath < 0) { p.breath = rand(1.4, 2.4); parts.push({ x: p.x + p.f * 0.22, y: p.y + 1.62, vx: p.f * 0.25, vy: 0.12, life: 1.1, max: 1.1, col: 'breath', r: 0.05 }); }
}

// ---------- rules ----------
function serveSpot(p) { return p.side * (S.server === p.i ? 2.6 : 3.2); }
function setupServe() {
  S.phase = 'serve'; S.phaseT = 0; S.rally = 0; S.lastHit = -1; S.crossed = false;
  const p = players[S.server];
  for (const q of players) { q.x = serveSpot(q); q.vx = 0; q.y = 0; q.vy = 0; q.plan = null; q.swing = 0; }
  sh.live = false; sh.held = true; sh.trail.length = 0; updateHeld();
  if (S.rival === 1) { S.wind = clamp(Math.sin(S.windT * 0.7) * 2.4 + rand(-0.8, 0.8), -3, 3); }
  hud();
}
function updateHeld() { const p = players[S.server]; sh.x = p.x + p.f * 0.35; sh.y = p.y + 1.0; sh.vx = sh.vy = 0; }
function launchServe(p, short) {
  const dir = -p.side; let dist = short ? rand(2.15, 2.6) : rand(5.6, 6.3);
  if (p.ai) dist += (Math.random() - 0.5) * p.ai.err * 0.4; else if (window.__ssBot) dist += (Math.random() - 0.5) * 0.3;
  sh.y = 1.0; sh.x = p.x + p.f * 0.35;
  const s = solveShot(short ? 'serveS' : 'serveH', sh.x, sh.y, dir, dist, S.wind, 0);
  sh.vx = s.vx; sh.vy = s.vy; sh.live = true; sh.held = false; sh.kind = 'serve';
  S.phase = 'rally'; S.lastHit = p.i; S.crossed = false; S.serveHit = true; S.rally = 1; S.serveShort = short;
  swing(p); p.swingKind = 'serve'; SFX.hit(0.4); ev('serve', { p: p.i, short });
}
function humanServe(short) { launchServe(players[0], short); }

function pointTo(w, why) {
  if (S.phase !== 'rally') return;
  S.phase = 'point'; S.phaseT = 0; sh.live = false;
  S.score[w]++; S.server = w;
  if (S.mode !== 'play') { if (S.score[w] > 9) S.score = [0, 0]; return; }
  const st = S.stats; st.longest = Math.max(st.longest, S.rally);
  S.history.push({ w, why, rally: S.rally, by: S.lastHit, kind: sh.kind });
  if (w === 0) { if (why === 'in' && S.lastHit === 0) st.winners++; if (S.lastHit === 0 && sh.kind === 'smash' && why === 'in') st.smashW++; }
  else { if (S.lastHit === 0 && (why === 'out' || why === 'net' || why === 'short')) st.errors++; if (why === 'in' && S.lastHit === 1) st.beaten++; }
  ev('point', { w, why, rally: S.rally, score: S.score.slice() });
  SFX.point(w === 0); if (S.rally >= 8 || (why === 'in' && sh.kind === 'smash')) SFX.cheer(S.rally >= 12 ? 1.4 : 1);
  const opn = RIVALS[S.rival].name;
  let line;
  if (why === 'out') line = S.lastHit === 0 ? pick(['Out. Watch the lines.', 'Long! Just out.', 'Out by a hand.']) : pick([`Out! ${opn} hit it long.`, 'Out. Free point.', 'Long. Good leave.']);
  else if (why === 'net') line = S.lastHit === 0 ? pick(['Into the net.', 'Net. Lift it higher.']) : pick([`Net! ${opn} misses.`, 'Into the net. Point to you.']);
  else if (why === 'short') line = 'Service fault: too short.';
  else if (sh.kind === 'smash') line = w === 0 ? pick(['Darun smash!', 'What a smash!', 'Boom. Unreturnable.']) : pick([`${opn} smashes it home.`, 'Too fast to reach.']);
  else line = w === 0 ? pick(['Shabash! Your point.', 'Clean winner.', 'Point to you.', 'Nicely placed.']) : pick([`${opn} wins the point.`, 'It drops in. Their point.', 'Too far to reach.']);
  if (S.rally >= 10) line = `${S.rally}-shot rally! ` + line;
  say(line, 1.8);
  // blackout in Old Dhaka
  if (S.rival === 2 && !S.blackoutDone && S.score[0] + S.score[1] >= Math.max(4, Math.floor(S.target * 0.55))) {
    S.blackoutDone = true; S.darkLeft = 2; S.dark = 1; SFX.power(true); ev('blackout', {}); setTimeout(() => say('Load-shedding! The power is out. Play on by phone torchlight.', 2.6), 300);
  } else if (S.darkLeft > 0) { S.darkLeft--; if (S.darkLeft === 0) { S.dark = 0; SFX.power(false); ev('power', {}); setTimeout(() => say('The generator is on. Lights are back.', 2), 300); } }
  hud();
  const [a, b] = S.score; const tgt = S.target, cap = tgt === 21 ? 30 : tgt + 4;
  if ((a >= tgt || b >= tgt) && Math.abs(a - b) >= 2 || a >= cap || b >= cap) { S.phase = 'over'; S.phaseT = 0; setTimeout(() => endMatch(a > b), 1300); banner(a > b ? 'Match point won' : 'Game over'); }
  else if (a === tgt - 1 && a > b || b === tgt - 1 && b > a) setTimeout(() => banner('Game point'), 200);
}

function updateRules(dt) {
  S.phaseT += dt;
  if (S.phase === 'serve') {
    updateHeld();
    const p = players[S.server];
    if (p.ai && S.phaseT > 1.1) { const opp = players[1 - p.i]; launchServe(p, Math.random() < (Math.abs(opp.x) > 3 ? 0.55 : 0.3)); }
  }
  if (S.phase === 'point' && S.phaseT > 1.6) setupServe();
  if (S.rival === 1) { S.windT += dt; }
}

function updateShuttle(dt) {
  if (!sh.live) return;
  const px = sh.x;
  stepShuttle(sh, dt, S.wind);
  if (sgn(px) !== sgn(sh.x)) {
    if (sh.y < NET_H && sh.y > 0) { // net
      sh.x = px; sh.vx = -sh.vx * 0.1; sh.vy = Math.min(sh.vy, 0) * 0.3; SFX.net(); S.netHit = true; ev('net', { by: S.lastHit });
    } else S.crossed = true;
  }
  sh.trail.push({ x: sh.x, y: sh.y }); if (sh.trail.length > 14) sh.trail.shift();
  if (sh.y <= 0) {
    sh.y = 0; sh.live = false; SFX.land(); burstParts(sh.x, 0.02, '#d8d2c0', 6);
    S.mark = { x: sh.x, t: 1.4 };
    const side = sgn(sh.x); const hitter = S.lastHit;
    const landedOn = side < 0 ? 0 : 1;
    let why = 'in', w;
    if (S.netHit) { why = 'net'; w = 1 - hitter; }
    else if (Math.abs(sh.x) > HALF) { why = 'out'; w = 1 - hitter; }
    else if (landedOn === hitter) { why = 'net'; w = 1 - hitter; }
    else if (S.serveHit && Math.abs(sh.x) < SHORT) { why = 'short'; w = 1 - hitter; }
    else { w = hitter; }
    S.netHit = false;
    pointTo(w, why);
  }
}

// ---------- match flow ----------
function start(i) {
  audioInit(); ambience(true);
  S.rival = i; S.mode = 'play'; S.score = [0, 0]; S.server = 0; S.t = 0; S.dark = 0; S.darkLeft = 0; S.blackoutDone = false; S.history = [];
  S.wind = 0; S.windT = rand(0, 6); S.paused = false;
  S.stats = { smash: 0, smashW: 0, winners: 0, errors: 0, beaten: 0, longest: 0, shots: 0, top: 0 };
  const R = RIVALS[i]; players[0].ai = null; players[1].ai = Object.assign({}, R.ai); players[1].look = R; players[0].look = ME;
  if (window.__ssBot) botHuman(players[0], 0);
  events.length = 0; ev('start', { rival: i, target: S.target });
  buildBg();
  ['menu', 'how', 'result', 'paused'].forEach(id => $(id).hidden = true);
  $('hud').hidden = false; $('pads').hidden = !(isTouch || window.__ssPads);
  $('opname').textContent = R.name; $('venue').textContent = R.venue; $('target').textContent = `First to ${S.target}`;
  $('wind').hidden = i !== 1;
  resize();
  setupServe();
  banner(R.venue); setTimeout(() => say(i === 0 ? 'You serve. Press J for a high serve or K for a short one.' : i === 1 ? 'Rooftop wind: watch the arrow, it pushes the shuttle.' : 'Shathi Apa is the champion. Mix your drops and clears.', 3.2), 900);
  if (isTouch) setTimeout(() => say(i === 0 ? 'Tap Hit for a high serve or Drop for a short one.' : '', 3), 900);
  setTimeout(SFX.bell, 2200);
}
function endMatch(won) {
  S.mode = 'result'; ambience(false);
  const R = RIVALS[S.rival]; if (won) { save.won[R.id] = 1; persist(); SFX.win(); SFX.cheer(1.6); } else SFX.lose();
  ev('end', { won, score: S.score.slice() });
  $('hud').hidden = true; $('pads').hidden = true; $('result').hidden = false;
  $('rkick').textContent = `${R.venue} · ${R.name}`;
  $('rtitle').textContent = won ? (S.rival === 2 ? 'Para champion!' : 'You win') : `${R.name} wins`;
  $('rscore').textContent = `${S.score[0]} - ${S.score[1]}`;
  const st = S.stats;
  $('rstats').innerHTML = [[st.longest, 'Longest rally'], [st.winners, 'Your winners'], [st.errors, 'Your errors'], [st.smash, 'Smashes'], [st.top ? Math.round(st.top) + ' km/h' : '-', 'Top smash'], [st.beaten, 'Times beaten']]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
  $('rtip').textContent = coachTip(won);
  $('next').hidden = !(won && S.rival < 2);
  renderCards();
}
// Rule-based coach: reads how points were lost this match and suggests one change.
function coachTip(won) {
  const lost = S.history.filter(h => h.w === 1);
  if (!lost.length) return 'Coach: a perfect match. Try a longer one, or the next rival.';
  const c = k => lost.filter(k).length;
  const nets = c(h => h.why === 'net' && h.by === 0), outs = c(h => h.why === 'out' && h.by === 0);
  const smashed = c(h => h.why === 'in' && h.kind === 'smash' && h.by === 1), dropped = c(h => h.why === 'in' && h.kind === 'drop' && h.by === 1);
  const arr = [[nets, `Coach: ${nets} points went into the net. Hit nearer the middle of the racket, or clear high when you are late.`],
    [outs, `Coach: ${outs} shots went out. Hold toward the net for a shorter clear, and let long ones from your rival drop.`],
    [smashed, `Coach: ${RIVALS[S.rival].name} won ${smashed} points with smashes. Clear deeper so the smash comes from further away.`],
    [dropped, `Coach: ${dropped} drop shots beat you. Wait nearer the middle after each shot instead of at the back.`]];
  arr.sort((a, b) => b[0] - a[0]);
  return arr[0][0] ? arr[0][1] : (won ? 'Coach: well played. Smash from a jump to finish rallies faster.' : 'Coach: try jumping smashes when the shuttle is high and short.');
}

function togglePause() {
  S.paused = !S.paused; $('paused').hidden = !S.paused;
}
$('resume').onclick = () => togglePause();
$('quit').onclick = () => { S.paused = false; $('paused').hidden = true; toMenu(); };
$('pause').onclick = () => togglePause();
$('again').onclick = () => start(S.rival);
$('next').onclick = () => start(Math.min(2, S.rival + 1));
$('tomenu').onclick = () => toMenu();
$('howbtn').onclick = () => { $('menu').hidden = true; $('how').hidden = false; };
$('howok').onclick = () => { $('how').hidden = true; $('menu').hidden = false; };
document.querySelectorAll('#len button').forEach(b => b.onclick = () => { document.querySelectorAll('#len button').forEach(x => x.classList.toggle('on', x === b)); S.target = +b.dataset.v; });
function toMenu() { S.mode = 'menu'; ambience(false); ['result', 'how', 'paused'].forEach(id => $(id).hidden = true); $('hud').hidden = true; $('pads').hidden = true; $('menu').hidden = false; S.rival = 0; buildBg(); renderCards(); menuDemo(); }

// ---------- HUD ----------
let sayT = 0, banT = 0;
function say(t, d = 2) { if (!t) return; $('say').textContent = t; $('say').classList.add('on'); sayT = d; }
function banner(t) { $('banner').textContent = t; $('banner').classList.add('on'); banT = 1.3; }
function hud() {
  $('s0').textContent = S.score[0]; $('s1').textContent = S.score[1];
  $('v0').classList.toggle('on', S.server === 0); $('v1').classList.toggle('on', S.server === 1);
  if (S.rival === 1) { const w = S.wind; $('windv').textContent = (Math.abs(w) < 0.3 ? 'calm' : (w < 0 ? '\u2190 ' : '') + Math.abs(w).toFixed(1) + (w > 0 ? ' \u2192' : '')); }
}

// ---------- scene ----------
let bg = null; // pre-rendered static layer
const VENUE = {
  lane: { sky: ['#07102a', '#1b2550'], fog: 'rgba(170,180,215,', ground: '#2a2b33', bulbs: 1 },
  roof: { sky: ['#050b24', '#24305e'], fog: 'rgba(150,165,210,', ground: '#4a4440', bulbs: 0 },
  old: { sky: ['#0b0a1e', '#2a1f3c'], fog: 'rgba(200,180,200,', ground: '#2f2a2a', bulbs: 2 },
};
function resize() {
  DPR = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR; cx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const portrait = H > W;
  OX = W / 2; OY = portrait ? H * 0.62 : H - (isTouch || window.__ssPads ? Math.max(100, H * 0.24) : Math.max(70, H * 0.15));
  SC = Math.max(18, Math.min(W / 16.2, (OY - 50) / 6.4));
  $('rotate').hidden = !(portrait && S.mode === 'play' && W < 600);
  buildBg();
}
const X = x => OX + x * SC, Y = y => OY - y * SC;

function buildBg() {
  if (!W) return;
  const R = RIVALS[S.rival], V = VENUE[R.vkey]; const rnd = seeded(77 + S.rival * 13); setKids();
  bg = document.createElement('canvas'); bg.width = W * DPR; bg.height = H * DPR; const g = bg.getContext('2d'); g.setTransform(DPR, 0, 0, DPR, 0, 0);
  const gr = g.createLinearGradient(0, 0, 0, OY); gr.addColorStop(0, V.sky[0]); gr.addColorStop(1, V.sky[1]); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // stars and moon
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * 0.5 + 0.1})`; g.fillRect(rnd() * W, rnd() * OY * 0.55, 1.2, 1.2); }
  g.fillStyle = '#f4efe2'; g.globalAlpha = 0.9; g.beginPath(); g.arc(W * (R.vkey === 'roof' ? 0.78 : 0.86), OY * 0.16, Math.max(14, SC * 0.55), 0, 7); g.fill();
  g.globalAlpha = 1; g.fillStyle = V.sky[0]; g.beginPath(); g.arc(W * (R.vkey === 'roof' ? 0.78 : 0.86) + SC * 0.22, OY * 0.16 - SC * 0.12, Math.max(13, SC * 0.5), 0, 7); g.fill();
  const winC = () => rnd() < 0.55 ? `rgba(255,${190 + rnd() * 40 | 0},${110 + rnd() * 50 | 0},${0.55 + rnd() * 0.4})` : rnd() < 0.5 ? 'rgba(170,210,255,.55)' : 'rgba(10,14,30,.9)';
  if (R.vkey === 'roof') {
    // far skyline
    for (let x = -20; x < W + 40;) { const bw = 30 + rnd() * 70, bh = OY * (0.18 + rnd() * 0.32); g.fillStyle = `rgb(${16 + rnd() * 10 | 0},${22 + rnd() * 10 | 0},${48 + rnd() * 14 | 0})`; g.fillRect(x, OY - bh - SC * 1.1, bw, bh + SC);
      for (let wy = OY - bh - SC * 1.1 + 8; wy < OY - SC * 1.2; wy += 10) for (let wx = x + 5; wx < x + bw - 6; wx += 9) if (rnd() < 0.4) { g.fillStyle = winC(); g.fillRect(wx, wy, 4, 5); }
      x += bw + 4; }
    // parapet wall
    g.fillStyle = '#5c544c'; g.fillRect(0, OY - SC * 1.1, W, SC * 1.1); g.fillStyle = '#6b625a'; g.fillRect(0, OY - SC * 1.1, W, SC * 0.12);
    for (let x = 0; x < W; x += SC * 0.9) { g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x, OY - SC * 0.98, 1, SC * 0.98); }
    // water tank
    const tx = X(-7.6); g.fillStyle = '#1e2a3a'; g.fillRect(tx - SC * 0.8, Y(4.2), SC * 1.6, SC * 1.6); g.fillStyle = '#2b3a50'; g.fillRect(tx - SC * 0.8, Y(4.2), SC * 1.6, SC * 0.15);
    g.strokeStyle = '#1e2a3a'; g.lineWidth = 3; g.beginPath(); g.moveTo(tx - SC * 0.6, Y(2.6)); g.lineTo(tx - SC * 0.6, Y(0)); g.moveTo(tx + SC * 0.6, Y(2.6)); g.lineTo(tx + SC * 0.6, Y(0)); g.stroke();
  } else {
    // lane buildings, close and tall
    const old = R.vkey === 'old';
    for (let x = -10; x < W + 40;) { const bw = (old ? 70 : 60) + rnd() * 80, bh = OY * (0.55 + rnd() * 0.4);
      g.fillStyle = old ? `rgb(${42 + rnd() * 20 | 0},${30 + rnd() * 12 | 0},${40 + rnd() * 14 | 0})` : `rgb(${28 + rnd() * 14 | 0},${32 + rnd() * 12 | 0},${56 + rnd() * 16 | 0})`;
      g.fillRect(x, OY - bh, bw, bh);
      const rows = Math.floor((bh - 20) / 34);
      for (let r = 0; r < rows; r++) { const wy = OY - bh + 14 + r * 34; if (wy > OY - SC * 2.4) break;
        for (let wx = x + 8; wx < x + bw - 18; wx += 26) { if (rnd() < 0.18) continue; g.fillStyle = winC();
          if (old) { g.beginPath(); g.moveTo(wx, wy + 18); g.lineTo(wx, wy + 6); g.arc(wx + 7, wy + 6, 7, Math.PI, 0); g.lineTo(wx + 14, wy + 18); g.fill(); }
          else g.fillRect(wx, wy, 14, 16);
          g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1; for (let k = 3; k < 14; k += 4) { g.beginPath(); g.moveTo(wx + k, wy + (old ? 2 : 0)); g.lineTo(wx + k, wy + 17); g.stroke(); } }
        if (old && rnd() < 0.5) { g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 4, wy + 19, bw - 8, 4); }
      }
      x += bw + (rnd() < 0.3 ? 8 : 0); }
    if (old) { // mosque dome
      const mx = W * 0.2; g.fillStyle = '#211a2c'; g.beginPath(); g.arc(mx, OY * 0.36, SC * 1.1, Math.PI, 0); g.fill(); g.fillRect(mx - SC * 1.1, OY * 0.36, SC * 2.2, SC * 0.6);
      g.fillRect(mx - SC * 1.6, OY * 0.2, SC * 0.22, SC * 1.6); g.fillRect(mx + SC * 1.4, OY * 0.2, SC * 0.22, SC * 1.6); }
    // tangled electric wires
    g.strokeStyle = 'rgba(5,6,12,.8)'; g.lineWidth = 1.2;
    for (let i = 0; i < 9; i++) { const y0 = OY * (0.25 + rnd() * 0.3); g.beginPath(); g.moveTo(-10, y0); g.quadraticCurveTo(W * rnd(), y0 + 30 + rnd() * 50, W + 10, y0 + rnd() * 40 - 20); g.stroke(); }
  }
  // fog
  const fg = g.createLinearGradient(0, OY - SC * 3.5, 0, OY); fg.addColorStop(0, V.fog + '0)'); fg.addColorStop(1, V.fog + '0.16)'); g.fillStyle = fg; g.fillRect(0, OY - SC * 3.5, W, SC * 3.5);
  // ground with perspective court
  g.fillStyle = V.ground; g.fillRect(0, OY - SC * 0.25, W, H);
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * 0.05})`; g.fillRect(rnd() * W, OY - SC * 0.25 + rnd() * (H - OY), 2, 1); }
  const far = OY - SC * 0.2, near = OY + SC * 0.62, sk = SC * 0.5;
  const P = (x, yy, t) => [X(x) + (t - 0.5) * sk * (x / HALF), yy];
  g.strokeStyle = 'rgba(244,239,226,.75)'; g.lineWidth = Math.max(1.5, SC * 0.05);
  const line = (a, b) => { g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
  line(P(-HALF, far, 0), P(HALF, far, 0)); line(P(-HALF, near, 1), P(HALF, near, 1));
  for (const x of [-HALF, -SHORT, SHORT, HALF]) line(P(x, far, 0), P(x, near, 1));
  line(P(-HALF, (far + near) / 2, 0.5), P(-SHORT, (far + near) / 2, 0.5)); line(P(SHORT, (far + near) / 2, 0.5), P(HALF, (far + near) / 2, 0.5));
  // props
  const edge = W / 2 / SC;
  if (R.vkey === 'lane') { teaStall(g, X(-Math.min(edge - 1.0, 9)), OY - SC * 0.25); rickshaw(g, X(Math.min(edge - 0.9, 9)), OY + SC * 0.1); }
  if (R.vkey === 'old') { rickshaw(g, X(-Math.min(edge - 0.9, 9)), OY + SC * 0.15); teaStall(g, X(Math.min(edge - 1.0, 9)), OY - SC * 0.25, 1); }
  // bamboo net poles (far pole only here; near pole is drawn over the players)
  bamboo(g, X(0) + SC * 0.32, far, 1.7);
  S.geo = { far, near };
}
function bamboo(g, x, base, h) {
  g.fillStyle = '#b99654'; g.fillRect(x - SC * 0.06, base - h * SC, SC * 0.12, h * SC);
  g.fillStyle = '#8a6d36'; for (let y = 0.3; y < h; y += 0.45) g.fillRect(x - SC * 0.07, base - y * SC, SC * 0.14, 2);
}
function teaStall(g, x, base, flip) {
  const s = SC * 0.8; g.save(); g.translate(x, base); if (flip) g.scale(-1, 1);
  g.fillStyle = '#3a2a1c'; g.fillRect(-s * 1.2, -s * 1.1, s * 2.4, s * 1.1); g.fillStyle = '#4c3622'; g.fillRect(-s * 1.3, -s * 1.15, s * 2.6, s * 0.12);
  g.fillStyle = '#7a1f2b'; g.beginPath(); g.moveTo(-s * 1.5, -s * 2.3); g.lineTo(s * 1.5, -s * 2.3); g.lineTo(s * 1.3, -s * 2.0); g.lineTo(-s * 1.3, -s * 2.0); g.fill();
  g.fillStyle = '#5b4630'; g.fillRect(-s * 1.25, -s * 2.0, s * 0.08, s * 0.9); g.fillRect(s * 1.17, -s * 2.0, s * 0.08, s * 0.9);
  g.fillStyle = '#9aa0a8'; g.beginPath(); g.ellipse(-s * 0.5, -s * 1.3, s * 0.28, s * 0.2, 0, 0, 7); g.fill(); g.fillRect(-s * 0.22, -s * 1.4, s * 0.22, s * 0.05);
  g.fillStyle = 'rgba(255,240,210,.9)'; for (let i = 0; i < 5; i++) g.fillRect(s * (0.1 + i * 0.18), -s * 1.28, s * 0.1, s * 0.13);
  g.fillStyle = '#ffd27a'; g.font = `700 ${Math.max(9, s * 0.32)}px 'Hind Siliguri',sans-serif`; g.textAlign = 'center';
  if (flip) { g.scale(-1, 1); g.fillText('Cha 10 tk', 0, -s * 2.07); } else g.fillText('Cha 10 tk', 0, -s * 2.07);
  g.restore();
}
function rickshaw(g, x, base) {
  const s = SC * 0.8; g.save(); g.translate(x, base);
  g.strokeStyle = '#111'; g.lineWidth = Math.max(2, s * 0.07);
  for (const wx of [-0.9, 0.8]) { g.beginPath(); g.arc(wx * s, -s * 0.45, s * 0.45, 0, 7); g.stroke(); g.lineWidth = 1; for (let a = 0; a < 6; a++) { g.beginPath(); g.moveTo(wx * s, -s * 0.45); g.lineTo(wx * s + Math.cos(a) * s * 0.45, -s * 0.45 + Math.sin(a) * s * 0.45); g.stroke(); } g.lineWidth = Math.max(2, s * 0.07); }
  g.fillStyle = '#c2185b'; g.beginPath(); g.moveTo(-1.6 * s, -1.0 * s); g.quadraticCurveTo(-1.6 * s, -2.3 * s, -0.2 * s, -2.2 * s); g.lineTo(0, -1.0 * s); g.fill();
  g.fillStyle = '#1f9a63'; g.fillRect(-1.5 * s, -1.05 * s, 1.5 * s, 0.3 * s);
  g.fillStyle = '#ffc25a'; for (let i = 0; i < 4; i++) g.fillRect((-1.4 + i * 0.35) * s, -1.0 * s, 0.18 * s, 0.18 * s);
  g.strokeStyle = '#ccc'; g.beginPath(); g.moveTo(0, -0.9 * s); g.lineTo(0.8 * s, -0.45 * s); g.moveTo(0.4 * s, -0.7 * s); g.lineTo(0.5 * s, -1.4 * s); g.stroke();
  g.restore();
}

// dynamic scenery: string lights, bulbs, kids, wind cloth
const kids = [];
function setKids() { kids.length = 0; const r = seeded(9 + S.rival); for (let i = 0; i < 5; i++) kids.push({ x: (r() < 0.5 ? -1 : 1) * (7.3 + r() * 1.3), h: 1.0 + r() * 0.35, c: pick(['#e0485a', '#ffc25a', '#5aa7ff', '#9c6ade', '#f4efe2']), ph: r() * 6 }); }
function drawLights(t) {
  const R = RIVALS[S.rival], V = VENUE[R.vkey]; const lit = 1 - S.dark;
  if (V.bulbs) { // string of fairy lights across the lane
    const y0 = Y(5.6); const cols = ['#ff5a6e', '#ffc25a', '#5affb0', '#5aa7ff', '#ff9a3c'];
    cx.strokeStyle = 'rgba(0,0,0,.6)'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(-10, y0 - 20); cx.quadraticCurveTo(W / 2, y0 + SC * 1.0, W + 10, y0 - 20); cx.stroke();
    for (let i = 0; i <= 40; i++) { const u = i / 40; const x = lerp(-10, W + 10, u); const y = (1 - u) * (1 - u) * (y0 - 20) + 2 * u * (1 - u) * (y0 + SC * 1.0) + u * u * (y0 - 20);
      const on = lit && (Math.sin(t * 3 + i * 1.7) > -0.6);
      cx.fillStyle = on ? cols[i % 5] : 'rgba(60,60,70,.8)'; cx.beginPath(); cx.arc(x, y + 3, 2.6, 0, 7); cx.fill();
      if (on) { cx.fillStyle = cols[i % 5] + '33'; cx.beginPath(); cx.arc(x, y + 3, 7, 0, 7); cx.fill(); } }
  }
  // the court bulb on a bamboo pole
  const bx = X(0), by = Y(4.6);
  cx.strokeStyle = 'rgba(10,10,15,.8)'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(bx, 0); cx.lineTo(bx, by); cx.stroke();
  cx.fillStyle = '#333'; cx.fillRect(bx - 3, by - 4, 6, 5);
  if (lit) { const gl = cx.createRadialGradient(bx, by, 2, bx, by, SC * 7); gl.addColorStop(0, 'rgba(255,214,140,.32)'); gl.addColorStop(1, 'rgba(255,214,140,0)'); cx.fillStyle = gl; cx.fillRect(bx - SC * 7, by - SC * 7, SC * 14, SC * 14);
    cx.fillStyle = '#fff3c4'; } else cx.fillStyle = '#555';
  cx.beginPath(); cx.arc(bx, by + 4, 5, 0, 7); cx.fill();
  // wind cloth on the rooftop clothesline
  if (R.vkey === 'roof') { const lx = X(-7.4), rx2 = X(-5.4), ly = Y(4.1); cx.strokeStyle = '#ddd'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(lx, ly); cx.lineTo(rx2, ly); cx.stroke();
    cx.fillStyle = '#c2185b'; const w = S.wind; for (let k = 0; k < 2; k++) { const x0 = lerp(lx, rx2, 0.3 + k * 0.4); cx.beginPath(); cx.moveTo(x0, ly); cx.lineTo(x0 + SC * 0.6, ly);
      cx.lineTo(x0 + SC * 0.6 + w * SC * 0.22 + Math.sin(t * 6 + k) * 2, ly + SC * 0.9 - Math.abs(w) * SC * 0.12); cx.lineTo(x0 + w * SC * 0.22 + Math.sin(t * 6 + k + 1) * 2, ly + SC * 0.9 - Math.abs(w) * SC * 0.12); cx.fill(); cx.fillStyle = '#ffc25a'; } }
  // kids watching
  for (const k of kids) { const x = X(k.x), yb = OY - SC * 0.1, hh = k.h * SC; const bob = Math.sin(t * 2 + k.ph) * 1.5 + (S.cheerT > 0 ? Math.abs(Math.sin(t * 14 + k.ph)) * 6 : 0);
    cx.fillStyle = k.c; cx.fillRect(x - hh * 0.14, yb - hh * 0.78 - bob, hh * 0.28, hh * 0.42); cx.fillStyle = '#7a5134'; cx.beginPath(); cx.arc(x, yb - hh * 0.88 - bob, hh * 0.11, 0, 7); cx.fill();
    cx.fillStyle = '#20253a'; cx.fillRect(x - hh * 0.12, yb - hh * 0.36 - bob * 0.5, hh * 0.1, hh * 0.36); cx.fillRect(x + hh * 0.02, yb - hh * 0.36 - bob * 0.5, hh * 0.1, hh * 0.36);
    if (S.dark && S.mode === 'play') { cx.fillStyle = 'rgba(255,255,240,.95)'; cx.fillRect(x - 2, yb - hh * 1.0 - bob, 4, 6); } }
}

// The net runs across the court, away from the camera. It is drawn with a small oblique offset so it reads as a net.
function netPts() { const { far, near } = S.geo; const o = SC * 0.32; return { fx: X(0) + o, fy: far - OY, nx: X(0) - o, ny: near - OY }; }
function drawNet() {
  const n = netPts(); const top = NET_H * SC, depth = 0.76 * SC;
  const A = [n.fx, OY + n.fy - top], B = [n.nx, OY + n.ny - top], C = [n.nx, OY + n.ny - top + depth], D = [n.fx, OY + n.fy - top + depth];
  cx.fillStyle = 'rgba(20,22,30,.35)'; cx.beginPath(); cx.moveTo(...A); cx.lineTo(...B); cx.lineTo(...C); cx.lineTo(...D); cx.fill();
  cx.strokeStyle = 'rgba(235,235,235,.32)'; cx.lineWidth = 1;
  for (let k = 0; k <= 14; k++) { const u = k / 14; cx.beginPath(); cx.moveTo(lerp(A[0], B[0], u), lerp(A[1], B[1], u)); cx.lineTo(lerp(D[0], C[0], u), lerp(D[1], C[1], u)); cx.stroke(); }
  for (let k = 1; k <= 6; k++) { const u = k / 7; cx.beginPath(); cx.moveTo(lerp(A[0], D[0], u), lerp(A[1], D[1], u)); cx.lineTo(lerp(B[0], C[0], u), lerp(B[1], C[1], u)); cx.stroke(); }
  cx.strokeStyle = '#f4efe2'; cx.lineWidth = Math.max(2, SC * 0.06); cx.beginPath(); cx.moveTo(...A); cx.lineTo(...B); cx.stroke();
}

function drawPlayer(p, t) {
  const L = p.look || ME; const s = SC; const x = X(p.x), base = OY - p.y * s, f = p.f;
  cx.save(); cx.translate(x, base);
  // shadow
  cx.fillStyle = 'rgba(0,0,0,.35)'; cx.beginPath(); cx.ellipse(0, p.y * s + 3, s * 0.42 * (1 - p.y * 0.25), s * 0.09, 0, 0, 7); cx.fill();
  const run = Math.sin(p.run * 3.2) * Math.min(1, Math.abs(p.vx) / 3);
  const air = p.y > 0.02;
  // legs
  cx.strokeStyle = L.skin; cx.lineCap = 'round'; cx.lineWidth = s * 0.13;
  const hip = -s * 0.9;
  const leg = (ph) => { const st = ph * s * 0.13; const a = air ? 0.4 * ph : run * 0.6 * ph; const kx = st * 1.3 + Math.sin(a) * s * 0.42, ky = hip + s * 0.44 - Math.abs(Math.sin(a)) * s * 0.04; const fx = st * 2 + Math.sin(a) * s * 0.5, fy = air ? -s * 0.12 : 0;
    cx.beginPath(); cx.moveTo(st * 0.6, hip); cx.lineTo(kx, ky); cx.lineTo(fx, fy); cx.stroke(); cx.fillStyle = '#eee'; cx.fillRect(fx - s * 0.08 + f * s * 0.02, fy - s * 0.06, s * 0.2, s * 0.08); };
  leg(1); leg(-1);
  // shorts and shirt
  cx.fillStyle = L.shorts; cx.fillRect(-s * 0.2, hip - s * 0.08, s * 0.4, s * 0.3);
  cx.fillStyle = L.shirt; const bw = L.belly ? 0.5 : 0.4; roundRect(-s * bw / 2, hip - s * 0.62, s * bw, s * 0.66, s * 0.1); cx.fill();
  if (L.band) { cx.fillStyle = L.band; cx.fillRect(-s * bw / 2, hip - s * 0.42, s * bw, s * 0.07); }
  // head
  const hy = hip - s * 0.8; cx.fillStyle = L.skin; cx.beginPath(); cx.arc(f * s * 0.02, hy, s * 0.14, 0, 7); cx.fill();
  cx.fillStyle = L.hair; cx.beginPath(); cx.arc(f * s * 0.0, hy - s * 0.04, s * 0.145, Math.PI * 1.0, Math.PI * 2.05); cx.fill();
  if (L.long) { cx.fillRect(-f * s * 0.16, hy - s * 0.05, s * 0.1, s * 0.3); }
  if (L.band) { cx.fillStyle = L.band; cx.fillRect(-s * 0.15, hy - s * 0.09, s * 0.3, s * 0.05); }
  cx.fillStyle = '#111'; cx.fillRect(f * s * 0.08, hy - s * 0.02, s * 0.03, s * 0.03);
  // racket arm: idle up and back, swings over the top and forward
  const sw = p.swing > 0 ? 1 - p.swing / 0.3 : -1;
  let ang; // angle of the arm from straight up, positive = toward the net
  if (sw < 0) ang = -0.5 + Math.sin(t * 2 + p.i) * 0.05;
  else if (p.swingKind === 'serve' || (sh.y < 1.0 && sw >= 0 && p.swingKind !== 'smash' && p.swingKind !== 'clear')) ang = lerp(2.6, 1.2, sw); // underarm
  else ang = sw < 0.35 ? lerp(-0.5, -1.6, sw / 0.35) : lerp(-1.6, 2.2, (sw - 0.35) / 0.65);
  const sx = f * s * 0.12, sy = hip - s * 0.56; const al = s * 0.55;
  const ex = sx + Math.sin(ang) * f * al, ey = sy - Math.cos(ang) * al;
  cx.strokeStyle = L.skin; cx.lineWidth = s * 0.11; cx.beginPath(); cx.moveTo(sx, sy); cx.lineTo(ex, ey); cx.stroke();
  // other arm
  cx.beginPath(); cx.moveTo(-f * s * 0.12, sy); cx.lineTo(-f * s * 0.3, sy + s * 0.3 - (sw > 0 ? s * 0.25 : 0)); cx.stroke();
  // racket
  const rx = ex + Math.sin(ang) * f * s * 0.42, ry = ey - Math.cos(ang) * s * 0.42;
  cx.strokeStyle = '#2b2b2b'; cx.lineWidth = Math.max(1.5, s * 0.04); cx.beginPath(); cx.moveTo(ex, ey); cx.lineTo(rx, ry); cx.stroke();
  cx.save(); cx.translate(ex + Math.sin(ang) * f * s * 0.62, ey - Math.cos(ang) * s * 0.62); cx.rotate(ang * f);
  cx.strokeStyle = p.i === 0 ? '#ffc25a' : '#ff8a96'; cx.lineWidth = Math.max(1.5, s * 0.045); cx.beginPath(); cx.ellipse(0, 0, s * 0.13, s * 0.2, 0, 0, 7); cx.stroke();
  cx.strokeStyle = 'rgba(255,255,255,.35)'; cx.lineWidth = 0.7; for (let k = -2; k <= 2; k++) { cx.beginPath(); cx.moveTo(k * s * 0.045, -s * 0.18); cx.lineTo(k * s * 0.045, s * 0.18); cx.stroke(); cx.beginPath(); cx.moveTo(-s * 0.12, k * s * 0.07); cx.lineTo(s * 0.12, k * s * 0.07); cx.stroke(); }
  cx.restore();
  // swing arc
  if (p.swing > 0.05 && sw > 0.3) { cx.strokeStyle = `rgba(255,255,255,${0.25 * (1 - sw)})`; cx.lineWidth = s * 0.1; cx.beginPath(); cx.arc(sx, sy, s * 1.0, -Math.PI / 2 - 1.2 * f, -Math.PI / 2 + 1.6 * f, f < 0); cx.stroke(); }
  cx.restore();
}
function roundRect(x, y, w, h, r) { cx.beginPath(); cx.moveTo(x + r, y); cx.arcTo(x + w, y, x + w, y + h, r); cx.arcTo(x + w, y + h, x, y + h, r); cx.arcTo(x, y + h, x, y, r); cx.arcTo(x, y, x + w, y, r); cx.closePath(); }

function drawShuttle() {
  const x = X(sh.x), y = Y(sh.y);
  if (y < 4) { const h = (sh.y).toFixed(1); cx.fillStyle = 'rgba(255,194,90,.9)'; cx.beginPath(); cx.moveTo(x, 6); cx.lineTo(x - 9, 20); cx.lineTo(x + 9, 20); cx.fill();
    cx.font = "700 12px 'Hind Siliguri',sans-serif"; cx.textAlign = 'center'; cx.fillText(h + ' m', x, 34); }
  // ground shadow
  if (sh.y > 0.02) { cx.fillStyle = `rgba(0,0,0,${0.35 - Math.min(0.25, sh.y * 0.04)})`; cx.beginPath(); cx.ellipse(x, OY + 2, SC * 0.12, SC * 0.04, 0, 0, 7); cx.fill(); }
  // trail
  if (sh.trail.length > 1) { cx.lineCap = 'round';
    for (let i = 1; i < sh.trail.length; i++) { const a = i / sh.trail.length; cx.strokeStyle = sh.kind === 'smash' ? `rgba(255,120,90,${a * 0.6})` : `rgba(255,255,255,${a * 0.28})`; cx.lineWidth = SC * 0.08 * a;
      cx.beginPath(); cx.moveTo(X(sh.trail[i - 1].x), Y(sh.trail[i - 1].y)); cx.lineTo(X(sh.trail[i].x), Y(sh.trail[i].y)); cx.stroke(); } }
  let ang = Math.atan2(-sh.vy, sh.vx); if (!sh.live && !sh.held) ang = sh.x < 0 ? 0.3 : Math.PI - 0.3; if (sh.held) ang = Math.PI / 2;
  cx.save(); cx.translate(x, y); cx.rotate(ang);
  const s = Math.max(SC, 26);
  if (S.dark) { const gl = cx.createRadialGradient(0, 0, 1, 0, 0, s * 0.6); gl.addColorStop(0, 'rgba(255,255,230,.5)'); gl.addColorStop(1, 'rgba(255,255,230,0)'); cx.fillStyle = gl; cx.fillRect(-s * 0.6, -s * 0.6, s * 1.2, s * 1.2); }
  cx.fillStyle = 'rgba(250,250,245,.95)'; cx.beginPath(); cx.moveTo(-s * 0.04, -s * 0.05); cx.lineTo(-s * 0.3, -s * 0.13); cx.lineTo(-s * 0.3, s * 0.13); cx.lineTo(-s * 0.04, s * 0.05); cx.fill();
  cx.strokeStyle = 'rgba(160,160,160,.8)'; cx.lineWidth = 0.8; cx.beginPath(); cx.moveTo(-s * 0.18, -s * 0.09); cx.lineTo(-s * 0.18, s * 0.09); cx.stroke();
  cx.fillStyle = '#e8d6b0'; cx.beginPath(); cx.arc(0, 0, s * 0.055, 0, 7); cx.fill();
  cx.restore();
}

function drawDark() {
  if (!S.dark) return;
  const g = cx; g.save(); g.fillStyle = 'rgba(2,3,10,.8)'; g.fillRect(0, 0, W, H);
  // phone torches from the kids, and a pale glow around players and shuttle
  g.globalCompositeOperation = 'lighter';
  const glow = (x, y, r, a) => { const gr = g.createRadialGradient(x, y, 1, x, y, r); gr.addColorStop(0, `rgba(200,210,255,${a})`); gr.addColorStop(1, 'rgba(200,210,255,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
  for (const p of players) glow(X(p.x), Y(1.1 + p.y), SC * 1.6, 0.12);
  glow(X(sh.x), Y(sh.y), SC * 0.9, 0.22);
  for (const k of kids) glow(X(k.x), OY - SC * 1.1, SC * 1.4, 0.08);
  g.restore();
}

function drawParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) { const q = parts[i]; q.life -= dt; if (q.life <= 0) { parts.splice(i, 1); continue; }
    q.x += q.vx * dt; q.y += q.vy * dt; if (q.col !== 'breath') q.vy -= 9 * dt;
    const a = q.life / q.max;
    if (q.col === 'breath') { cx.fillStyle = `rgba(230,235,255,${0.22 * a})`; cx.beginPath(); cx.arc(X(q.x), Y(q.y), SC * (0.06 + (1 - a) * 0.14), 0, 7); cx.fill(); }
    else { cx.fillStyle = q.col; cx.globalAlpha = a; cx.fillRect(X(q.x), Y(q.y), SC * q.r * 2, SC * q.r * 2); cx.globalAlpha = 1; } }
}

function drawMark(dt) {
  if (!S.mark || S.mark.t <= 0) return; S.mark.t -= dt;
  const out = Math.abs(S.mark.x) > HALF; const a = Math.min(1, S.mark.t);
  cx.strokeStyle = out ? `rgba(255,90,110,${a})` : `rgba(90,255,170,${a})`; cx.lineWidth = 2;
  cx.beginPath(); cx.ellipse(X(S.mark.x), OY + SC * 0.2, SC * 0.3, SC * 0.1, 0, 0, 7); cx.stroke();
  cx.fillStyle = cx.strokeStyle; cx.font = `700 ${Math.max(12, SC * 0.34)}px 'Hind Siliguri',sans-serif`; cx.textAlign = 'center';
  cx.fillText(out ? 'OUT' : 'IN', X(S.mark.x), OY + SC * 0.62);
}

// ---------- menu cards ----------
function renderCards() {
  const box = $('cards'); box.innerHTML = '';
  RIVALS.forEach((R, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'card'; b.setAttribute('aria-label', `Play ${R.name} at ${R.venue}`);
    const c = document.createElement('canvas'); c.width = 280; c.height = 184; drawPortrait(c, R, i);
    b.appendChild(c);
    const tx = document.createElement('div'); tx.className = 'tx';
    tx.innerHTML = `<span class="vn">${i + 1}. ${R.venue}</span><br><span class="on">${R.name}</span><p class="ds">${R.desc}</p><div class="lv">${[1, 2, 3].map(k => `<i class="${k <= R.lvl ? 'f' : ''}"></i>`).join('')}</div>`;
    b.appendChild(tx);
    if (save.won[R.id]) { const w = document.createElement('span'); w.className = 'won'; w.textContent = 'Beaten'; b.appendChild(w); }
    b.onclick = () => start(i);
    box.appendChild(b);
  });
}
function drawPortrait(c, R, i) {
  const g = c.getContext('2d'); const V = VENUE[R.vkey];
  const gr = g.createLinearGradient(0, 0, 0, c.height); gr.addColorStop(0, V.sky[0]); gr.addColorStop(1, V.sky[1]); g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
  const r = seeded(5 + i); for (let k = 0; k < 9; k++) { g.fillStyle = `rgba(255,${200 + r() * 40 | 0},120,${0.3 + r() * 0.4})`; g.fillRect(r() * c.width, r() * c.height * 0.6, 10, 12); }
  if (V.bulbs) for (let k = 0; k < 14; k++) { g.fillStyle = ['#ff5a6e', '#ffc25a', '#5affb0', '#5aa7ff'][k % 4]; g.beginPath(); g.arc(k * 22, 18 + Math.sin(k / 13 * Math.PI) * 14, 3, 0, 7); g.fill(); }
  g.fillStyle = V.ground; g.fillRect(0, c.height - 30, c.width, 30);
  const s = 52, x = c.width / 2, base = c.height - 22;
  g.save(); g.translate(x, base);
  g.fillStyle = R.shorts; g.fillRect(-s * 0.2, -s * 0.98, s * 0.4, s * 0.3);
  g.strokeStyle = R.skin; g.lineWidth = s * 0.13; g.lineCap = 'round'; g.beginPath(); g.moveTo(-s * 0.1, -s * 0.8); g.lineTo(-s * 0.2, 0); g.moveTo(s * 0.1, -s * 0.8); g.lineTo(s * 0.22, 0); g.stroke();
  const bw = R.belly ? 0.52 : 0.42; g.fillStyle = R.shirt; g.fillRect(-s * bw / 2, -s * 1.55, s * bw, s * 0.66);
  g.fillStyle = R.skin; g.beginPath(); g.arc(0, -s * 1.72, s * 0.15, 0, 7); g.fill(); g.fillStyle = R.hair; g.beginPath(); g.arc(0, -s * 1.76, s * 0.155, Math.PI, Math.PI * 2.02); g.fill();
  if (R.long) g.fillRect(-s * 0.16, -s * 1.78, s * 0.08, s * 0.32);
  g.strokeStyle = R.skin; g.lineWidth = s * 0.11; g.beginPath(); g.moveTo(s * 0.15, -s * 1.45); g.lineTo(s * 0.45, -s * 1.85); g.stroke();
  g.strokeStyle = '#ff8a96'; g.lineWidth = 2.5; g.beginPath(); g.ellipse(s * 0.62, -s * 2.12, s * 0.13, s * 0.2, 0.5, 0, 7); g.stroke();
  g.restore();
}

// ---------- menu background demo ----------
function menuDemo() { // AI vs AI rally behind the menu
  players[0].ai = Object.assign({}, RIVALS[1].ai, { mistake: 0.03, leaveOut: 0.9 }); players[1].ai = Object.assign({}, RIVALS[0].ai, { mistake: 0.03, leaveOut: 0.9 });
  players[0].look = ME; players[1].look = RIVALS[0]; S.score = [0, 0]; S.stats = { smash: 0, smashW: 0, winners: 0, errors: 0, beaten: 0, longest: 0, shots: 0, top: 0 }; S.server = 1; S.dark = 0; setupServe();
}

// ---------- loop ----------
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (S.paused) dt = 0;
  S.t += dt;
  if (sayT > 0) { sayT -= dt; if (sayT <= 0) $('say').classList.remove('on'); }
  if (banT > 0) { banT -= dt; if (banT <= 0) $('banner').classList.remove('on'); }
  for (const k in press) if (press[k] > 0) press[k] -= dt;
  if (S.cheerT > 0) S.cheerT -= dt;
  acc += dt;
  const playing = S.mode === 'play' || S.mode === 'menu';
  while (acc >= DT) { acc -= DT;
    if (!playing) continue;
    for (const p of players) {
      if (S.mode === 'menu' || p.i === 1) updateAI(p, DT);
      else if (window.__ssBot) botHuman(p, DT);
      else updateHuman(p, DT);
      movePlayer(p, DT);
    }
    updateShuttle(DT);
    if (S.mode === 'play' || S.mode === 'menu') updateRules(DT);
  }
  if (S.mode === 'play' && S.phase === 'point' && S.phaseT < 0.05) S.cheerT = 1.2;
  if (S.rival === 1 && S.mode === 'play') hud();
  draw(dt);
}
function draw(dt) {
  cx.save();
  if (S.shake > 0) { S.shake -= dt; cx.translate(rand(-3, 3) * S.shake * 8, rand(-3, 3) * S.shake * 8); }
  if (bg) cx.drawImage(bg, 0, 0, W, H);
  drawLights(S.t);
  drawMark(dt);
  drawPlayer(players[0], S.t); drawPlayer(players[1], S.t);
  drawNet();
  bamboo(cx, X(0) - SC * 0.32, S.geo.near, 1.7);
  drawShuttle();
  drawParts(dt);
  drawDark();
  if (S.flash > 0) { S.flash -= dt; cx.fillStyle = `rgba(255,240,200,${S.flash})`; cx.fillRect(0, 0, W, H); }
  cx.restore();
}

addEventListener('resize', resize);
resize(); setKids(); renderCards(); menuDemo();
requestAnimationFrame(frame);

// test hooks (used by the Playwright bots that tuned the difficulty)
window.__ss = { S, players, sh, start, simulate, solveShot, RIVALS, toMenu };
})();
