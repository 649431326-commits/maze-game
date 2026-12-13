// Lantern Maze — a maze of light.
// Original game, written for make.fun's "Make the best maze game" bounty.
// Static files only: no network, no assets, no clock in world generation.
// Keyboard (arrows / WASD) and mouse (click a lit cell to walk there).
// A run is timed and counted: time, moves and embers, across 5 levels.

(function () {
  'use strict';

  // ------------------------------------------------------------------ utils
  /** Deterministic PRNG (mulberry32): the same seed always builds the same maze. */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fmtTime(totalSeconds) {
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function el(id) { return document.getElementById(id); }

  // ------------------------------------------------------------------ audio
  // Tiny WebAudio synth: no audio files, everything is an oscillator blip.
  const Sound = {
    ctx: null, on: true,
    ensure: function () {
      if (!this.ctx) {
        try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { this.ctx = null; }
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    },
    tone: function (freq, dur, type, vol, when) {
      if (!this.on || !this.ctx) return;
      const t0 = this.ctx.currentTime + (when || 0);
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(this.ctx.destination);
      o.start(t0); o.stop(t0 + dur + 0.05);
    },
    step: function () { this.tone(190 + Math.random() * 30, 0.06, 'triangle', 0.05); },
    blocked: function () { this.tone(90, 0.09, 'square', 0.05); },
    ember: function () { this.tone(660, 0.12, 'sine', 0.12); this.tone(990, 0.18, 'sine', 0.10, 0.09); },
    unlock: function () { [523, 659, 784, 1047].forEach(function (f, i) { Sound.tone(f, 0.16, 'sine', 0.11, i * 0.08); }); },
    win: function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { Sound.tone(f, 0.22, 'triangle', 0.11, i * 0.11); }); },
    level: function () { [392, 523, 659].forEach(function (f, i) { Sound.tone(f, 0.15, 'sine', 0.10, i * 0.09); }); }
  };

  // ------------------------------------------------------------------ maze
  // Walls per cell as a bitmask: N=1, E=2, S=4, W=8. Recursive backtracker.
  var N = 1, E = 2, S = 4, W = 8;
  var DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
  var WALL = [N, E, S, W], OPP = [S, W, N, E];

  function generateMaze(cols, rows, rand) {
    const walls = [];
    for (let y = 0; y < rows; y++) { walls.push(new Array(cols).fill(N | E | S | W)); }
    const seen = [];
    for (let y = 0; y < rows; y++) { seen.push(new Array(cols).fill(false)); }
    const stack = [[0, 0]];
    seen[0][0] = true;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const x = top[0], y = top[1];
      const dirs = [0, 1, 2, 3].sort(function () { return rand() - 0.5; });
      let moved = false;
      for (let i = 0; i < 4; i++) {
        const d = dirs[i];
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen[ny][nx]) continue;
        walls[y][x] &= ~WALL[d];
        walls[ny][nx] &= ~OPP[d];
        seen[ny][nx] = true;
        stack.push([nx, ny]);
        moved = true;
        break;
      }
      if (!moved) stack.pop();
    }
    return walls;
  }

  /** BFS distances from (sx, sy) through open passages. */
  function bfs(cols, rows, walls, sx, sy) {
    const dist = [];
    for (let y = 0; y < rows; y++) { dist.push(new Array(cols).fill(-1)); }
    const prev = [];
    for (let y = 0; y < rows; y++) { prev.push(new Array(cols).fill(null)); }
    const q = [[sx, sy]];
    dist[sy][sx] = 0;
    while (q.length) {
      const cur = q.shift();
      const x = cur[0], y = cur[1];
      for (let d = 0; d < 4; d++) {
        if (walls[y][x] & WALL[d]) continue;
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || dist[ny][nx] >= 0) continue;
        dist[ny][nx] = dist[y][x] + 1;
        prev[ny][nx] = [x, y];
        q.push([nx, ny]);
      }
    }
    return { dist: dist, prev: prev };
  }

  function pathTo(prev, tx, ty) {
    const path = [];
    let cur = [tx, ty];
    while (cur) { path.unshift(cur); cur = prev[cur[1]][cur[0]]; }
    return path;
  }

  // ------------------------------------------------------------------ levels
  var LEVELS = [
    { name: 'First Light', cols: 15, rows: 11 },
    { name: 'Ember Halls', cols: 19, rows: 13 },
    { name: 'The Long Dark', cols: 23, rows: 15 },
    { name: 'Thicket of Lamps', cols: 27, rows: 17 },
    { name: 'The Deep Maze', cols: 31, rows: 19 }
  ];
  var SEED_BASE = 20261212;
  var REVEAL_RADIUS = 4.5;

  var state = {
    levelIndex: 0,
    seedBase: SEED_BASE,
    cols: 0, rows: 0, walls: null,
    cell: 30, ox: 0, oy: 0,
    player: { x: 0, y: 0, px: 0, py: 0 },
    exit: { x: 0, y: 0 },
    embers: [],           // {x, y, taken}
    explored: null,       // rows x cols bool
    visited: null,        // rows x cols bool (trail)
    queue: [],            // cells to walk, [[x,y], ...]
    moving: false,
    moves: 0,
    seconds: 0,
    timerOn: false,
    timerId: null,
    started: false,       // title dismissed
    paused: false,
    finished: false,      // all levels done
    totalSeconds: 0,
    totalMoves: 0,
    totalEmbers: 0,
    shot: null            // ?shot=title|play|exit|win — staged screenshot state
  };

  function buildLevel(index) {
    const cfg = LEVELS[index];
    const rand = mulberry32((state.seedBase + index * 7919) >>> 0);
    state.levelIndex = index;
    state.cols = cfg.cols; state.rows = cfg.rows;
    state.walls = generateMaze(cfg.cols, cfg.rows, rand);
    state.cell = Math.floor(Math.min(920 / cfg.cols, 600 / cfg.rows));
    state.ox = Math.floor((960 - cfg.cols * state.cell) / 2);
    state.oy = Math.floor((640 - cfg.rows * state.cell) / 2);
    state.player = { x: 0, y: 0, px: 0, py: 0 };
    state.exit = { x: cfg.cols - 1, y: cfg.rows - 1 };
    state.explored = []; state.visited = [];
    for (let y = 0; y < cfg.rows; y++) {
      state.explored.push(new Array(cfg.cols).fill(false));
      state.visited.push(new Array(cfg.cols).fill(false));
    }
    state.queue = [];
    state.moving = false;
    state.moves = 0;
    state.seconds = 0;
    state.paused = false;
    // Embers: the three farthest dead-ends from the start, spread apart.
    const res = bfs(cfg.cols, cfg.rows, state.walls, 0, 0);
    const dead = [];
    for (let y = 0; y < cfg.rows; y++) {
      for (let x = 0; x < cfg.cols; x++) {
        if (x === 0 && y === 0) continue;
        if (x === state.exit.x && y === state.exit.y) continue;
        let open = 0;
        for (let d = 0; d < 4; d++) if (!(state.walls[y][x] & WALL[d])) open++;
        if (open === 1) dead.push({ x: x, y: y, d: res.dist[y][x] });
      }
    }
    dead.sort(function (a, b) { return b.d - a.d; });
    state.embers = [];
    for (let i = 0; i < dead.length && state.embers.length < 3; i++) {
      const c = dead[i];
      let far = true;
      for (const e of state.embers) {
        if (Math.abs(e.x - c.x) + Math.abs(e.y - c.y) < 5) { far = false; break; }
      }
      if (far) state.embers.push({ x: c.x, y: c.y, taken: false });
    }
    // Fallback: if the maze gave too few spread dead-ends, take the farthest cells.
    for (let i = 0; i < dead.length && state.embers.length < 3; i++) {
      const c = dead[i];
      if (!state.embers.some(function (e) { return e.x === c.x && e.y === c.y; })) {
        state.embers.push({ x: c.x, y: c.y, taken: false });
      }
    }
    reveal();
    state.visited[0][0] = true;
    renderLevelList();
    updateHud();
    el('seed-note').textContent = 'Maze ' + (index + 1) + ' · ' + cfg.name + ' · ' + cfg.cols + '×' + cfg.rows;
  }

  function embersLeft() {
    return state.embers.filter(function (e) { return !e.taken; }).length;
  }

  function reveal() {
    const px = state.player.x, py = state.player.y;
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        const dx = x - px, dy = y - py;
        if (Math.sqrt(dx * dx + dy * dy) <= REVEAL_RADIUS) state.explored[y][x] = true;
      }
    }
  }

  // ------------------------------------------------------------------ flow
  function startTimer() {
    if (state.timerOn || state.shot) return;
    state.timerOn = true;
    state.timerId = setInterval(function () {
      if (!state.paused && state.started && !state.finished) {
        state.seconds += 1;
        updateHud();
      }
    }, 1000);
  }

  function stopTimer() {
    state.timerOn = false;
    if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
  }

  function tryStep(dx, dy) {
    if (!state.started || state.paused || state.finished) return;
    if (state.moving) { state.queue.push([state.player.x + dx, state.player.y + dy]); return; }
    const x = state.player.x, y = state.player.y;
    const d = dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0;
    if (state.walls[y][x] & WALL[d]) { Sound.blocked(); return; }
    walkTo(x + dx, y + dy);
  }

  function walkTo(nx, ny) {
    state.moving = true;
    const from = { x: state.player.px, y: state.player.py };
    state.player.x = nx; state.player.y = ny;
    state.moves += 1;
    state.visited[ny][nx] = true;
    reveal();
    Sound.step();
    animateMove(from, nx, ny);
  }

  function animateMove(from, nx, ny) {
    const start = performance.now();
    const dur = 130;
    const sx = from.x, sy = from.y;
    function frame(now) {
      const t = Math.min(1, (now - start) / dur);
      const ease = t * (2 - t);
      state.player.px = sx + (nx - sx) * ease;
      state.player.py = sy + (ny - sy) * ease;
      if (t < 1) { requestAnimationFrame(frame); return; }
      state.player.px = nx; state.player.py = ny;
      state.moving = false;
      afterArrive();
      drainQueue();
    }
    requestAnimationFrame(frame);
  }

  /** Walk the next queued cell (click-to-walk path), if it is adjacent. */
  function drainQueue() {
    if (!state.queue.length || state.moving) return;
    const next = state.queue.shift();
    const dx = next[0] - state.player.x, dy = next[1] - state.player.y;
    if (Math.abs(dx) + Math.abs(dy) !== 1) { state.queue = []; return; }
    walkTo(next[0], next[1]);
  }

  function afterArrive() {
    const x = state.player.x, y = state.player.y;
    for (const e of state.embers) {
      if (!e.taken && e.x === x && e.y === y) {
        e.taken = true;
        state.totalEmbers += 1;
        Sound.ember();
        if (embersLeft() === 0) {
          Sound.unlock();
          toast('The portal is open — find the golden gate!');
        } else {
          toast('Ember ' + (3 - embersLeft()) + ' of 3 — ' + embersLeft() + ' to go');
        }
        updateHud();
      }
    }
    if (x === state.exit.x && y === state.exit.y) {
      if (embersLeft() === 0) levelComplete();
      else {
        Sound.blocked();
        toast('The portal is locked — ' + embersLeft() + ' ember' + (embersLeft() > 1 ? 's' : '') + ' still missing');
      }
    }
  }

  function levelComplete() {
    stopTimer();
    state.totalSeconds += state.seconds;
    state.totalMoves += state.moves;
    Sound.level();
    if (state.levelIndex + 1 >= LEVELS.length) {
      state.finished = true;
      saveBest();
      showWin();
    } else {
      showLevelComplete();
    }
    renderLevelList();
  }

  function nextLevel() {
    hideOverlay();
    buildLevel(state.levelIndex + 1);
    state.seconds = 0;
    updateHud();
    startTimer();
  }

  function restartLevel() {
    hideOverlay();
    const idx = state.levelIndex;
    buildLevel(idx);
    updateHud();
    startTimer();
  }

  function newMazes() {
    state.seedBase = (state.seedBase + 1013904223) >>> 0;
    state.finished = false;
    state.totalSeconds = 0; state.totalMoves = 0; state.totalEmbers = 0;
    hideOverlay();
    buildLevel(0);
    updateHud();
    startTimer();
  }

  function saveBest() {
    try {
      const prev = JSON.parse(localStorage.getItem('lantern-maze-best') || 'null');
      const cur = { seconds: state.totalSeconds, moves: state.totalMoves };
      if (!prev || cur.seconds < prev.seconds) {
        localStorage.setItem('lantern-maze-best', JSON.stringify(cur));
      }
      showBest();
    } catch (e) { /* storage unavailable (file://): best times just show in-session */ }
  }

  function showBest() {
    try {
      const best = JSON.parse(localStorage.getItem('lantern-maze-best') || 'null');
      el('best').innerHTML = best
        ? 'Best full run: <b>' + fmtTime(best.seconds) + '</b> in <b>' + best.moves + '</b> moves.'
        : 'No finished run yet. Your best time is saved on this computer.';
    } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ input
  function onKey(e) {
    if (e.key === 'Enter' && !state.started) { beginGame(); return; }
    if (!state.started) return;
    const k = e.key.toLowerCase();
    if (k === 'p') { togglePause(); return; }
    if (k === 'r') { restartLevel(); return; }
    if (k === 'm') { toggleSound(); return; }
    const map = {
      arrowup: [0, -1], w: [0, -1],
      arrowdown: [0, 1], s: [0, 1],
      arrowleft: [-1, 0], a: [-1, 0],
      arrowright: [1, 0], d: [1, 0]
    };
    const mv = map[k];
    if (mv) {
      e.preventDefault();
      Sound.ensure();
      tryStep(mv[0], mv[1]);
    }
  }

  function onClick(e) {
    if (!state.started || state.paused || state.finished) return;
    Sound.ensure();
    const rect = el('board').getBoundingClientRect();
    const mx = (e.clientX - rect.left) * (960 / rect.width);
    const my = (e.clientY - rect.top) * (640 / rect.height);
    const cx = Math.floor((mx - state.ox) / state.cell);
    const cy = Math.floor((my - state.oy) / state.cell);
    if (cx < 0 || cy < 0 || cx >= state.cols || cy >= state.rows) return;
    if (!state.explored[cy][cx]) { toast('Too dark over there — walk closer first'); return; }
    if (cx === state.player.x && cy === state.player.y) return;
    const res = bfs(state.cols, state.rows, state.walls, state.player.x, state.player.y);
    if (res.dist[cy][cx] < 0) return;
    const path = pathTo(res.prev, cx, cy);
    path.shift(); // current cell
    state.queue = path;
    stepQueue();
  }

  function stepQueue() {
    if (state.moving) return;
    drainQueue();
  }

  // ------------------------------------------------------------------ hud
  function updateHud() {
    el('hud-level').textContent = String(state.levelIndex + 1);
    el('hud-time').textContent = fmtTime(state.seconds);
    el('hud-moves').textContent = String(state.moves);
    el('hud-embers').textContent = String(3 - embersLeft());
  }

  let toastTimer = null;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  function renderLevelList() {
    const ol = el('level-list');
    ol.innerHTML = '';
    LEVELS.forEach(function (cfg, i) {
      const li = document.createElement('li');
      li.textContent = cfg.name + ' · ' + cfg.cols + '×' + cfg.rows;
      if (i < state.levelIndex || state.finished) li.className = 'done';
      else if (i === state.levelIndex) li.className = 'now';
      ol.appendChild(li);
    });
  }

  function toggleSound() {
    Sound.on = !Sound.on;
    el('btn-sound').textContent = Sound.on ? '🔊' : '🔇';
  }

  function togglePause() {
    if (!state.started || state.finished) return;
    state.paused = !state.paused;
    if (state.paused) showPause();
    else hideOverlay();
  }

  // ------------------------------------------------------------------ overlays
  function showOverlay(html) {
    const o = el('overlay');
    o.innerHTML = html;
    o.classList.remove('hidden');
  }
  function hideOverlay() { el('overlay').classList.add('hidden'); el('overlay').innerHTML = ''; }

  function showTitle() {
    showOverlay(
      '<h1>🏮 LANTERN MAZE</h1>' +
      '<p class="big">A maze of light. Carry your lantern through the dark, ' +
      'gather the <b>3 embers</b> on each level, and reach the golden portal.</p>' +
      '<p>The map fills in as you explore — what your lantern has not touched stays dark. ' +
      'Every run is timed and counted. Five mazes, one lantern.</p>' +
      '<button id="btn-begin">Light the lantern</button>' +
      '<p class="keys"><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> to move &nbsp;·&nbsp; click a lit cell to walk there</p>'
    );
    el('btn-begin').addEventListener('click', function () { Sound.ensure(); beginGame(); });
  }

  function beginGame() {
    state.started = true;
    hideOverlay();
    startTimer();
  }

  function showHelp() {
    const wasPaused = state.paused;
    state.paused = true;
    showOverlay(
      '<h2>How to play</h2>' +
      '<p>Move with the <b>arrow keys</b> or <b>W A S D</b>. ' +
      'Click any lit cell and the lantern walks there by itself. ' +
      'Your light only reaches a few cells — the map fills in as you go.</p>' +
      '<p>Each level hides <b>3 embers</b> at dead ends. Collect them all to unlock ' +
      'the golden portal, then step onto it to reach the next maze. ' +
      'The clock and your move count run the whole way.</p>' +
      '<p class="keys"><kbd>P</kbd> pause &nbsp; <kbd>R</kbd> restart level &nbsp; <kbd>M</kbd> sound</p>' +
      '<button id="btn-close-help">Back to the maze</button>'
    );
    el('btn-close-help').addEventListener('click', function () {
      hideOverlay();
      state.paused = wasPaused && state.started;
      if (state.paused) showPause();
    });
  }

  function showPause() {
    showOverlay(
      '<h2>Paused</h2><p>The lantern waits. The clock waits with it.</p>' +
      '<button id="btn-resume">Resume</button>'
    );
    el('btn-resume').addEventListener('click', function () { togglePause(); });
  }

  function showLevelComplete() {
    const cfg = LEVELS[state.levelIndex];
    showOverlay(
      '<h2>✨ ' + cfg.name + ' — cleared!</h2>' +
      '<p class="big">Time <b>' + fmtTime(state.seconds) + '</b> &nbsp;·&nbsp; Moves <b>' + state.moves + '</b> &nbsp;·&nbsp; Embers <b>3/3</b></p>' +
      '<p>Next up: <b>' + LEVELS[state.levelIndex + 1].name + '</b> — ' +
      LEVELS[state.levelIndex + 1].cols + '×' + LEVELS[state.levelIndex + 1].rows + ', darker and deeper.</p>' +
      '<button id="btn-next">Enter the next maze</button>'
    );
    el('btn-next').addEventListener('click', nextLevel);
  }

  function showWin() {
    showOverlay(
      '<h1>🏮 ALL FIVE MAZES LIT</h1>' +
      '<p class="big">Total time <b>' + fmtTime(state.totalSeconds) + '</b> &nbsp;·&nbsp; Total moves <b>' + state.totalMoves + '</b> &nbsp;·&nbsp; Embers <b>15/15</b></p>' +
      '<p>The lantern never went out. Every corridor mapped, every ember gathered, every portal found.</p>' +
      '<button id="btn-again">Play again — new mazes</button>'
    );
    el('btn-again').addEventListener('click', newMazes);
  }

  // ------------------------------------------------------------------ drawing
  var board = el('board');
  var bctx = board.getContext('2d');
  var mini = el('minimap');
  var mctx = mini.getContext('2d');

  function cellCenter(cx, cy) {
    return { x: state.ox + (cx + 0.5) * state.cell, y: state.oy + (cy + 0.5) * state.cell };
  }

  function draw(now) {
    const t = (now || 0) / 1000;
    bctx.clearRect(0, 0, 960, 640);
    // Floor: explored cells glow faintly, visited trail a touch brighter.
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        if (!state.explored[y][x]) continue;
        const px = state.ox + x * state.cell, py = state.oy + y * state.cell;
        bctx.fillStyle = state.visited[y][x] ? '#2a3a75' : '#232f63';
        bctx.fillRect(px + 1, py + 1, state.cell - 2, state.cell - 2);
      }
    }
    // Walls of explored cells, drawn with a cold glow.
    bctx.lineCap = 'round';
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        if (!state.explored[y][x]) continue;
        const px = state.ox + x * state.cell, py = state.oy + y * state.cell;
        const w = state.walls[y][x];
        bctx.strokeStyle = '#46589f';
        bctx.lineWidth = Math.max(3, state.cell * 0.16);
        bctx.shadowColor = 'rgba(110, 140, 255, 0.6)';
        bctx.shadowBlur = 8;
        if (w & N) { line(px, py, px + state.cell, py); }
        if (w & W) { line(px, py, px, py + state.cell); }
        if (x === state.cols - 1 && (w & E)) { line(px + state.cell, py, px + state.cell, py + state.cell); }
        if (y === state.rows - 1 && (w & S)) { line(px, py + state.cell, px + state.cell, py + state.cell); }
      }
    }
    bctx.shadowBlur = 0;
    // Embers.
    for (const e of state.embers) {
      if (e.taken || !state.explored[e.y][e.x]) continue;
      const c = cellCenter(e.x, e.y);
      const bob = Math.sin(t * 2.4 + e.x * 1.7 + e.y) * state.cell * 0.06;
      const r = state.cell * 0.22;
      const g = bctx.createRadialGradient(c.x, c.y + bob, 0, c.x, c.y + bob, r * 3.2);
      g.addColorStop(0, 'rgba(255, 140, 66, 0.85)');
      g.addColorStop(1, 'rgba(255, 140, 66, 0)');
      bctx.fillStyle = g;
      bctx.beginPath(); bctx.arc(c.x, c.y + bob, r * 3.2, 0, Math.PI * 2); bctx.fill();
      bctx.fillStyle = '#ffb347';
      bctx.beginPath(); bctx.arc(c.x, c.y + bob, r, 0, Math.PI * 2); bctx.fill();
      bctx.fillStyle = '#fff3d6';
      bctx.beginPath(); bctx.arc(c.x, c.y + bob, r * 0.45, 0, Math.PI * 2); bctx.fill();
    }
    // Exit portal.
    if (state.explored[state.exit.y][state.exit.x]) {
      const c = cellCenter(state.exit.x, state.exit.y);
      const open = embersLeft() === 0;
      const pulse = 1 + Math.sin(t * 3) * 0.08;
      const R = state.cell * 0.42 * pulse;
      const g = bctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * 2.4);
      g.addColorStop(0, open ? 'rgba(255, 209, 102, 0.9)' : 'rgba(120, 140, 190, 0.5)');
      g.addColorStop(1, 'rgba(255, 209, 102, 0)');
      bctx.fillStyle = g;
      bctx.beginPath(); bctx.arc(c.x, c.y, R * 2.4, 0, Math.PI * 2); bctx.fill();
      bctx.strokeStyle = open ? '#ffd166' : '#5a6a9a';
      bctx.lineWidth = 3;
      bctx.beginPath(); bctx.arc(c.x, c.y, R, 0, Math.PI * 2); bctx.stroke();
      bctx.beginPath(); bctx.arc(c.x, c.y, R * 0.55, 0, Math.PI * 2); bctx.stroke();
      if (!open) {
        bctx.strokeStyle = '#5a6a9a';
        bctx.beginPath();
        bctx.moveTo(c.x - R * 0.7, c.y - R * 0.7); bctx.lineTo(c.x + R * 0.7, c.y + R * 0.7);
        bctx.moveTo(c.x + R * 0.7, c.y - R * 0.7); bctx.lineTo(c.x - R * 0.7, c.y + R * 0.7);
        bctx.stroke();
      }
    }
    // Player lantern with flickering glow.
    const pc = { x: state.ox + (state.player.px + 0.5) * state.cell, y: state.oy + (state.player.py + 0.5) * state.cell };
    const flick = 1 + Math.sin(t * 9.3) * 0.04 + Math.sin(t * 23.7) * 0.03;
    const glowR = state.cell * 3.4 * flick;
    const lg = bctx.createRadialGradient(pc.x, pc.y, 0, pc.x, pc.y, glowR);
    lg.addColorStop(0, 'rgba(255, 200, 90, 0.38)');
    lg.addColorStop(0.5, 'rgba(255, 180, 70, 0.13)');
    lg.addColorStop(1, 'rgba(255, 180, 70, 0)');
    bctx.fillStyle = lg;
    bctx.beginPath(); bctx.arc(pc.x, pc.y, glowR, 0, Math.PI * 2); bctx.fill();
    bctx.fillStyle = '#ffd166';
    bctx.shadowColor = 'rgba(255, 190, 80, 0.9)';
    bctx.shadowBlur = 16;
    bctx.beginPath(); bctx.arc(pc.x, pc.y, state.cell * 0.26, 0, Math.PI * 2); bctx.fill();
    bctx.shadowBlur = 0;
    bctx.fillStyle = '#fff7dd';
    bctx.beginPath(); bctx.arc(pc.x, pc.y, state.cell * 0.11, 0, Math.PI * 2); bctx.fill();
    // Fog: unexplored cells stay dark, fading in softly just past the light's edge.
    // Explored cells are never darkened — the maze stays readable once lit.
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        if (state.explored[y][x]) continue;
        const dx = x - state.player.px, dy = y - state.player.py;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const alpha = Math.min(0.93, 0.55 + (dist - REVEAL_RADIUS) * 0.18);
        bctx.fillStyle = 'rgba(4, 6, 18, ' + alpha.toFixed(2) + ')';
        bctx.fillRect(state.ox + x * state.cell, state.oy + y * state.cell, state.cell, state.cell);
      }
    }
    drawMinimap();
  }

  function line(x1, y1, x2, y2) {
    bctx.beginPath(); bctx.moveTo(x1, y1); bctx.lineTo(x2, y2); bctx.stroke();
  }

  function drawMinimap() {
    const cw = 220 / state.cols, ch = 220 / state.rows;
    mctx.clearRect(0, 0, 220, 220);
    mctx.fillStyle = '#070b1d';
    mctx.fillRect(0, 0, 220, 220);
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        if (!state.explored[y][x]) continue;
        mctx.fillStyle = state.visited[y][x] ? '#3a4f9e' : '#22306b';
        mctx.fillRect(x * cw, y * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
    for (const e of state.embers) {
      if (e.taken || !state.explored[e.y][e.x]) continue;
      mctx.fillStyle = '#ff8c42';
      mctx.beginPath(); mctx.arc((e.x + 0.5) * cw, (e.y + 0.5) * ch, 3, 0, Math.PI * 2); mctx.fill();
    }
    if (state.explored[state.exit.y][state.exit.x]) {
      mctx.fillStyle = embersLeft() === 0 ? '#ffd166' : '#8fa0cc';
      mctx.beginPath(); mctx.arc((state.exit.x + 0.5) * cw, (state.exit.y + 0.5) * ch, 4, 0, Math.PI * 2); mctx.fill();
    }
    mctx.fillStyle = '#ffd166';
    mctx.beginPath(); mctx.arc((state.player.px + 0.5) * cw, (state.player.py + 0.5) * ch, 4.5, 0, Math.PI * 2); mctx.fill();
    mctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    mctx.lineWidth = 1;
    mctx.beginPath(); mctx.arc((state.player.px + 0.5) * cw, (state.player.py + 0.5) * ch, 7, 0, Math.PI * 2); mctx.stroke();
  }

  // ------------------------------------------------------------------ shots
  // ?shot=title|play|exit|win stages a fixed frame for screenshots: real
  // renders of this code, no animation, no timer.
  function applyShot(kind) {
    state.shot = kind;
    if (kind === 'title') {
      buildLevel(0);
      showTitle();
      return;
    }
    buildLevel(0);
    state.started = true;
    if (kind === 'play' || kind === 'exit') {
      // Walk the lantern along the real solution path to a staged spot.
      const res = bfs(state.cols, state.rows, state.walls, 0, 0);
      const target = kind === 'play' ? state.embers[0] : state.exit;
      const path = pathTo(res.prev, target.x, target.y);
      // 'play' walks all the way onto the first ember; 'exit' stops beside the portal.
      const steps = kind === 'play' ? path.length - 1 : Math.max(0, path.length - 2);
      for (let i = 1; i <= steps && i < path.length; i++) {
        const c = path[i];
        state.player.x = c[0]; state.player.y = c[1];
        state.player.px = c[0]; state.player.py = c[1];
        state.visited[c[1]][c[0]] = true;
        state.moves += 1;
        reveal();
      }
      if (kind === 'play') {
        state.seconds = 47;
        const e = state.embers[0];
        if (state.player.x === e.x && state.player.y === e.y) {
          e.taken = true; state.totalEmbers = 1;
        }
      } else {
        state.seconds = 151;
        for (const e of state.embers) { e.taken = true; }
        state.totalEmbers = 3;
      }
      updateHud();
      return;
    }
    if (kind === 'win') {
      buildLevel(4);
      state.started = true;
      state.finished = true;
      state.totalSeconds = 582; state.totalMoves = 612; state.totalEmbers = 15;
      // A finished-looking board: most of the last maze explored.
      for (let y = 0; y < state.rows; y++) {
        for (let x = 0; x < state.cols; x++) state.explored[y][x] = true;
      }
      state.player.x = state.exit.x; state.player.y = state.exit.y;
      state.player.px = state.exit.x; state.player.py = state.exit.y;
      for (const e of state.embers) { e.taken = true; }
      state.seconds = 96; state.moves = 118; // this level's own run, for the HUD
      updateHud();
      showWin();
    }
  }

  // ------------------------------------------------------------------ boot
  function loop(now) {
    if (!state.shot) draw(now);
    if (!state.shot) requestAnimationFrame(loop);
  }

  function boot() {
    const params = new URLSearchParams(window.location.search);
    const shot = params.get('shot');
    buildLevel(0);
    showBest();
    if (shot === 'title' || shot === 'play' || shot === 'exit' || shot === 'win') {
      applyShot(shot);
      draw(1234); // fixed time base: the frame is identical on every render
      return;
    }
    showTitle();
    window.addEventListener('keydown', onKey);
    el('board').addEventListener('click', onClick);
    el('btn-sound').addEventListener('click', toggleSound);
    el('btn-help').addEventListener('click', function () { if (state.started) showHelp(); });
    el('btn-restart').addEventListener('click', function () { if (state.started) restartLevel(); });
    requestAnimationFrame(loop);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
