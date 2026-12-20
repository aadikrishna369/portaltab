'use strict';
(() => {
  const ID = crypto.randomUUID();
  const channel = new BroadcastChannel('portaltab-sync');
  const cv = document.getElementById('c'), ctx = cv.getContext('2d');
  const $ = id => document.getElementById(id);

  const R = 22, REST = 0.92, DRAG = 0.12, MAX_V = 3500;
  const PORTAL_TOL = 60;     // px gap tolerated between side-by-side windows
  const HEARTBEAT = 400, PEER_TTL = 1500; // peer considered gone after 1.5s (< 2s)

  const peers = new Map();   // id -> {b, seen, hasBall}
  const seen = new Set();    // handoff ids already processed (anti-duplicate)
  let W = 0, H = 0, dpr = 1;
  let ball = null, ghost = null, trail = [], lockUntil = 0;
  let drag = null, portals = { L: null, R: null }, last = performance.now(), closed = false;

  /* ---------- geometry ---------- */
  function getWindowBounds() {
    const chromeOffsetY = window.outerHeight - window.innerHeight;
    return { id: ID, x: window.screenX, y: window.screenY + chromeOffsetY,
             width: window.innerWidth, height: window.innerHeight, timestamp: Date.now() };
  }
  function resize() {
    dpr = window.devicePixelRatio || 1; W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    announce();
  }

  /* ---------- messaging ---------- */
  const send = m => { if (!closed) channel.postMessage({ ...m, from: ID }); };
  const announce = () => send({ type: 'hb', b: getWindowBounds(), hasBall: !!ball });

  channel.onmessage = ({ data: m }) => {
    if (!m || m.from === ID) return;
    const now = Date.now();
    switch (m.type) {
      case 'hb': {
        const isNew = !peers.has(m.from);
        peers.set(m.from, { b: m.b, seen: now, hasBall: m.hasBall });
        if (isNew) announce();               // reply so the new window discovers us instantly
        break; }
      case 'bye': peers.delete(m.from); ghost = null; break;
      case 'ghost': ghost = { gx: m.gx, gy: m.gy, t: now }; break;
      case 'reset': ball = null; ghost = null; break;
      case 'handoff': {
        if (m.to !== ID || seen.has(m.hid)) return;   // targeted + deduped
        seen.add(m.hid);
        const me = getWindowBounds(), g = m.ball;
        ball = { x: g.gx - me.x, y: g.gy - me.y, vx: g.vx, vy: g.vy };  // same screen position => vertical alignment kept
        ghost = null; trail = []; lockUntil = performance.now() + 250;
        announce(); break; }
    }
  };

  /* ---------- portals ---------- */
  function computePortals() {
    const me = getWindowBounds(), now = Date.now();
    portals = { L: null, R: null };
    for (const [id, p] of peers) {
      if (now - p.seen > PEER_TTL) { peers.delete(id); continue; }  // heartbeat timeout
      const b = p.b, overlap = Math.min(me.y + H, b.y + b.height) - Math.max(me.y, b.y);
      if (overlap <= 0) continue;
      const range = { id, y0: b.y - me.y, y1: b.y + b.height - me.y };
      if (Math.abs(me.x + W - b.x) < PORTAL_TOL) portals.R = range;
      else if (Math.abs(b.x + b.width - me.x) < PORTAL_TOL) portals.L = range;
    }
    $('edgeL').classList.toggle('on', !!portals.L);
    $('edgeR').classList.toggle('on', !!portals.R);
  }
  const inRange = p => p && ball.y >= p.y0 && ball.y <= p.y1;

  function handoff(portal) {
    const me = getWindowBounds();
    const payload = { gx: me.x + ball.x, gy: me.y + ball.y, vx: ball.vx, vy: ball.vy };
    ball = null; trail = [];                       // release ownership BEFORE sending => no duplicates
    send({ type: 'handoff', to: portal.id, hid: crypto.randomUUID(), ball: payload });
  }

  /* ---------- physics ---------- */
  function spawn() {
    send({ type: 'reset' });
    const a = Math.random() * Math.PI * 2, s = 500 + Math.random() * 300;
    ball = { x: W / 2, y: H / 2, vx: Math.cos(a) * s, vy: Math.sin(a) * s };
    trail = []; ghost = null; announce();
  }

  function step(dt) {
    if (!ball || (drag && drag.mode === 'grab')) return;
    const k = Math.exp(-DRAG * dt);
    ball.vx *= k; ball.vy *= k;
    const sp = Math.hypot(ball.vx, ball.vy);
    if (sp > MAX_V) { ball.vx *= MAX_V / sp; ball.vy *= MAX_V / sp; }
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;

    if (ball.y < R) { ball.y = R; ball.vy = Math.abs(ball.vy) * REST; }
    if (ball.y > H - R) { ball.y = H - R; ball.vy = -Math.abs(ball.vy) * REST; }

    const ready = performance.now() > lockUntil;
    // left edge
    if (ball.x < R) {
      if (inRange(portals.L)) { if (ready) { send({ type: 'ghost', ...ghostPos() }); if (ball.x < 0) return handoff(portals.L); } }
      else { ball.x = R; ball.vx = Math.abs(ball.vx) * REST; }
    }
    // right edge
    if (ball.x > W - R) {
      if (inRange(portals.R)) { if (ready) { send({ type: 'ghost', ...ghostPos() }); if (ball.x > W) return handoff(portals.R); } }
      else { ball.x = W - R; ball.vx = -Math.abs(ball.vx) * REST; }
    }
    trail.push({ x: ball.x, y: ball.y, t: performance.now() });
    while (trail.length && performance.now() - trail[0].t > 350) trail.shift();
  }
  function ghostPos() { const me = getWindowBounds(); return { gx: me.x + ball.x, gy: me.y + ball.y }; }

  /* ---------- drawing ---------- */
  function drawBall(x, y, a = 1) {
    ctx.save(); ctx.globalAlpha = a;
    const g = ctx.createRadialGradient(x - R * .3, y - R * .3, 2, x, y, R * 2.4);
    g.addColorStop(0, '#fff'); g.addColorStop(.25, '#5ef2ff'); g.addColorStop(.55, 'rgba(155,123,255,.55)'); g.addColorStop(1, 'rgba(155,123,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R * 2.4, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8fdff'; ctx.beginPath(); ctx.arc(x, y, R * .55, 0, 7); ctx.fill();
    ctx.restore();
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    const now = performance.now();
    trail.forEach(p => { const a = 1 - (now - p.t) / 350; ctx.fillStyle = `rgba(94,242,255,${a * .25})`; ctx.beginPath(); ctx.arc(p.x, p.y, R * a * .8, 0, 7); ctx.fill(); });
    if (ghost && Date.now() - ghost.t < 120) { const me = getWindowBounds(); drawBall(ghost.gx - me.x, ghost.gy - me.y); }
    if (drag && drag.mode === 'aim') {
      ctx.strokeStyle = 'rgba(255,95,162,.9)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(drag.sx, drag.sy); ctx.lineTo(drag.x, drag.y); ctx.stroke(); ctx.setLineDash([]);
      drawBall(drag.sx, drag.sy, .5);
    } else if (ball) drawBall(ball.x, ball.y);
  }
  function loop(t) {
    if (closed) return;
    const dt = Math.min((t - last) / 1000, 0.05); last = t;   // delta-time, clamped
    computePortals(); step(dt); draw();
    requestAnimationFrame(loop);
  }

  /* ---------- input: flick or aim-launch ---------- */
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    const hit = ball && Math.hypot(e.clientX - ball.x, e.clientY - ball.y) < R + 14;
    if (hit) drag = { mode: 'grab', s: [] };
    else if (ball) drag = { mode: 'aim', sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
    else return;
    drag.x = e.clientX; drag.y = e.clientY; sample(e);
  });
  cv.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.mode === 'grab') { ball.x = Math.min(Math.max(e.clientX, R), W - R); ball.y = Math.min(Math.max(e.clientY, R), H - R); ball.vx = ball.vy = 0; sample(e); }
  });
  function sample(e) { if (drag.s) { drag.s.push({ x: e.clientX, y: e.clientY, t: performance.now() }); drag.s = drag.s.filter(p => drag.s.at(-1).t - p.t < 100); } }
  const release = () => {
    if (!drag) return;
    if (ball) {
      if (drag.mode === 'grab' && drag.s.length > 1) {
        const a = drag.s[0], b = drag.s.at(-1), dt = Math.max((b.t - a.t) / 1000, 0.016);
        ball.vx = (b.x - a.x) / dt; ball.vy = (b.y - a.y) / dt;
      } else if (drag.mode === 'aim') {
        ball.x = drag.sx; ball.y = drag.sy; ball.vx = (drag.x - drag.sx) * 5; ball.vy = (drag.y - drag.sy) * 5;
      }
    }
    drag = null;
  };
  cv.addEventListener('pointerup', release); cv.addEventListener('pointercancel', release);

  /* ---------- HUD + lifecycle ---------- */
  $('hId').textContent = ID.slice(0, 8).toUpperCase();
  setInterval(() => {
    const n = peers.size, link = $('hLink');
    link.classList.toggle('linked', n > 0);
    link.lastChild.textContent = n ? 'connected' : 'searching…';
    $('hPeers').textContent = n;
    $('hPortal').textContent = [portals.L && '◀ left', portals.R && 'right ▶'].filter(Boolean).join(' · ') || 'none';
    const elsewhere = [...peers.values()].some(p => p.hasBall);
    $('hBall').textContent = ball ? 'in this window' : elsewhere ? 'in peer window' : 'none';
    $('hint').style.opacity = ball ? 0.55 : 1;
    if (!ball && !elsewhere && n) $('hBall').textContent = 'lost — reset';
  }, 200);

  let pos = '';
  setInterval(() => {
    const b = getWindowBounds(), k = [b.x, b.y, b.width, b.height].join();
    if (k !== pos) { pos = k; announce(); }        // moved/resized => rebroadcast
  }, 100);
  const hb = setInterval(announce, HEARTBEAT);

  function teardown() {
    if (closed) return;
    send({ type: 'bye' }); closed = true; clearInterval(hb); channel.close();
  }
  addEventListener('beforeunload', teardown); addEventListener('pagehide', teardown);
  addEventListener('resize', resize);
  $('reset').addEventListener('click', spawn);
  addEventListener('keydown', e => { if (e.key.toLowerCase() === 'r') spawn(); });

  resize(); announce();
  setTimeout(() => { if (!ball && peers.size === 0) spawn(); }, 700);   // first window spawns the ball
  requestAnimationFrame(loop);
})();
