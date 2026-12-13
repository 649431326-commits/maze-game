'use strict';
/*
 * Lantern Maze — carry a lantern through five dark mazes.
 * Fog of war: only cells your light has touched are drawn, and the minimap
 * fills in as you explore. Three embers on each level unlock the golden
 * portal. Every run is timed and counted (clock, moves, embers).
 * Move with arrow keys / WASD, or click a lit cell and walk there (BFS).
 * P pause, R restart level, M sound. No assets, no network.
 */

const LEVELS = [
  { name: 'First Light', cols: 15, rows: 11, seed: 1201 },
  { name: 'Ember Halls', cols: 19, rows: 13, seed: 2407 },
  { name: 'The Long Dark', cols: 23, rows: 15, seed: 3613 },
  { name: 'Thicket of Lamps', cols: 27, rows: 17, seed: 4817 },
  { name: 'The Deep Maze', cols: 31, rows: 19, seed: 6029 },
];
const EMBERS_PER_LEVEL = 3;
const LIGHT_RADIUS = 3.4;
const BEST_KEY = 'lantern-maze-best-v1';

// Deterministic PRNG so every run walks the same five mazes.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Recursive-backtracker maze. Cells carry wall flags N/E/S/W.
function generateMaze(cols, rows, seed) {
  const rand = mulberry32(seed);
  const cells = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      cells.push({ x, y, walls: [true, true, true, true], seen: false });
    }
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? null : cells[y * cols + x]);
  const dirs = [
    { dx: 0, dy: -1, wall: 0, opposite: 2 },
    { dx: 1, dy: 0, wall: 1, opposite: 3 },
    { dx: 0, dy: 1, wall: 2, opposite: 0 },
    { dx: -1, dy: 0, wall: 3, opposite: 1 },
  ];
  const stack = [at(0, 0)];
  stack[0].seen = true;
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    const options = dirs
      .map((d) => ({ d, next: at(cur.x + d.dx, cur.y + d.dy) }))
      .filter((o) => o.next && !o.next.seen);
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const pick = options[Math.floor(rand() * options.length)];
    cur.walls[pick.d.wall] = false;
    pick.next.walls[pick.d.opposite] = false;
    pick.next.seen = true;
    stack.push(pick.next);
  }
  // Knock out a few extra walls so the maze has loops worth exploring.
  const loops = Math.floor((cols * rows) / 28);
  for (let i = 0; i < loops; i++) {
    const cell = cells[Math.floor(rand() * cells.length)];
    const d = dirs[Math.floor(rand() * dirs.length)];
    const next = at(cell.x + d.dx, cell.y + d.dy);
    if (next) {
      cell.walls[d.wall] = false;
      next.walls[d.opposite] = false;
    }
  }
  for (const cell of cells) delete cell.seen;
  return { cols, rows, cells, at };
}

function neighbours(maze, cell) {
  const out = [];
  const steps = [
    { dx: 0, dy: -1, wall: 0 },
    { dx: 1, dy: 0, wall: 1 },
    { dx: 0, dy: 1, wall: 2 },
    { dx: -1, dy: 0, wall: 3 },
  ];
  for (const s of steps) {
    if (cell.walls[s.wall]) continue;
    const next = maze.at(cell.x + s.dx, cell.y + s.dy);
    if (next) out.push(next);
  }
  return out;
}

// BFS distances from a cell; also yields parents for click-to-walk paths.
function bfs(maze, from) {
  const dist = new Map([[from, 0]]);
  const parent = new Map();
  const queue = [from];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const next of neighbours(maze, cur)) {
      if (dist.has(next)) continue;
      dist.set(next, dist.get(cur) + 1);
      parent.set(next, cur);
      queue.push(next);
    }
  }
  return { dist, parent };
}

function pathTo(parent, target) {
  const path = [];
  let cur = target;
  while (cur) {
    path.push(cur);
    cur = parent.get(cur);
  }
  path.reverse();
  path.shift(); // drop the cell we already stand on
  return path;
}

// Embers sit at far dead ends: worth the detour, never on the direct route.
function placeEmbers(maze, start, portal) {
  const { dist } = bfs(maze, start);
  const deadEnds = maze.cells.filter(
    (c) => c !== start && c !== portal && neighbours(maze, c).length === 1,
  );
  deadEnds.sort((a, b) => dist.get(b) - dist.get(a));
  const chosen = [];
  for (const cell of deadEnds) {
    if (chosen.length >= EMBERS_PER_LEVEL) break;
    const farEnough = chosen.every(
      (c) => Math.abs(c.x - cell.x) + Math.abs(c.y - cell.y) >= 5,
    );
    if (farEnough) chosen.push(cell);
  }
  // Fallback for tiny mazes: farthest cells of any shape.
  if (chosen.length < EMBERS_PER_LEVEL) {
    const rest = [...maze.cells]
      .filter((c) => c !== start && c !== portal && !chosen.includes(c))
      .sort((a, b) => dist.get(b) - dist.get(a));
    while (chosen.length < EMBERS_PER_LEVEL && rest.length > 0) chosen.push(rest.shift());
  }
  return chosen.map((cell) => ({ cell, taken: false }));
}

// ---------------------------------------------------------------- state
const board = document.getElementById('board');
const ctx = board.getContext('2d');
const minimap = document.getElementById('minimap');
const mctx = minimap.getContext('2d');
const hud = {
  level: document.getElementById('hud-level'),
  embers: document.getElementById('hud-embers'),
  moves: document.getElementById('hud-moves'),
  time: document.getElementById('hud-time'),
  best: document.getElementById('hud-best'),
};
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayText = document.getElementById('overlay-text');
const overlayBtn = document.getElementById('overlay-btn');

const game = {
  phase: 'title', // title | playing | paused | level-done | won
  levelIndex: 0,
  maze: null,
  player: { x: 0, y: 0 },
  portal: null,
  embers: [],
  lit: new Set(),
  moves: 0,
  totalMoves: 0,
  startedAt: 0,
  elapsedBefore: 0,
  walkQueue: [],
  walkTimer: 0,
  sound: true,
  flash: 0,
};

function loadBest() {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function saveBest(record) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(record));
  } catch {
    /* private mode: best run simply is not kept */
  }
}
function formatTime(ms) {
  const total = Math.floor(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
function elapsedMs(now) {
  if (game.phase !== 'playing') return game.elapsedBefore;
  return game.elapsedBefore + (now - game.startedAt);
}

function startLevel(index) {
  const spec = LEVELS[index];
  game.levelIndex = index;
  game.maze = generateMaze(spec.cols, spec.rows, spec.seed);
  game.player = { x: 0, y: 0 };
  game.portal = game.maze.at(spec.cols - 1, spec.rows - 1);
  game.embers = placeEmbers(game.maze, game.maze.at(0, 0), game.portal);
  game.lit = new Set();
  game.moves = 0;
  game.walkQueue = [];
  lightAround();
  updateHud(performance.now());
}

function lightAround() {
  const { cols, rows } = game.maze;
  const r = Math.ceil(LIGHT_RADIUS);
  for (let y = game.player.y - r; y <= game.player.y + r; y++) {
    for (let x = game.player.x - r; x <= game.player.x + r; x++) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      const d = Math.hypot(x - game.player.x, y - game.player.y);
      if (d <= LIGHT_RADIUS) game.lit.add(y * cols + x);
    }
  }
}

function embersHeld() {
  return game.embers.filter((e) => e.taken).length;
}
function portalOpen() {
  return embersHeld() >= EMBERS_PER_LEVEL;
}

// ---------------------------------------------------------------- audio
let audioCtx = null;
function tone(freq, dur, type, gain, when) {
  if (!game.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime + (when || 0);
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    amp.gain.setValueAtTime(gain || 0.08, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  } catch {
    /* no audio device: the maze is silent, not broken */
  }
}
const sfx = {
  step: () => tone(220, 0.05, 'triangle', 0.03),
  bump: () => tone(90, 0.09, 'square', 0.04),
  ember: () => { tone(880, 0.16, 'sine', 0.09); tone(1318, 0.22, 'sine', 0.07, 0.07); },
  unlock: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.24, 'sine', 0.08, i * 0.09)),
  win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.34, 'triangle', 0.09, i * 0.12)),
};

// ---------------------------------------------------------------- moves
function tryStep(dx, dy) {
  if (game.phase !== 'playing') return false;
  const cell = game.maze.at(game.player.x, game.player.y);
  const wall = dy === -1 ? 0 : dx === 1 ? 1 : dy === 1 ? 2 : 3;
  if (cell.walls[wall]) {
    sfx.bump();
    return false;
  }
  game.player.x += dx;
  game.player.y += dy;
  game.moves += 1;
  game.totalMoves += 1;
  lightAround();
  sfx.step();
  collectEmber();
  checkPortal();
  updateHud(performance.now());
  return true;
}

function collectEmber() {
  for (const ember of game.embers) {
    if (ember.taken) continue;
    if (ember.cell.x === game.player.x && ember.cell.y === game.player.y) {
      ember.taken = true;
      game.flash = 1;
      if (portalOpen()) sfx.unlock();
      else sfx.ember();
    }
  }
}

function checkPortal() {
  if (game.player.x !== game.portal.x || game.player.y !== game.portal.y) return;
  if (!portalOpen()) return; // locked: the portal waits for its embers
  game.elapsedBefore = elapsedMs(performance.now());
  if (game.levelIndex + 1 >= LEVELS.length) {
    game.phase = 'won';
    sfx.win();
    const record = { ms: game.elapsedBefore, moves: game.totalMoves };
    const best = loadBest();
    if (!best || record.ms < best.ms) saveBest(record);
    showOverlay(
      'All five mazes lit 🏮',
      `You carried the lantern through every dark hall.\n` +
        `Time ${formatTime(record.ms)} · ${record.moves} moves total.` +
        (best && record.ms >= best.ms ? `\nBest run: ${formatTime(best.ms)}.` : '\nA new best run!'),
      'Walk it again',
    );
  } else {
    game.phase = 'level-done';
    sfx.unlock();
    const next = LEVELS[game.levelIndex + 1];
    showOverlay(
      `${LEVELS[game.levelIndex].name} — cleared`,
      `${game.moves} moves on this level. Ahead: ${next.name}, ` +
        `${next.cols}×${next.rows}, darker and longer.`,
      `Enter ${next.name}`,
    );
  }
  updateHud(performance.now());
}

function walkTo(cell) {
  if (game.phase !== 'playing' || !cell) return;
  const from = game.maze.at(game.player.x, game.player.y);
  const { parent, dist } = bfs(game.maze, from);
  if (!dist.has(cell)) return;
  game.walkQueue = pathTo(parent, cell);
  game.walkTimer = 0;
}

function drainQueue(dt) {
  if (game.walkQueue.length === 0) return;
  game.walkTimer -= dt;
  if (game.walkTimer > 0) return;
  game.walkTimer = 110; // ms per cell while auto-walking
  const next = game.walkQueue.shift();
  const dx = next.x - game.player.x;
  const dy = next.y - game.player.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1 || !tryStep(dx, dy)) {
    game.walkQueue = [];
  }
}

// ---------------------------------------------------------------- render
function cellSize() {
  return Math.min(board.width / game.maze.cols, board.height / game.maze.rows);
}
function origin() {
  const s = cellSize();
  return {
    s,
    ox: (board.width - s * game.maze.cols) / 2,
    oy: (board.height - s * game.maze.rows) / 2,
  };
}

function drawBoard(now) {
  const { s, ox, oy } = origin();
  const { cols, rows, cells } = game.maze;
  ctx.fillStyle = '#0d0a18';
  ctx.fillRect(0, 0, board.width, board.height);

  // Floors: lit cells glow warm, explored cells stay dim, the rest is dark.
  for (const cell of cells) {
    const key = cell.y * cols + cell.x;
    const d = Math.hypot(cell.x - game.player.x, cell.y - game.player.y);
    const px = ox + cell.x * s;
    const py = oy + cell.y * s;
    if (d <= LIGHT_RADIUS) {
      const warm = 1 - d / (LIGHT_RADIUS + 1);
      ctx.fillStyle = `rgb(${58 + warm * 74}, ${44 + warm * 52}, ${30 + warm * 22})`;
      ctx.fillRect(px, py, s, s);
    } else if (game.lit.has(key)) {
      ctx.fillStyle = '#241c33';
      ctx.fillRect(px, py, s, s);
    }
  }

  // Portal: grey and chained until the embers open it, then golden.
  const portalPx = ox + (game.portal.x + 0.5) * s;
  const portalPy = oy + (game.portal.y + 0.5) * s;
  const portalLit = game.lit.has(game.portal.y * cols + game.portal.x);
  if (portalLit || game.phase === 'title') {
    const pulse = 0.75 + 0.25 * Math.sin(now / 320);
    ctx.beginPath();
    ctx.arc(portalPx, portalPy, s * 0.34 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = portalOpen() ? '#ffcf5c' : '#5a5170';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(portalPx, portalPy, s * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = portalOpen() ? '#fff3cf' : '#37304d';
    ctx.fill();
    ctx.font = `${Math.max(11, s * 0.34)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.fillText(portalOpen() ? '✦' : '🔒', portalPx, portalPy - s * 0.46);
  }

  // Embers: little flames waiting at the dead ends.
  for (const ember of game.embers) {
    if (ember.taken) continue;
    const key = ember.cell.y * cols + ember.cell.x;
    if (!game.lit.has(key) && game.phase !== 'title') continue;
    const ex = ox + (ember.cell.x + 0.5) * s;
    const ey = oy + (ember.cell.y + 0.5) * s;
    const flicker = 0.85 + 0.3 * Math.sin(now / 130 + ember.cell.x * 7 + ember.cell.y * 3);
    const glow = ctx.createRadialGradient(ex, ey, 0, ex, ey, s * 0.85);
    glow.addColorStop(0, 'rgba(255,154,60,0.55)');
    glow.addColorStop(1, 'rgba(255,154,60,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(ex - s, ey - s, s * 2, s * 2);
    ctx.beginPath();
    ctx.arc(ex, ey, s * 0.16 * flicker, 0, Math.PI * 2);
    ctx.fillStyle = '#ffb347';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ex, ey - s * 0.05, s * 0.08 * flicker, 0, Math.PI * 2);
    ctx.fillStyle = '#fff0c4';
    ctx.fill();
  }

  // Walls of every explored cell, drawn as glowing stone edges.
  ctx.lineCap = 'round';
  for (const cell of cells) {
    const key = cell.y * cols + cell.x;
    if (!game.lit.has(key) && game.phase !== 'title') continue;
    const d = Math.hypot(cell.x - game.player.x, cell.y - game.player.y);
    const near = Math.max(0, 1 - d / (LIGHT_RADIUS + 2.5));
    ctx.strokeStyle = `rgba(${150 + near * 90}, ${118 + near * 70}, ${196}, ${0.45 + near * 0.55})`;
    ctx.lineWidth = Math.max(2, s * 0.14);
    const px = ox + cell.x * s;
    const py = oy + cell.y * s;
    ctx.beginPath();
    if (cell.walls[0]) { ctx.moveTo(px, py); ctx.lineTo(px + s, py); }
    if (cell.walls[1]) { ctx.moveTo(px + s, py); ctx.lineTo(px + s, py + s); }
    if (cell.walls[2]) { ctx.moveTo(px, py + s); ctx.lineTo(px + s, py + s); }
    if (cell.walls[3]) { ctx.moveTo(px, py); ctx.lineTo(px, py + s); }
    ctx.stroke();
  }

  // The lantern bearer.
  const px = ox + (game.player.x + 0.5) * s;
  const py = oy + (game.player.y + 0.5) * s;
  const halo = ctx.createRadialGradient(px, py, 0, px, py, s * (LIGHT_RADIUS + 0.6));
  halo.addColorStop(0, 'rgba(255,205,110,0.34)');
  halo.addColorStop(0.55, 'rgba(255,180,80,0.13)');
  halo.addColorStop(1, 'rgba(255,180,80,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, board.width, board.height);
  ctx.beginPath();
  ctx.arc(px, py, s * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = '#2c2145';
  ctx.fill();
  ctx.strokeStyle = '#ffcf5c';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = `${Math.max(13, s * 0.52)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🏮', px, py + 1);

  if (game.flash > 0) {
    ctx.fillStyle = `rgba(255,190,90,${game.flash * 0.16})`;
    ctx.fillRect(0, 0, board.width, board.height);
  }
  void rows;
}

function drawMinimap() {
  const { cols, rows, cells } = game.maze;
  const s = Math.min(minimap.width / cols, minimap.height / rows);
  const ox = (minimap.width - s * cols) / 2;
  const oy = (minimap.height - s * rows) / 2;
  mctx.fillStyle = '#0d0a18';
  mctx.fillRect(0, 0, minimap.width, minimap.height);
  for (const cell of cells) {
    const key = cell.y * cols + cell.x;
    if (!game.lit.has(key) && game.phase !== 'title') continue;
    mctx.fillStyle = '#3a2f52';
    mctx.fillRect(ox + cell.x * s, oy + cell.y * s, Math.ceil(s), Math.ceil(s));
  }
  for (const ember of game.embers) {
    if (ember.taken) continue;
    if (!game.lit.has(ember.cell.y * cols + ember.cell.x)) continue;
    mctx.fillStyle = '#ff9a3c';
    mctx.beginPath();
    mctx.arc(ox + (ember.cell.x + 0.5) * s, oy + (ember.cell.y + 0.5) * s, Math.max(2, s * 0.3), 0, Math.PI * 2);
    mctx.fill();
  }
  if (game.lit.has(game.portal.y * cols + game.portal.x) || game.phase === 'title') {
    mctx.fillStyle = portalOpen() ? '#ffcf5c' : '#7a6f96';
    mctx.beginPath();
    mctx.arc(ox + (game.portal.x + 0.5) * s, oy + (game.portal.y + 0.5) * s, Math.max(2.5, s * 0.36), 0, Math.PI * 2);
    mctx.fill();
  }
  mctx.fillStyle = '#fff3cf';
  mctx.beginPath();
  mctx.arc(ox + (game.player.x + 0.5) * s, oy + (game.player.y + 0.5) * s, Math.max(2.5, s * 0.34), 0, Math.PI * 2);
  mctx.fill();
}

function updateHud(now) {
  hud.level.textContent = `${game.levelIndex + 1} / ${LEVELS.length}`;
  const held = embersHeld();
  hud.embers.textContent = Array.from(
    { length: EMBERS_PER_LEVEL },
    (_, i) => (i < held ? '🔥' : '○'),
  ).join(' ');
  hud.moves.textContent = String(game.moves);
  hud.time.textContent = formatTime(elapsedMs(now));
  const best = loadBest();
  hud.best.textContent = best ? formatTime(best.ms) : '—';
}

// ---------------------------------------------------------------- flow
function showOverlay(title, text, buttonLabel) {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  overlayBtn.textContent = buttonLabel;
  overlay.classList.remove('hidden');
}
function hideOverlay() {
  overlay.classList.add('hidden');
}

function beginRun() {
  game.totalMoves = 0;
  game.elapsedBefore = 0;
  startLevel(0);
  game.phase = 'playing';
  game.startedAt = performance.now();
  hideOverlay();
  updateHud(game.startedAt);
}

overlayBtn.addEventListener('click', () => {
  if (game.phase === 'title' || game.phase === 'won') {
    beginRun();
  } else if (game.phase === 'level-done') {
    startLevel(game.levelIndex + 1);
    game.phase = 'playing';
    game.startedAt = performance.now();
    hideOverlay();
  } else if (game.phase === 'paused') {
    resume();
  }
});

function pause() {
  if (game.phase !== 'playing') return;
  game.elapsedBefore = elapsedMs(performance.now());
  game.phase = 'paused';
  document.getElementById('btn-pause').textContent = 'Resume';
  showOverlay('Paused', 'The lantern waits. The dark is patient.', 'Resume');
}
function resume() {
  if (game.phase !== 'paused') return;
  game.phase = 'playing';
  game.startedAt = performance.now();
  document.getElementById('btn-pause').textContent = 'Pause';
  hideOverlay();
}

document.getElementById('btn-pause').addEventListener('click', () => {
  if (game.phase === 'paused') resume();
  else pause();
});
document.getElementById('btn-restart').addEventListener('click', () => {
  if (game.phase === 'title') return;
  const keepElapsed = elapsedMs(performance.now());
  startLevel(game.levelIndex);
  game.elapsedBefore = keepElapsed;
  game.phase = 'playing';
  game.startedAt = performance.now();
  hideOverlay();
});
const soundBtn = document.getElementById('btn-sound');
soundBtn.addEventListener('click', () => {
  game.sound = !game.sound;
  soundBtn.textContent = game.sound ? 'Sound: on' : 'Sound: off';
});

const KEY_DIRS = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
};
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyP') {
    if (game.phase === 'paused') resume();
    else pause();
    return;
  }
  if (event.code === 'KeyM') {
    soundBtn.click();
    return;
  }
  if (event.code === 'KeyR' && game.phase !== 'title') {
    document.getElementById('btn-restart').click();
    return;
  }
  const dir = KEY_DIRS[event.code];
  if (!dir) return;
  event.preventDefault();
  game.walkQueue = [];
  tryStep(dir[0], dir[1]);
});

board.addEventListener('click', (event) => {
  if (game.phase !== 'playing') return;
  const rect = board.getBoundingClientRect();
  const scaleX = board.width / rect.width;
  const scaleY = board.height / rect.height;
  const { s, ox, oy } = origin();
  const cx = Math.floor(((event.clientX - rect.left) * scaleX - ox) / s);
  const cy = Math.floor(((event.clientY - rect.top) * scaleY - oy) / s);
  const cell = game.maze.at(cx, cy);
  // Only walk to ground the lantern has already lit.
  if (cell && game.lit.has(cy * game.maze.cols + cx)) walkTo(cell);
});

// ---------------------------------------------------------------- loop
let lastFrame = performance.now();
function frame(now) {
  const dt = now - lastFrame;
  lastFrame = now;
  if (game.phase === 'playing') {
    drainQueue(dt);
    hud.time.textContent = formatTime(elapsedMs(now));
  }
  if (game.flash > 0) game.flash = Math.max(0, game.flash - dt / 450);
  drawBoard(now);
  drawMinimap();
  requestAnimationFrame(frame);
}

// Staged frames for screenshots: ?shot=title|play|exit|win renders a fixed
// scene (no timer running) so captures are reproducible.
function stageShot(kind) {
  if (kind === 'title') {
    startLevel(0);
    game.phase = 'title';
    showOverlay(
      'Lantern Maze',
      'Carry your lantern through five dark mazes.\n' +
        'Gather 3 embers on each level to unlock the golden portal.\n' +
        'The map fills in as you explore — every run is timed and counted.',
      'Light the lantern',
    );
    return;
  }
  startLevel(kind === 'win' ? LEVELS.length - 1 : 1);
  game.phase = 'playing';
  game.startedAt = performance.now();
  hideOverlay();
  if (kind === 'play') {
    // Stand on the first ember, mid-run, map half-filled.
    const target = game.embers[0].cell;
    const { parent } = bfs(game.maze, game.maze.at(0, 0));
    for (const cell of pathTo(parent, target)) {
      game.player = { x: cell.x, y: cell.y };
      game.moves += 1;
      lightAround();
    }
    collectEmber();
    game.elapsedBefore = 47000;
  } else if (kind === 'exit') {
    for (const ember of game.embers) ember.taken = true;
    const { parent } = bfs(game.maze, game.maze.at(0, 0));
    for (const cell of pathTo(parent, game.portal)) {
      game.player = { x: cell.x, y: cell.y };
      game.moves += 1;
      lightAround();
    }
    game.player = { x: game.portal.x - 1, y: game.portal.y };
    if (game.maze.at(game.player.x, game.player.y).walls[1]) {
      game.player = { x: game.portal.x, y: game.portal.y - 1 };
    }
    lightAround();
    game.elapsedBefore = 96000;
  } else if (kind === 'win') {
    for (const cell of game.maze.cells) game.lit.add(cell.y * game.maze.cols + cell.x);
    for (const ember of game.embers) ember.taken = true;
    game.player = { x: game.portal.x, y: game.portal.y };
    game.moves = 212;
    game.totalMoves = 1048;
    game.elapsedBefore = 754000;
    game.phase = 'won';
    showOverlay(
      'All five mazes lit 🏮',
      'You carried the lantern through every dark hall.\nTime 12:34 · 1048 moves total.',
      'Walk it again',
    );
  }
  game.startedAt = performance.now();
  updateHud(game.startedAt);
}

const shot = new URLSearchParams(location.search).get('shot');
if (shot) {
  stageShot(shot);
} else {
  startLevel(0);
  game.phase = 'title';
  showOverlay(
    'Lantern Maze',
    'Carry your lantern through five dark mazes.\n' +
      'Gather 3 embers on each level to unlock the golden portal.\n' +
      'The map fills in as you explore — every run is timed and counted.',
    'Light the lantern',
  );
}
requestAnimationFrame(frame);
