// 千问大小姐桌宠 · 主进程
//
// 角色素材为千问大小姐形象（帧动画 + 静态图，见 assets/daisj/），
// 功能：拖拽/抛掷/多只碰撞物理、框边吸附、送奶茶、记账、下班拦截、雨天递伞。
// 台词与聊天人设统一为傲娇「千问大小姐」，台词不带称呼，需要时用「你」。
'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, screen, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const { resolveRoot } = require('./lib/approot.cjs');
const APP_ROOT = resolveRoot(__dirname);
// 数据目录：
//   · 开发/便携模式 → 包根 data\（随包迁移）
//   · 安装版（app.isPackaged）→ Electron 默认 %APPDATA%\千问大小姐桌宠
// 账本、设置、聊天历史一律写这里，绝不写进程序安装目录，也不会进开源仓库。
if (!app.isPackaged) app.setPath('userData', path.join(APP_ROOT, 'data'));
// 虚拟显卡环境：禁用硬件加速（保留沙箱与 webSecurity 默认安全隔离）
app.disableHardwareAcceleration();

const LOG_DIR = path.join(app.getPath('userData'), 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
function rlog(tag, msg) {
  try { fs.appendFileSync(path.join(LOG_DIR, 'renderer.log'), new Date().toISOString() + ' [' + tag + '] ' + msg + '\n', 'utf8'); } catch {}
}
let inputLogLines = 0;
function ilog(msg) {
  try {
    if (inputLogLines >= 5000) return;
    inputLogLines++;
    fs.appendFileSync(path.join(LOG_DIR, 'input.log'), new Date().toISOString() + ' ' + msg + '\n', 'utf8');
  } catch {}
}
// 功能事件日志：测试记录与排查都以这份为准（送奶茶/记账/拦截/递伞 各阶段）
function flog(feature, msg) {
  try {
    const line = new Date().toISOString() + ' [' + feature + '] ' + msg;
    fs.appendFileSync(path.join(LOG_DIR, 'features.log'), line + '\n', 'utf8');
    console.log(line);
  } catch {}
}
// 守护：主进程异常写日志并继续运行，绝不弹模态对话框（会被置顶桌宠盖住并阻塞事件循环）
process.on('uncaughtException', (err) => {
  try { fs.appendFileSync(path.join(LOG_DIR, 'main-error.log'), new Date().toISOString() + ' uncaughtException: ' + (err && err.stack || err) + '\n', 'utf8'); } catch {}
});
process.on('unhandledRejection', (reason) => {
  try { fs.appendFileSync(path.join(LOG_DIR, 'main-error.log'), new Date().toISOString() + ' unhandledRejection: ' + (reason && reason.stack || reason) + '\n', 'utf8'); } catch {}
});

const store = require('./lib/store.cjs');
const physics = require('./lib/physics.cjs');
const weatherLib = require('./lib/weather.cjs');
const chatMod = require('./lib/chat.cjs');
const persona = require('./lib/persona.cjs');
const { Ledger } = require('./lib/ledger.cjs');
const { buildGeometry, windowSize } = require('./lib/assets.cjs');
const { DragTracker } = require('./lib/drag.cjs');
const { startNotifyServer } = require('./lib/notify-server.cjs');
const winEdges = require('./lib/windows.cjs');

const ASSETS = path.join(__dirname, 'assets', 'daisj');

// ================= 素材几何 =================
// layout.json 由 tools/measure-assets.cjs 实测生成（包围盒 + manifest 脚底锚点）。
// buildGeometry 把所有素材按「内容高 → 480px」等比归一，并给出统一立足点，
// 保证切动作时人物大小一致、脚底不跳位，帽子和腰上的千问标志不会被拉伸变形。
let GEO = null;
function loadGeometry() {
  const layoutFile = path.join(ASSETS, 'layout.json');
  const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
  GEO = buildGeometry(layout, layout.characterHeightPx);
  flog('assets', `几何就绪 base=${GEO.base.w}x${GEO.base.h} foot=${GEO.foot.x},${GEO.foot.y} ` +
    `图${Object.keys(GEO.images).length}张 动作${Object.keys(GEO.clips).length}段`);
  return GEO;
}

let settings = null;
let settingsFile = '';
let tray = null;
let panel = null;          // 设置窗口
let ledgerWin = null;      // 账本窗口
let entryWin = null;       // 记一笔窗口
let bubbleWin = null;      // 气泡窗口（跟随 1 号宠物）
let overlayWin = null;     // 下班拦截全屏层
let overlayIgnoreMouse = false;  // 镜像：拦截层当前是否鼠标穿透（Electron 无 getter，需自己记）
const pets = [];           // {id, win, st, samples, dragOff, busyUntil, runTarget, saved}
let petSeq = 0;
let lastTick = Date.now();
let lastCollideSay = 0;
let LEDGER = null;

function saveSettings() { store.save(settingsFile, settings); }
function petSize() { return windowSize(GEO, settings.scale || 1); }
function nick() { return '你'; }  // 不再使用「主人」等称呼，也不提供称呼设置

// ================= 台词 =================
const T = (tpl, vars) => persona.fill(tpl, Object.assign({ nick: nick() }, vars || {}));
const pickT = list => T(persona.pick(list));

// ================= 窗口创建 =================
function petWindowOpts(w, h, x, y) {
  return {
    width: w, height: h, x, y,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false, focusable: false, show: !settings.hidden,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'   // 素材 mp3 需与动作帧同时开播，不能等用户手势
    }
  };
}

function createPet() {
  const id = ++petSeq;
  const { w, h } = petSize();
  const area = screen.getPrimaryDisplay().workArea;
  const slot = (id - 1) % 5;
  const x0 = Math.max(area.x + 20, area.x + area.width - 40 - w - slot * (w + 20));
  // 出生点必须与物理地面完全一致（physics 的地面 = workArea.height - 8），
  // 否则开局会有一次几像素的沉降并被当成「落地回弹」，污染甩出测试的日志判定。
  const y0 = area.y + area.height - 8 - h;
  const win = new BrowserWindow(petWindowOpts(w, h, x0, y0));
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.on('console-message', (e, level, message, line, sourceId) => rlog('pet' + id + ':console', level + ' ' + message + ' @' + sourceId + ':' + line));
  win.webContents.on('did-fail-load', (e, code, desc, url) => rlog('pet' + id + ':fail-load', code + ' ' + desc + ' ' + url));
  win.webContents.on('preload-error', (e, p, err) => rlog('pet' + id + ':preload-error', p + ' ' + (err && err.message)));
  win.webContents.on('did-finish-load', () => {
    // 页面就绪后下发几何与音量（渲染层收到 geometry 才开始绘制循环）
    sendToPet(findPet(id), 'pet:geometry', { images: GEO.images, clips: GEO.clips, base: GEO.base, foot: GEO.foot, charHeight: GEO.charHeight, scale: settings.scale || 1 });
    sendToPet(findPet(id), 'pet:volume', settings.volume);
  });
  win.loadFile(path.join(__dirname, 'pet.html'), { query: { id: String(id) } });
  const b0 = win.getBounds();
  const st = { id, x: b0.x, y: b0.y, w: b0.width, h: b0.height, vx: 0, vy: 0, dragging: false, grounded: true };
  const p = { id, win, st, samples: [], dragOff: { x: b0.width / 2, y: b0.height / 2 }, busyUntil: 0, busyToken: 0, runTarget: null, saved: null, lastAction: null, lastFlip: false,
    idleMode: 'idle', idleNext: Date.now() + 15000 + id * 4000, lastInteract: Date.now() };
  pets.push(p);
  return id;
}

function findPet(id) { return pets.find(q => q.id === id); }
function primaryPet() { return pets[0] || null; }

function removePet() {
  const p = pets.pop();
  if (p && !p.win.isDestroyed()) p.win.close();
}

function setPetCount(n) {
  n = Math.max(1, Math.min(6, n | 0));
  while (pets.length < n) createPet();
  while (pets.length > n) removePet();
  settings.petCount = pets.length;
  refreshTray();
}

function applyScale() {
  const { w, h } = petSize();
  for (const p of pets) {
    if (p.win.isDestroyed()) continue;
    // Windows 上 resizable:false 的窗口 setSize 不生效：临时放开→设尺寸→恢复锁定
    p.win.setResizable(true);
    p.win.setSize(w, h);
    p.win.setResizable(false);
    // st.w/h 必须保存「窗口真实 DPI 尺寸」（= getBounds 读回值），而非请求的逻辑尺寸 w/h。
    // fractional DPI（1.75）下请求 486 系统可能给 488，若 st 记 486，物理循环每帧 setBounds
    // 会把窗口按 486 重钉、系统又圆回 488，形成反复 resize 抖动。读回真实值即可稳定。
    const b1 = p.win.getBounds();
    p.st.w = clampInt(b1.width); p.st.h = clampInt(b1.height);
    sanitizePet(p.st, p.st.w, p.st.h);
    const area = screen.getPrimaryDisplay().workArea;
    p.st.x = Math.min(Math.max(p.st.x, area.x), area.x + area.width - p.st.w);
    p.st.y = area.y + area.height - 8 - p.st.h;
    p.st.x = clampInt(p.st.x); p.st.y = clampInt(p.st.y);
    p.win.setBounds({ x: p.st.x, y: p.st.y, width: p.st.w, height: p.st.h });
    // 缩放同样只改窗口尺寸：渲染层内部按同一系数等比绘制，素材不会被拉伸
    sendToPet(p, 'pet:scale', settings.scale || 1);
  }
  logEnv();
}

/** 有限数校验：任何 NaN/Infinity 立即复位，防止 setPosition 转换失败 */
function sanitizePet(st, fallbackW, fallbackH) {
  const W = Number.isFinite(st.w) && st.w > 0 ? st.w : (fallbackW || GEO.base.w);
  const H = Number.isFinite(st.h) && st.h > 0 ? st.h : (fallbackH || GEO.base.h);
  st.w = Math.round(W); st.h = Math.round(H);
  if (!Number.isFinite(st.x)) st.x = 80;
  if (!Number.isFinite(st.y)) st.y = 80;
  if (!Number.isFinite(st.vx)) st.vx = 0;
  if (!Number.isFinite(st.vy)) st.vy = 0;
  st.x = clampInt(st.x); st.y = clampInt(st.y);
}
function clampInt(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-100000, Math.min(100000, Math.round(v)));
}

/**
 * 统一的位置写入：用 setBounds 同时钉住权威宽高，而非只 setPosition。
 * fractional DPI（1.75）下对透明窗口反复 setPosition 会让尺寸逐帧累积膨胀，
 * 所有「移动宠物窗口」的地方都必须走这里，避免人物越拖越大、最终移出屏幕。
 */
function placePet(p, x, y) {
  if (!p || p.win.isDestroyed()) return;
  const nx = clampInt(x), ny = clampInt(y);
  const w = clampInt(p.st.w), h = clampInt(p.st.h);
  p.win.setBounds({ x: nx, y: ny, width: w, height: h });
}

function sendToPet(p, channel, payload) {
  if (!p || p.win.isDestroyed()) return;
  p.win.webContents.send(channel, payload);
}
function broadcast(channel, payload) {
  for (const p of pets) sendToPet(p, channel, payload);
}

/**
 * 让某只大小姐做一个动作。
 * @param {object} p 宠物
 * @param {object} m {action|pose, loop, holdLast, flip, breath, audio, ms}
 *   ms>0 表示 ms 后自动回待机（送奶茶/记账/递伞这类一次性动作）
 */
let actSeq = 0;
function act(p, m) {
  if (!p) return;
  sendToPet(p, 'pet:action', m);
  if (m.ms && m.ms > 0) {
    // 令牌机制：只有「仍是本次动作的持有者」才回待机。
    // 否则连续动作时，前一个定时器会把后一个的 busyUntil 清零，导致人物永久停在某个姿势。
    const token = ++actSeq;
    p.busyToken = token;
    p.busyUntil = Date.now() + m.ms;
    const done = () => {
      if (p.busyToken !== token) return;      // 已被新动作/拦截/拖动覆盖
      p.busyToken = 0; p.busyUntil = 0; p.actPending = null;
      if (!block.active) backToIdle(p);
    };
    if (p.actTimer) clearTimeout(p.actTimer);
    p.actTimer = setTimeout(done, m.ms);
    p.actPending = (m.action && m.action !== 'idle') ? { token, ms: m.ms, action: m.action, done } : null;
  }
}
/** 渲染层报告「动作帧已加载、真正开始播放」：从这一刻重新计时，避免首次加载耗时把动作提前切回待机 */
function onClipStart(p, action) {
  const a = p && p.actPending;
  if (!a || a.action !== action || p.busyToken !== a.token) return;
  if (p.actTimer) clearTimeout(p.actTimer);
  p.busyUntil = Date.now() + a.ms;
  p.actTimer = setTimeout(a.done, a.ms);
  p.actPending = null;
}
/** 作废某只宠物身上所有待触发的「回待机」定时器（进入拦截、开始拖动时用） */
function cancelActTimer(p) {
  if (!p) return;
  p.busyToken = -1;
  p.busyUntil = 0;
}
function actAll(m) { for (const p of pets) act(p, m); }

function backToIdle(p) {
  const q = p || primaryPet();
  if (!q) return;
  sendToPet(q, 'pet:action', idleMsg(q.idleMode));
}

// ================= 自己待着的待机状态 =================
// 用户没跟她玩的时候，她会在几种待机状态之间自己切换：
//   idle         站着轻轻呼吸（甲方原图）
//   idle_fan     一手拎挎包、一手慢悠悠扇扇子（悠闲大小姐）
//   idle_holdtea 捧着自己的奶茶发呆（不跟用户互动）
//   idle_sip     捧着奶茶时偶尔吸一口，喝完回到 idle_holdtea
// 按场景调整概率：刚送过奶茶 → 她也给自己留了一杯，多捧奶茶、喝奶茶；
// 天热（≥26℃）→ 多扇扇子；下午茶时间 14~17 点 → 奶茶多一些。
// 用户一互动（点、拖、记账、各功能）就回到普通站姿，安静 20 秒后再继续自己玩。
const IDLE_FAST = process.env.DAISJ_IDLE_FAST === '1';      // 仅测试用：加快待机切换
const IDLE_QUIET_MS = IDLE_FAST ? 3000 : 20000;
let lastTempC = null;

function idleMsg(mode) {
  if (mode === 'idle_fan' || mode === 'idle_holdtea') return { action: mode, loop: true };
  return { action: 'idle', breath: true };
}
function markInteract(p) {
  if (!p) return;
  p.lastInteract = Date.now();
  p.idleMode = 'idle';
  p.idleNext = Date.now() + IDLE_QUIET_MS;
}
function idleScene(now) {
  const h = new Date(now).getHours();
  if (teaUntil > now) return 'tea';
  if (lastTempC !== null && lastTempC >= 26) return 'hot';
  if (h >= 14 && h < 17) return 'afternoon';
  return 'normal';
}
function weightedPick(w) {
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(w)) { if ((r -= v) < 0) return k; }
  return Object.keys(w)[0];
}
function petIsFree(p, now) {
  return p && !p.win.isDestroyed() && !settings.hidden && !p.st.dragging && !p.runTarget &&
    p.st.grounded && p.busyUntil <= now && !(block.active && p.id === block.petId) &&
    (now - p.lastInteract) >= IDLE_QUIET_MS;
}
function idleTick() {
  const now = Date.now();
  for (const p of pets) {
    if (p.st.perched) continue;
    if (!petIsFree(p, now) || now < p.idleNext) continue;
    const scene = idleScene(now);
    // 捧着奶茶时，有一半机会先吸一口再说
    if (p.idleMode === 'idle_holdtea' && Math.random() < (scene === 'tea' ? 0.7 : 0.5)) {
      const clip = GEO.clips.idle_sip;
      const ms = Math.round((clip.frames / clip.fps) * 1000);
      flog('idle', `#${p.id} 吸一口奶茶（场景=${scene}）`);
      act(p, { action: 'idle_sip', loop: false, holdLast: true, ms: ms + 300 });   // 播完 act 定时器回 idle_holdtea
      p.idleNext = now + ms + (IDLE_FAST ? 2000 : 8000 + Math.random() * 8000);
      continue;
    }
    const W = {
      tea:       { idle: 10, idle_fan: 15, idle_holdtea: 75 },
      hot:       { idle: 25, idle_fan: 55, idle_holdtea: 20 },
      afternoon: { idle: 30, idle_fan: 25, idle_holdtea: 45 },
      normal:    { idle: 40, idle_fan: 35, idle_holdtea: 25 }
    }[scene];
    let next = weightedPick(W);
    if (next === p.idleMode) next = weightedPick(W);          // 尽量换个花样
    p.idleMode = next;
    flog('idle', `#${p.id} 自己待着 → ${next}（场景=${scene}）`);
    sendToPet(p, 'pet:action', idleMsg(next));
    p.idleNext = now + (IDLE_FAST ? 7000 : 25000 + Math.random() * 20000);
  }
}
async function refreshTemp() {
  try {
    const j = await fetchForecast(settings.city);
    const t = Number(j && j.current_condition && j.current_condition[0] && j.current_condition[0].temp_C);
    if (Number.isFinite(t)) { lastTempC = t; flog('idle', `当前气温 ${t}℃（${settings.city}）`); }
  } catch (e) { flog('idle', '气温获取失败：' + (e && e.message || e)); }
}

function logEnv() {
  try {
    const d = screen.getPrimaryDisplay();
    const lines = [new Date().toISOString() + ' display bounds=' + JSON.stringify(d.bounds) + ' workArea=' + JSON.stringify(d.workArea) + ' scaleFactor=' + d.scaleFactor];
    for (const p of pets) { if (!p.win.isDestroyed()) lines.push('  pet#' + p.id + ' bounds=' + JSON.stringify(p.win.getBounds())); }
    if (overlayWin && !overlayWin.isDestroyed()) lines.push('  overlay bounds=' + JSON.stringify(overlayWin.getBounds()));
    fs.appendFileSync(path.join(LOG_DIR, 'env.log'), lines.join('\n') + '\n', 'utf8');
    fs.writeFileSync(path.join(LOG_DIR, 'env-live.log'), lines.join('\n') + '\n', 'utf8');
  } catch {}
}

function resetPositions() {
  const area = screen.getPrimaryDisplay().workArea;
  pets.forEach((p, i) => {
    // 用窗口真实尺寸 st.w/st.h（fractional DPI 下与 petSize() 逻辑值可能差几像素），
    // 保证复位后正好落在 physics 地面线上，不会再沉降或触发一次虚假回弹。
    const w = clampInt(p.st.w), h = clampInt(p.st.h);
    const x = Math.max(area.x + 20, area.x + area.width - 40 - w - i * (w + 24));
    const y = area.y + area.height - 8 - h;
    p.st.x = clampInt(x); p.st.y = clampInt(y); p.st.vx = 0; p.st.vy = 0; p.st.grounded = true; p.st.perched = false; p.st.perchWinId = null;
    p.runTarget = null;
    placePet(p, p.st.x, p.st.y);
  });
  logEnv();
}

// ================= 气泡 =================
// 独立置顶小窗口，跟随 1 号大小姐头顶显示。文字里已含称呼，由 persona 统一填充。
let bubbleHideTimer = null;
let bubbleSize = { w: 240, h: 60 };
let bubblePending = null;
let lastBubble = null;      // 最近一次气泡内容（测试与排查用）

function ensureBubble() {
  if (bubbleWin && !bubbleWin.isDestroyed()) return bubbleWin;
  bubbleWin = new BrowserWindow({
    width: 260, height: 80, show: false, frame: false, transparent: true,
    alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, focusable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  bubbleWin.setAlwaysOnTop(true, 'screen-saver');
  bubbleWin.setIgnoreMouseEvents(true);   // 气泡绝不挡点击
  bubbleWin.loadFile(path.join(__dirname, 'bubble.html'), { query: { w: 'bubble' } });
  return bubbleWin;
}

/**
 * 显示气泡。
 * @param {string} text 台词（已填充称呼）
 * @param {number} ms 显示毫秒；0=常驻直到 hideBubble
 */
function say(text, ms) {
  const t = String(text == null ? '' : text);
  if (!t) return;
  lastBubble = { text: t, at: Date.now(), ms: Number.isFinite(ms) ? ms : 4200 };
  const w = ensureBubble();
  const dur = Number.isFinite(ms) ? ms : 4200;
  flog('bubble', t);
  const push = () => {
    if (!w || w.isDestroyed()) return;
    w.webContents.send('bubble:show', { text: t, ms: dur });
    if (!w.isVisible()) w.showInactive();
    placeBubble();
    if (bubbleHideTimer) clearTimeout(bubbleHideTimer);
    if (dur > 0) bubbleHideTimer = setTimeout(() => { if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.hide(); }, dur + 260);
  };
  if (w.webContents.isLoading()) bubblePending = push;
  else push();
}
function hideBubble() {
  if (bubbleHideTimer) { clearTimeout(bubbleHideTimer); bubbleHideTimer = null; }
  if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.hide();
}
/** 气泡贴到 1 号大小姐头顶，并夹取在工作区内 */
function placeBubble() {
  if (!bubbleWin || bubbleWin.isDestroyed()) return;
  const p = primaryPet();
  if (!p || p.win.isDestroyed()) return;
  const area = screen.getPrimaryDisplay().workArea;
  const bw = bubbleSize.w, bh = bubbleSize.h;
  const footAbsX = p.st.x + GEO.foot.x * (settings.scale || 1);
  let x = Math.round(footAbsX - bw / 2);
  let y = Math.round(p.st.y - bh + 16);            // 略压窗口顶部，视觉上贴着头
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - bw - 4));
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - bh - 4));
  bubbleWin.setBounds({ x, y, width: bw, height: bh });
}

// ================= 送奶茶 =================
// 每隔 settings.milkteaMinutes 触发：idle_to_milktea 动作 + milktea.mp3 + 气泡，停几秒回待机。
let milkteaTimer = null;
let milkteaRunning = false;
let teaUntil = 0;          // 送过奶茶后 20 分钟内，她自己也捧着一杯

function scheduleMilktea() {
  if (milkteaTimer) { clearTimeout(milkteaTimer); milkteaTimer = null; }
  const mins = settings.milkteaMinutes || 60;
  milkteaTimer = setTimeout(() => {
    doMilktea('timer');
    scheduleMilktea();     // 触发后重新计时，改间隔后下一轮生效
  }, Math.max(10000, mins * 60000));
  flog('milktea', `定时器已排：${mins} 分钟后`);
}

function doMilktea(reason) {
  if (milkteaRunning) { flog('milktea', '跳过：上一次仍在播放'); return false; }
  if (block.active) { flog('milktea', '跳过：下班拦截中'); return false; }
  milkteaRunning = true;
  const clip = GEO.clips.idle_to_milktea;
  // 动作时长 = 帧数 / 帧率；台词音频与首帧同时开始（素材说明：口型对得上）
  const ms = Math.round((clip.frames / clip.fps) * 1000);
  const holdMs = 3000;
  const p = primaryPet();
  flog('milktea', `触发（${reason}）：播 idle_to_milktea ${ms}ms + milktea.mp3，定格 ${holdMs}ms 后回待机`);
  markInteract(p);
  teaUntil = Date.now() + 20 * 60000;
  act(p, { action: 'idle_to_milktea', loop: false, holdLast: true, audio: 'milktea', ms: ms + holdMs });
  say(T(persona.pick(persona.MILKTEA_LINES)), ms + holdMs);
  setTimeout(() => { milkteaRunning = false; }, ms + holdMs + 200);
  return true;
}

// ================= 下班拦截 =================
// 到点：run_loop 小跑到屏幕正中（往左跑水平翻转）→ overtime_block + overtime.mp3
// → 气泡「不许加班了！」→ 停在「大」字姿势 → 铺全屏透明层挡住所有点击。
// 期间用户试图绕开她操作其它区域，大小姐会气鼓鼓抱怨；点她一下 / Esc / 超时才放行。
const block = { active: false, petId: null, savedPos: null, timer: null, startedAt: 0, releasing: false, nudgeCount: 0, lastNudgeAt: 0 };
const BLOCK_NUDGE_LINES = [
  '喂！不许绕开本小姐继续加班！',
  '说了下班就是下班，点屏幕也没用！',
  '还想偷偷干活？本小姐就挡在这里不让开！',
  '哼，再硬点本小姐可要生气了，先来点我一下认错！',
  '工作明天再做啦，现在立刻给本小姐休息！',
  '真不听话！点我一下才考虑放过你哦。'
];
const RUN_SPEED = 260;      // px/s，小跑速度
const RUN_ARRIVE_PX = 6;    // 到达判定

let offWorkLastFireDate = '';   // 每天只自动触发一次

function parseHHmm(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  return { h: Number(m[1]), mi: Number(m[2]) };
}

/** 每秒检查一次是否到了下班/查天气的时刻（按当天日期去重，不重复触发），到点立即反应 */
function startClock() {
  setInterval(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');

    // 下班拦截
    if (hhmm === settings.offWorkTime && offWorkLastFireDate !== today + '|off') {
      offWorkLastFireDate = today + '|off';
      startBlock('schedule');
    }
    // 雨天递伞
    if (settings.rainEnabled && hhmm === settings.rainTime && offWorkLastFireDate !== today + '|rain') {
      offWorkLastFireDate = today + '|rain';
      checkRainTomorrow('schedule');
    }
  }, 1000);
  flog('clock', `定时检查启动：下班=${settings.offWorkTime} 递伞=${settings.rainEnabled ? settings.rainTime : '关'}`);
}

function startBlock(reason) {
  const p = primaryPet();
  if (!p || p.win.isDestroyed()) { flog('block', '触发失败：没有可用桌宠'); return false; }
  if (block.active) { flog('block', '已在拦截中，忽略重复触发'); return true; }

  const area = screen.getPrimaryDisplay().workArea;
  const scale = settings.scale || 1;
  // 记录原位，放行后回到这里
  markInteract(p);
  block.savedPos = { x: p.st.x, y: p.st.y };
  block.petId = p.id;
  block.active = true;
  block.startedAt = Date.now();
  block.releasing = false;
  block.nudgeCount = 0;
  block.lastNudgeAt = 0;

  // 目标：挡在用户「当前窗口」的正中间（找不到窗口时退回屏幕正中）
  const fw = frontWindowRect(area);
  const cx = fw ? fw.x + fw.w / 2 : area.x + area.width / 2;
  const cy = fw ? fw.y + fw.h / 2 : area.y + area.height / 2;
  const targetX = clampInt(Math.max(area.x, Math.min(area.x + area.width - p.st.w, cx - GEO.foot.x * scale)));
  const targetY = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, cy - p.st.h / 2)));
  flog('block', fw ? `当前窗口：${fw.owner || '?'} (${fw.x},${fw.y},${fw.w}x${fw.h})` : '没取到当前窗口，退回屏幕正中');

  flog('block', `触发（${reason}）：从 (${Math.round(p.st.x)},${Math.round(p.st.y)}) 小跑到 (${targetX},${targetY})，真的挡住=${!!settings.blockReal}`);

  // 停掉其它一次性动作（含待触发的回待机），交给跑动状态机
  cancelActTimer(p);
  p.st.perched = false;
  p.st.vx = 0; p.st.vy = 0;
  p.runTarget = { x: targetX, y: targetY };
  // 拦截要果断：最多约 0.8 秒跑到位（路远就跑快些）
  const dist = Math.hypot(targetX - p.st.x, targetY - p.st.y);
  p.runSpeed = Math.max(RUN_SPEED, dist / BLOCK_RUN_MAX_S);
  // 往左跑要水平翻转（素材本身朝右）；语音和后面的拦截动作按同一时间轴播放
  const goLeft = targetX < p.st.x;
  act(p, { action: 'run_loop', loop: true, flip: goLeft, audio: 'overtime', audioOffset: BLOCK_AUDIO_OFFSET });
  say(T(persona.pick(persona.BLOCK_LINES)), 0);      // 气泡和语音同时出现，常驻直到放行
  // 一触发就铺拦截层，不等跑到位，避免这一两秒里还能继续操作
  showOverlay();

  // 保险：超时自动解除
  const timeoutMs = Math.max(1, settings.blockTimeoutMin || 10) * 60000;
  if (block.timer) clearTimeout(block.timer);
  block.timer = setTimeout(() => releaseBlock('timeout'), timeoutMs);
  return true;
}

/** 取用户当前（最前面）的普通窗口；太小的忽略。返回屏幕坐标（与 Electron 一致） */
function frontWindowRect(area) {
  try {
    const sf = screen.getPrimaryDisplay().scaleFactor;
    const wins = winEdges.getVisibleWindows(sf);
    for (const w of wins) {
      if (!w || !(w.w >= 200 && w.h >= 150)) continue;
      // 只认和工作区有交集的窗口
      if (w.x + w.w < area.x + 40 || w.x > area.x + area.width - 40 || w.y + w.h < area.y + 40 || w.y > area.y + area.height - 40) continue;
      return w;
    }
  } catch (e) { flog('block', '取当前窗口失败：' + (e && e.message || e)); }
  return null;
}

// 拦截节奏：overtime.mp3 与 overtime_block 动作来自同一段视频，时间轴一致（12fps，第 24 帧≈2.0 秒）。
// 语音前 3.1 秒是静音（原来的「主人」已去掉），约 3.3 秒起是「不许加班啦！」。
// 一开跑就从 1.05 秒处放语音，约 0.75 秒内跑到位，到位立刻从第 24 帧播拦截动作，
// 这样语音和嘴型基本同步（不要为了早点出声把语音起点往后挪，否则声音会比嘴先到）。
const BLOCK_AUDIO_OFFSET = 1.05;
const BLOCK_RUN_MAX_S = 0.75;
const BLOCK_START_FRAME = 24;
// 拦截中被硬点、重喊一遍时：动作和语音一起从张手前开始
const NUDGE_START_FRAME = 20;
const NUDGE_AUDIO_OFFSET = 2.0;  // 第 20 帧≈1.67 秒，语音从 2.0 秒起，与动作基本同步
function blockClipMs(startFrame) {
  const clip = GEO.clips.overtime_block;
  return Math.round(((clip.frames - startFrame) / clip.fps) * 1000);
}

/** 跑动到位 → 播放拦截动作 + 立即铺层 */
function arriveBlock() {
  const p = findPet(block.petId);
  if (!p || !block.active || p.runTarget) return;
  const ms = blockClipMs(BLOCK_START_FRAME);
  flog('block', `到位：立刻从第 ${BLOCK_START_FRAME} 帧播 overtime_block（${ms}ms，语音已在跑动时开始），同时铺拦截层，随后停在「大」字姿势`);
  act(p, { action: 'overtime_block', loop: false, holdLast: true, startFrame: BLOCK_START_FRAME });
  // 到位即铺拦截层（与 overtime_block 动作同时），堵住「动画播放期间还能点击」的空档
  showOverlay();
  flog('block', settings.blockReal ? '拦截层已铺：屏幕点击被接管' : '「真的挡住」已关闭：只播动画不挡点击');
  // 动作播完定格 block_pose（与 overtime_block 末帧一致），保持「大」字姿势
  setTimeout(() => {
    if (!block.active) return;
    act(p, { pose: 'block_pose', breath: false });
  }, ms + 120);
}

/**
 * 按 settings.blockReal 设置拦截层是否鼠标穿透，并同步镜像变量。
 * Electron 的 setIgnoreMouseEvents 没有对应 getter，测试与状态查询都依赖 overlayIgnoreMouse。
 * blockReal=true → 不穿透（吃掉点击，真的挡住）；false → 穿透（只播动画）。
 */
function applyOverlayIgnore() {
  overlayIgnoreMouse = !settings.blockReal;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.setIgnoreMouseEvents(overlayIgnoreMouse);
}

function showOverlay() {
  const d = screen.getPrimaryDisplay();
  if (!overlayWin || overlayWin.isDestroyed()) {    overlayWin = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      resizable: false, hasShadow: false, focusable: true, show: false,
      fullscreen: false,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
    });
    overlayWin.setAlwaysOnTop(true, 'screen-saver', 0);
    overlayWin.loadFile(path.join(__dirname, 'overlay.html'), { query: { w: 'overlay' } });
  }
  overlayWin.setBounds({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height });
  // 「真的挡住」= 接收鼠标事件（整层吃掉点击）；关闭 = 完全穿透，只留动画
  applyOverlayIgnore();
  overlayWin.showInactive();
  // 大小姐必须浮在拦截层之上，否则点不到她、无法放行
  // macOS 用 relativeLevel 明确分层（拦截层 0 < 桌宠 2 < 气泡 3），Windows 再 moveTop 兜底
  for (const q of pets) {
    if (!q.win.isDestroyed()) { q.win.setAlwaysOnTop(false); q.win.setAlwaysOnTop(true, 'screen-saver', 2); try { q.win.moveTop(); } catch {} }
  }
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.setAlwaysOnTop(false); bubbleWin.setAlwaysOnTop(true, 'screen-saver', 3); try { bubbleWin.moveTop(); } catch {} }
  registerEscShortcut();
  logEnv();
}

function hideOverlay() {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
  unregisterEscShortcut();
  // 放行后把桌宠和气泡恢复成平时的置顶层级。
  // 拦截时为了浮在拦截层上把它们抬高了一档，若不恢复，macOS 的右键菜单会被桌宠挡在身后。
  for (const q of pets) {
    if (!q.win.isDestroyed()) { q.win.setAlwaysOnTop(false); q.win.setAlwaysOnTop(true, 'screen-saver'); }
  }
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.setAlwaysOnTop(false); bubbleWin.setAlwaysOnTop(true, 'screen-saver'); }
}

function registerEscShortcut() {
  try {
    // overlay 页面自身也监听 Esc；这里再加全局快捷键兜底（拦截层没拿到焦点时也能解除）
    if (!globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => releaseBlock('esc-global'));
  } catch (e) { flog('block', 'Esc 全局快捷键注册失败：' + e.message); }
}
function unregisterEscShortcut() {
  try { if (globalShortcut.isRegistered('Escape')) globalShortcut.unregister('Escape'); } catch {}
}

/**
 * 放行：气泡「哼，就这一次哦」→ 拦截层消失 → 回到原位。
 * @param {string} reason click|esc|esc-global|timeout|manual
 */
function releaseBlock(reason, opts) {
  if (!block.active || block.releasing) return false;
  block.releasing = true;
  const keepPos = !!(opts && opts.keepPos);
  const p = findPet(block.petId);
  flog('block', `放行（${reason}）：撤下拦截层${keepPos ? '（随手拖开）' : '，回到原位'}`);
  if (block.timer) { clearTimeout(block.timer); block.timer = null; }
  hideOverlay();
  hideBubble();
  if (p && !p.win.isDestroyed()) {
    markInteract(p);
    if (!keepPos) act(p, { pose: 'idle', breath: true });
    say(T(persona.pick(persona.BLOCK_RELEASE_LINES)), 3600);
    const back = block.savedPos;
    if (back && !keepPos) {
      p.runTarget = null;
      p.st.vx = 0; p.st.vy = 0;
      p.st.x = clampInt(back.x); p.st.y = clampInt(back.y);
      placePet(p, p.st.x, p.st.y);
    }
  }
  block.active = false;
  block.savedPos = null;
  block.petId = null;
  setTimeout(() => { block.releasing = false; }, 400);
  logEnv();
  return true;
}

function onOverlayNudge() {
  if (!block.active || block.releasing) return;
  const now = Date.now();
  if (now - block.lastNudgeAt < 1600) return;
  block.lastNudgeAt = now;
  block.nudgeCount = (block.nudgeCount || 0) + 1;
  const p = findPet(block.petId);
  const line = T(BLOCK_NUDGE_LINES[(block.nudgeCount - 1) % BLOCK_NUDGE_LINES.length]);
  flog('block', `用户不听话试图操作屏幕（第 ${block.nudgeCount} 次）→ 抱怨：${line}`);
  say(line, 0);
  if (p && !p.win.isDestroyed() && (block.nudgeCount % 3 === 0)) {
    const ms = blockClipMs(NUDGE_START_FRAME);
    act(p, { action: 'overtime_block', loop: false, holdLast: true, audio: 'overtime', startFrame: NUDGE_START_FRAME, audioOffset: NUDGE_AUDIO_OFFSET });
    setTimeout(() => { if (block.active) act(p, { pose: 'block_pose', breath: false }); }, ms + 120);
  }
}

// ================= 本机联动（千问工作助理 / 任务提醒） =================
// 别的程序（千问工作助理、Codex、Claude Code、脚本……）调用本机 http://127.0.0.1:18620：
//   /status          → 返回运行状态与今日账本统计
//   /bookkeeping     → 联动记账（落库 + 掏小本子动作 + 语音吐槽）
//   /ledger/summary  → 返回今日/本月合计与最近 10 笔明细
//   /milktea         → 送奶茶
//   /umbrella        → 查天气/递伞（force=1 时直接递伞）
//   /overtime        → 下班大字拦截
//   /release         → 解除下班拦截
//   /say             → 冒泡说一句话
//   /done / /help    → 任务完成欢呼 / 卡住求助
const taskAlert = { pending: null, timer: null };

async function onTaskNotify(n) {
  const p = primaryPet();
  if (n.type === 'status') {
    return {
      running: true,
      version: app.getVersion(),
      nick: nick(),
      city: settings.city,
      blockActive: !!block.active,
      todayTotal: LEDGER ? LEDGER.todayTotal() : 0,
      todayCount: LEDGER ? LEDGER.todayCount() : 0,
      monthTotal: LEDGER ? LEDGER.monthTotal() : 0
    };
  }
  if (n.type === 'ledger_summary') {
    return {
      today: LEDGER.todayTotal(),
      month: LEDGER.monthTotal(),
      todayCount: LEDGER.todayCount(),
      recent: LEDGER.list().slice(0, 10)
    };
  }
  if (!p) return { ok: false, error: '没有可用桌宠' };
  if (settings.hidden && n.type !== 'release') {
    for (const q of pets) if (!q.win.isDestroyed()) q.win.showInactive();
  }

  if (n.type === 'bookkeeping') {
    const rawText = n.text || [n.item, n.amount].filter(Boolean).join(' ');
    flog('link', `收到外部记账联动 from=${n.from || '千问'} text=${rawText}`);
    return addExpense(rawText);
  }
  if (n.type === 'milktea') {
    flog('link', `收到外部送奶茶联动 from=${n.from || '千问'}`);
    return { ok: doMilktea('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'umbrella') {
    flog('link', `收到外部递伞联动 from=${n.from || '千问'} force=${!!n.force} desc=${n.desc || ''}`);
    if (n.force) {
      doUmbrella({ rain: { descZh: n.desc || '有雨' } });
      return { ok: true, rainy: true, forced: true };
    }
    return await checkRainTomorrow('external:' + (n.from || 'qwen'), false);
  }
  if (n.type === 'overtime') {
    flog('link', `收到外部下班拦截联动 from=${n.from || '千问'}`);
    return { ok: startBlock('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'release') {
    flog('link', `收到外部解除拦截联动 from=${n.from || '千问'}`);
    return { ok: releaseBlock('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'open_ledger') {
    flog('link', '收到外部请求：打开账本窗口');
    ensureLedgerWin();
    return { ok: true };
  }
  if (n.type === 'say') {
    const line = n.text || T('哼，叫本小姐干嘛？');
    flog('link', `收到外部说话联动 from=${n.from || '千问'} text=${line}`);
    markInteract(p);
    say(line, 5000);
    return { ok: true, text: line };
  }

  flog('task', `收到${n.type === 'done' ? '完成' : '求助'}通知 from=${n.from || '未知'} text=${n.text || ''}`);
  if (taskAlert.timer) clearTimeout(taskAlert.timer);
  taskAlert.pending = { type: n.type, from: n.from, text: n.text, repeats: 0 };
  playTaskAlert();
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: n.type === 'done' ? '千问大小姐：任务做完了' : '千问大小姐：需要你帮忙',
        body: (n.from ? n.from + '：' : '') + (n.text || (n.type === 'done' ? '快来看看吧' : '快来看一下吧')),
        silent: true
      }).show();
    }
  } catch {}
  return { ok: true };
}

function playTaskAlert() {
  const a = taskAlert.pending;
  const p = primaryPet();
  if (!a || !p) return;
  const isDone = a.type === 'done';
  const line = T(isDone ? persona.TASK_DONE_LINE : persona.TASK_HELP_LINE);
  const detail = [a.from, a.text].filter(Boolean).join('：');
  const clipName = isDone ? 'task_done' : 'task_help';
  const clip = GEO.clips[clipName];
  if (!block.active) {
    markInteract(p);
    if (clip) {
      const ms = Math.round((clip.frames / clip.fps) * 1000);
      act(p, { action: clipName, loop: false, holdLast: false, audio: a.repeats === 0 ? clipName : undefined, ms: ms + 200 });
    }
  }
  say(line + (detail ? `（${detail}）` : ''), 12000);
  const gap = isDone ? 60000 : 30000;
  if (a.repeats < 3) {
    taskAlert.timer = setTimeout(() => {
      if (taskAlert.pending !== a) return;
      a.repeats++;
      flog('task', `用户还没来看，第 ${a.repeats} 次再提醒`);
      playTaskAlert();
    }, gap);
  }
}

/** 用户点她 = 看到提醒了 */
function ackTaskAlert() {
  const a = taskAlert.pending;
  if (!a) return false;
  taskAlert.pending = null;
  if (taskAlert.timer) { clearTimeout(taskAlert.timer); taskAlert.timer = null; }
  flog('task', '用户点了她，提醒已读');
  say(T(a.type === 'done' ? '哼，看完记得夸本小姐。' : '你终于来了……快帮帮忙嘛。'), 3600);
  return true;
}

// ================= 下雨递伞 =================
// 每天 settings.rainTime（默认 17:30）查一次明天的天气；明天有雨 →
// umbrella 动作 + umbrella.mp3 + 气泡「明天有雨，记得带伞哦」。
let rainLastDate = '';
let rainRunning = false;

async function fetchForecast(city) {
  const res = await fetch('https://wttr.in/' + encodeURIComponent(city) + '?format=j1', { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('天气服务返回 ' + res.status);
  return res.json();
}

/**
 * 查明天是否下雨，下雨就递伞。
 * @param {string} reason schedule|manual
 * @param {boolean} [force] true 时明天没雨也说一句（菜单「查明天天气」用，方便看到结果）
 */
async function checkRainTomorrow(reason, force) {
  if (rainRunning) { flog('rain', '跳过：上一次检查未结束'); return { ok: false, busy: true }; }
  rainRunning = true;
  const city = settings.city;
  try {
    const j = await fetchForecast(city);
    const fc = weatherLib.parseForecast(j, settings.rainChanceThreshold);
    // weather[0]=今天，weather[1]=明天
    const tomorrow = fc.days[1] || null;
    if (!tomorrow) throw new Error('预报里没有明天的数据');
    flog('rain', `查询（${reason}）城市=${city} 明天=${tomorrow.date} 有雨=${tomorrow.rain.rainy} ` +
      `最大降雨概率=${tomorrow.rain.maxChance}% 降水量=${tomorrow.rain.maxPrecip}mm 描述=${tomorrow.rain.descZh || tomorrow.rain.desc || '无'}`);
    if (tomorrow.rain.rainy) {
      doUmbrella(tomorrow);
      rainLastDate = tomorrow.date;
      return { ok: true, rainy: true, tomorrow };
    }
    if (force) {
      // 手动查询且明天没雨：只用气泡报明天的天气，不递伞、不放「明天有雨」的语音
      markInteract(primaryPet());
      const parts = [tomorrow.descZh || '不下雨'];
      if (Number.isFinite(tomorrow.minC) && Number.isFinite(tomorrow.maxC)) parts.push(`${tomorrow.minC}~${tomorrow.maxC}℃`);
      parts.push(`降雨概率${tomorrow.rain.maxChance}%`);
      say(`明天${city}：${parts.join('，')}`, 4500);
      flog('rain', '手动查询：明天无雨，只冒气泡说明，不播递伞动作和语音');
      return { ok: true, rainy: false, tomorrow };
    }
    return { ok: true, rainy: false, tomorrow };
  } catch (err) {
    flog('rain', '查询失败：' + (err && err.message || err));
    return { ok: false, error: err && err.message || String(err) };
  } finally {
    rainRunning = false;
  }
}

function doUmbrella(tomorrow) {
  const clip = GEO.clips.umbrella;
  const ms = Math.round((clip.frames / clip.fps) * 1000);
  const holdMs = 3000;
  const desc = (tomorrow && tomorrow.rain && (tomorrow.rain.descZh || tomorrow.rain.desc)) || '雨';
  markInteract(primaryPet());
  flog('rain', `递伞：播 umbrella ${ms}ms + umbrella.mp3，天气「${desc}」`);
  act(primaryPet(), { action: 'umbrella', loop: false, holdLast: true, audio: 'umbrella', ms: ms + holdMs });
  say(T(persona.pick(persona.UMBRELLA_LINES)) + `（明天${desc}）`, ms + holdMs);
}

// ================= 记账 =================
// 账本文件在用户数据目录（data/ledger.json），不在程序目录，也不进开源仓库。
function ledgerFile() { return path.join(app.getPath('userData'), 'ledger.json'); }

function ensureLedgerWin() {
  if (ledgerWin && !ledgerWin.isDestroyed()) { ledgerWin.show(); ledgerWin.focus(); return ledgerWin; }
  ledgerWin = new BrowserWindow({
    width: 520, height: 560, show: true, frame: true, title: '账本 · 千问大小姐桌宠',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  ledgerWin.setMenu(null);
  ledgerWin.loadFile(path.join(__dirname, 'ledger.html'), { query: { w: 'ledger' } });
  ledgerWin.on('closed', () => { ledgerWin = null; });
  return ledgerWin;
}

function ensureEntryWin() {
  if (entryWin && !entryWin.isDestroyed()) { entryWin.show(); entryWin.focus(); return entryWin; }
  const area = screen.getPrimaryDisplay().workArea;
  entryWin = new BrowserWindow({
    width: 360, height: 268, show: false, frame: true, title: '记一笔 · 千问大小姐桌宠',
    resizable: false, autoHideMenuBar: true,
    x: area.x + area.width - 390, y: area.y + 90,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  entryWin.setMenu(null);
  entryWin.loadFile(path.join(__dirname, 'entry.html'), { query: { w: 'entry' } });
  entryWin.webContents.on('did-finish-load', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.show(); });
  entryWin.on('closed', () => { entryWin = null; });
  return entryWin;
}

/**
 * 记一笔：解析自然语言 → 落库 → bookkeeping 动作 + bookkeeping.mp3 + 傲娇吐槽（含今日合计）。
 * @returns {{ok:boolean, entry?:object, comment?:string, error?:string}}
 */
function addExpense(text) {
  const parsed = persona.parseExpense(text);
  if (!parsed.ok) {
    const why = parsed.reason === 'no-amount' ? '没找到金额' : (parsed.reason === 'empty' ? '内容为空' : '金额不合法');
    flog('ledger', `解析失败（${why}）：${JSON.stringify(String(text).slice(0, 40))}`);
    say(T(persona.pick(persona.LEDGER_PARSE_FAIL)), 3600);
    return { ok: false, error: why + '。写成「奶茶 18」这样就行。' };
  }
  const entry = LEDGER.add({ item: parsed.item, category: parsed.category, amount: parsed.amount });
  const today = LEDGER.todayTotal();
  const comment = persona.ledgerComment({
    item: entry.item, amount: entry.amount, category: entry.category,
    totalToday: today, nick: nick(), bigThreshold: 200
  });
  const clip = GEO.clips.bookkeeping;
  const ms = Math.round((clip.frames / clip.fps) * 1000);
  const holdMs = 2600;
  flog('ledger', `记账成功：${entry.date} ${hhmmOf(entry.ts)} ${entry.item}（${entry.category}）${entry.amount}元 ` +
    `今日累计${today}元/${LEDGER.todayCount()}笔；播 bookkeeping ${ms}ms + bookkeeping.mp3`);
  markInteract(primaryPet());
  act(primaryPet(), { action: 'bookkeeping', loop: false, holdLast: true, audio: 'bookkeeping', ms: ms + holdMs });
  say(comment, Math.max(4200, ms + holdMs + 1500));
  notifyLedgerChanged();
  return { ok: true, entry, comment, todayTotal: today };
}

function hhmmOf(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function notifyLedgerChanged() {
  if (ledgerWin && !ledgerWin.isDestroyed()) ledgerWin.webContents.send('ledger:changed', {});
}

// ================= 聊天 =================
const chatHistory = [];
function chatFile() { return path.join(app.getPath('userData'), 'chat-history.json'); }
function loadChat() { try { chatHistory.push(...JSON.parse(fs.readFileSync(chatFile(), 'utf8'))); } catch {} }
function saveChat() { try { fs.writeFileSync(chatFile(), JSON.stringify(chatHistory.slice(-200)), 'utf8'); } catch {} }
async function chatSend(text) {
  const r = await chatMod.send({ chat: settings.chat, history: chatHistory, text, nick: nick() });
  if (r.ok) {
    saveChat();
    markInteract(primaryPet());
  }
  return r;
}
async function chatStatus() {
  return {
    localUp: false,
    configured: settings.chat.configured,
    nick: nick(),
    activeModel: settings.chat.configured ? settings.chat.model : null
  };
}

// ================= 物理主循环 =================
let perchIdx = 0;
const PERCH_MODES = [
  { action: 'perch_sit',  offsetRatio: 0.692, line: '哼，这框边坐着还挺舒服，本小姐先晃会儿腿~' },
  { action: 'perch_cat',  offsetRatio: 0.67, line: '让我趴在这儿看看你都在偷懒干嘛~' },
  { action: 'perch_hang', offsetRatio: 0.709, line: '哼，本小姐躲在框后边偷偷看着你呢！' }
];

function trySnapToWindowEdge(p) {
  const disp = screen.getPrimaryDisplay();
  const area = disp.workArea;
  const edge = winEdges.findSnapEdge({ x: p.st.x, y: p.st.y, w: p.st.w, h: p.st.h }, area, disp.scaleFactor);
  if (!edge) {
    flog('drag', `未吸附 #${p.id} pet=(${p.st.x},${p.st.y},${p.st.w}x${p.st.h}) sf=${disp.scaleFactor} wins=${winEdges.getVisibleWindows(disp.scaleFactor).length}`);
    return false;
  }
  const pick = PERCH_MODES[perchIdx % PERCH_MODES.length];
  perchIdx++;
  if (!GEO.clips[pick.action]) return false;
  const snapY = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, Math.round(edge.y - p.st.h * pick.offsetRatio))));
  p.st.perched = true;
  p.st.perchWinId = edge.wid != null ? edge.wid : null;
  p.st.perchOffsetX = p.st.x - edge.x;
  p.st.perchOffsetRatio = pick.offsetRatio;
  p.st.vx = 0; p.st.vy = 0; p.st.grounded = true;
  p.st.y = snapY;
  placePet(p, p.st.x, p.st.y);
  flog('drag', `吸附到窗口上边框(${edge.owner || 'win'} wid=${edge.wid} y=${edge.y}) #${p.id} → ${pick.action} at (${p.st.x},${p.st.y})`);
  act(p, { action: pick.action, loop: true });
  say(T(pick.line), 3800);
  return true;
}

function startPerchFollowLoop() {
  setInterval(() => {
    const perchedPets = pets.filter(p => p.st.perched && p.st.perchWinId != null && !p.st.dragging && !p.win.isDestroyed());
    if (!perchedPets.length) return;
    const disp = screen.getPrimaryDisplay();
    const wins = winEdges.getVisibleWindows(disp.scaleFactor);
    const byId = new Map();
    for (const w of wins) if (w.wid != null) byId.set(w.wid, w);
    const area = disp.workArea;
    for (const p of perchedPets) {
      const w = byId.get(p.st.perchWinId);
      if (!w) {
        // 窗口被关掉或最小化了：松开自然落回桌面
        p.st.perched = false;
        p.st.perchWinId = null;
        backToIdle(p);
        continue;
      }
      const ratio = p.st.perchOffsetRatio || 0.72;
      const nx = clampInt(Math.max(area.x, Math.min(area.x + area.width - p.st.w, w.x + (p.st.perchOffsetX || 0))));
      const ny = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, Math.round(w.y - p.st.h * ratio))));
      if (nx !== p.st.x || ny !== p.st.y) {
        p.st.x = nx; p.st.y = ny;
        placePet(p, nx, ny);
      }
    }
  }, 80);
}

const drag = new DragTracker();
const THROW_MIN_SPEED = 450;   // px/s：低于这个速度松手只是放下，不算甩出
let moveLogCount = 0;

function applyDragEvent(ev) {
  const p = findPet(ev.id);
  if (!p || p.win.isDestroyed()) return;
  if (ev.type === 'begin') {
    // 拦截期间被拖开：顺势撤下拦截层放行，不硬拽回原位
    if (block.active) {
      flog('block', '拦截中被拖开，放行');
      releaseBlock('drag', { keepPos: true });
    }
    markInteract(p);
    p.st.dragging = true; p.st.perched = false; p.st.vx = 0; p.st.vy = 0; p.st.grounded = false;
    p.runTarget = null;                       // 手动拖动打断小跑
    cancelActTimer(p);                        // 打断待触发的回待机
    ilog(`drag-begin id=${ev.id} source=${ev.source} dRend=${Math.round(ev.dR)} dOs=${Math.round(ev.dO)}`);
  } else if (ev.type === 'apply') {
    const nx = clampInt(ev.x), ny = clampInt(ev.y);
    const prevX = p.st.x;
    p.st.dragging = true;
    p.st.x = nx; p.st.y = ny; p.st.vx = 0; p.st.vy = 0;
    placePet(p, nx, ny);                        // 立即同步落实，不等物理 tick
    const dir = Math.sign(nx - prevX);
    // 素材只有 run_loop 一段行走动画：朝左时水平翻转
    act(p, { action: 'run_loop', loop: true, flip: dir < 0 });
    if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) placeBubble();
  } else if (ev.type === 'end') {
    p.st.dragging = false;
    if (ev.dragged) {
      if (ev.x !== null && Number.isFinite(ev.x)) { p.st.x = clampInt(ev.x); p.st.y = clampInt(ev.y); placePet(p, p.st.x, p.st.y); }
      p.st.vx = ev.vx; p.st.vy = ev.vy;
      ilog(`up id=${ev.id} dragged=true dur=${ev.durMs}ms src=${ev.source} final=${p.st.x},${p.st.y} throw=${Math.round(ev.vx)},${Math.round(ev.vy)}`);
      if (Math.hypot(ev.vx, ev.vy) > THROW_MIN_SPEED) {
        p.st.perched = false;
        flog('drag', `甩出 #${p.id}：v=(${Math.round(ev.vx)},${Math.round(ev.vy)})，等待下落回弹`);
        say(pickT(persona.THROW_LINES), 3000);
      } else {
        if (!trySnapToWindowEdge(p)) {
          p.st.perched = false;
          backToIdle(p);
        }
      }
    } else {
      ilog(`up id=${ev.id} dragged=false dur=${ev.durMs}ms click=${ev.click}`);
      if (ev.click) onPetClick(p);
    }
  } else if (ev.type === 'cancel') {
    const q = findPet(ev.id);
    if (q) q.st.dragging = false;
    ilog(`drag-cancel id=${ev.id}`);
  }
}

/** 点她一下：拦截中=放行；否则随机一句大小姐口吻的话 */
function onPetClick(p) {
  if (block.active && p.id === block.petId) {
    flog('block', '点击放行');
    releaseBlock('click');
    return;
  }
  if (block.active) { flog('block', '点击了非拦截中的桌宠，放行'); releaseBlock('click'); return; }
  if (ackTaskAlert()) { markInteract(p); return; }
  markInteract(p);
  flog('click', `点击 #${p.id}，冒一句台词`);
  say(pickT(persona.CLICK_LINES), 4000);
}

function startPhysicsLoop() {
  lastTick = Date.now();   // 首个 tick 的 dt 必须从启动时刻算起，否则会拿到一个巨大的 dt
  setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.05, (now - lastTick) / 1000);
    lastTick = now;
    const area = screen.getPrimaryDisplay().workArea;
    const physArea = { x: area.x, y: area.y, width: area.width, height: Math.max(200, area.height - 8) };

    // 注意：这里刻意「不」把 win.getBounds() 的尺寸读回 p.st。
    // 高 DPI（如 1.75）下 setPosition 会引入亚像素舍入，窗口实际高度可能比请求值大零点几像素；
    // 一旦读回来当权威尺寸，下一帧按它反算 y，就会形成「高度每帧增长、人被顶出屏幕」的正反馈。
    // 尺寸的唯一权威来源是 petSize()（= 几何基准 × 用户缩放），写入统一走 placePet。
    for (const p of pets) sanitizePet(p.st, p.st.w, p.st.h);

    // 小跑状态机：朝目标 x 匀速移动，到位后触发拦截动作
    for (const p of pets) {
      if (!p.runTarget || p.st.dragging) continue;
      const tgt = p.runTarget;
      const dx = tgt.x - p.st.x;
      const dy = tgt.y - p.st.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= RUN_ARRIVE_PX) {
        p.st.x = tgt.x; p.st.y = tgt.y;
        p.st.vx = 0; p.st.vy = 0;
        p.runTarget = null; p.runSpeed = 0;
        placePet(p, p.st.x, p.st.y);
        if (block.active && p.id === block.petId) arriveBlock();
        continue;
      }
      const step = (p.runSpeed || RUN_SPEED) * dt;
      const k = dist <= step ? 1 : step / dist;
      const nx = p.st.x + dx * k, ny = p.st.y + dy * k;
      const moved = Math.round(nx) !== Math.round(p.st.x) || Math.round(ny) !== Math.round(p.st.y);
      p.st.x = clampInt(nx);
      p.st.y = clampInt(ny);
      p.st.vx = 0; p.st.vy = 0;
      p.st.grounded = true;
      if (moved) {
        // 方向变了才重发动作，避免每帧刷 IPC
        const flip = dx < 0;
        if (p.lastFlip !== flip || p.lastAction !== 'run_loop') {
          p.lastFlip = flip; p.lastAction = 'run_loop';
          sendToPet(p, 'pet:action', { action: 'run_loop', loop: true, flip });
        }
      }
    }

    // 拖拽 tick 兜底：渲染层坐标过期时用 OS 光标
    const cursor = screen.getCursorScreenPoint();
    for (const ev of drag.tick({ osx: cursor.x, osy: cursor.y, t: now })) applyDragEvent(ev);

    // 拦截中的宠物不参与物理（她要保持「大」字姿势站定）
    const physPets = pets.filter(p => !(block.active && p.id === block.petId && !p.st.dragging)).map(p => p.st);
    const events = physics.stepWorld(physPets, physArea, dt);

    for (const p of pets) {
      if (p.win.isDestroyed()) continue;
      const nx = clampInt(p.st.x), ny = clampInt(p.st.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
      const w = clampInt(p.st.w), h = clampInt(p.st.h);
      const b = p.win.getBounds();
      // fractional DPI（如 1.75）下对透明窗口反复 setPosition 会让窗口尺寸逐帧累积膨胀
      // （实测 486→787，人物被越顶越大、最终移出屏幕）。改用 setBounds 同时钉住权威宽高，
      // 位置或尺寸一旦漂移超过 1px 立即纠正回 st 里的权威值（st.w/h 为创建时真实 DPI 尺寸）。
      if (b.x !== nx || b.y !== ny || Math.abs(b.width - w) > 1 || Math.abs(b.height - h) > 1) {
        p.win.setBounds({ x: nx, y: ny, width: w, height: h });
      }
    }
    if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) placeBubble();

    for (const ev of events) {
      if (ev.type === 'wall-bounce') {
        const p = findPet(ev.id);
        if (p && !block.active) {
          // 落地/撞墙后回待机；抛掷时给一句抱怨
          // 正在播记账/送奶茶等动作时不打断（落地判定可能因轻微沉降误触发）
          if (ev.side === 'bottom') {
            if (p.busyUntil > Date.now()) flog('drag', `#${ev.id} 落地，但正在播动作，不打断`);
            else { flog('drag', `#${ev.id} 落地回弹结束，回待机`); backToIdle(p); }
          }
          else act(p, { action: 'umbrella', loop: false, holdLast: false, ms: 700 });
        }
      } else if (ev.type === 'pet-collision' && ev.strength > 160) {
        if (!block.active) {
          if (now - lastCollideSay > 2500) { lastCollideSay = now; say(pickT(persona.COLLIDE_LINES), 3000); }
        }
      }
    }
  }, 16);
}

// ================= IPC =================
function registerIpc() {
  ipcMain.on('pet:press', (e, msg) => {
    const p = findPet(msg.id);
    if (!p || p.win.isDestroyed()) return;
    const cur = screen.getCursorScreenPoint();
    const b = p.win.getBounds();
    drag.press({ id: msg.id, ox: msg.ox, oy: msg.oy, rsx: msg.sx, rsy: msg.sy, osx: cur.x, osy: cur.y, t: Date.now(), wx: b.x, wy: b.y });
    ilog(`press id=${msg.id} client=${msg.ox},${msg.oy} rendScreen=${msg.sx},${msg.sy} osCursor=${cur.x},${cur.y} win=${b.x},${b.y}`);
  });
  ipcMain.on('pet:move', (e, msg) => {
    if (!drag.active || drag.id !== msg.id) return;
    for (const ev of drag.move({ id: msg.id, rsx: msg.sx, rsy: msg.sy, t: Date.now() })) applyDragEvent(ev);
    if ((moveLogCount++ % 20) === 0) { const cur = screen.getCursorScreenPoint(); ilog(`move#${moveLogCount} id=${msg.id} rendScreen=${msg.sx},${msg.sy} osCursor=${cur.x},${cur.y}`); }
  });
  ipcMain.on('pet:up', (e, msg) => {
    if (!drag.active || drag.id !== msg.id) {
      const p = findPet(msg.id);
      if (p && p.st.dragging) { p.st.dragging = false; ilog(`up(orphan) id=${msg.id} dragging cleared`); }
      return;
    }
    for (const ev of drag.up({ id: msg.id, rsx: msg.sx, rsy: msg.sy, t: Date.now() })) applyDragEvent(ev);
  });
  ipcMain.on('pet:throw', (e, msg) => {
    const p = findPet(msg.id);
    if (!p || block.active) return;
    p.st.vy = -(600 + Math.random() * 500);
    p.st.vx = (Math.random() - 0.5) * 500;
    p.st.grounded = false;
    p.runTarget = null;
    flog('drag', `#${p.id} 向上弹跳`);
    say(pickT(persona.THROW_LINES), 3000);
  });
  // 右键 → 在光标处弹出大小姐菜单
  ipcMain.on('pet:clipstart', (e, msg) => { const p = msg && findPet(msg.id); if (p) onClipStart(p, msg.action); });
  ipcMain.on('pet:menu', (e, msg) => {
    const p = findPet(msg.id);
    if (!p) return;
    showPetMenu(p, msg.sx, msg.sy);
  });

  ipcMain.on('pet:wheel', (e, msg) => wheelResize(Number(msg && msg.dy)));
  ipcMain.on('bubble:ready', () => { if (bubblePending) { const f = bubblePending; bubblePending = null; f(); } });
  ipcMain.on('bubble:size', (e, m) => {
    const w = Math.max(60, Math.min(360, Number(m.w) || 240));
    const h = Math.max(36, Math.min(200, Number(m.h) || 60));
    if (w === 0 || h === 0) { hideBubble(); return; }
    bubbleSize = { w, h };
    if (bubbleWin && !bubbleWin.isDestroyed()) {
      bubbleWin.setResizable(true);
      bubbleWin.setSize(w, h);
      bubbleWin.setResizable(false);
      placeBubble();
    }
  });

  ipcMain.on('entry:ready', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.focus(); });
  ipcMain.on('entry:cancel', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.close(); });
  ipcMain.handle('entry:submit', (e, msg) => addExpense(String((msg && msg.text) || '')));

  ipcMain.on('overlay:ready', () => flog('block', '拦截层页面就绪'));
  ipcMain.on('overlay:esc', () => releaseBlock('esc'));
  ipcMain.on('overlay:nudge', () => onOverlayNudge());

  ipcMain.handle('ledger:list', () => ({ ok: true, entries: LEDGER.list() }));
  ipcMain.handle('ledger:remove', (e, msg) => {
    const id = String((msg && msg.id) || '');
    const ok = LEDGER.remove(id);
    flog('ledger', `删除一笔 id=${id} 结果=${ok ? '成功' : '未找到'}`);
    if (ok) notifyLedgerChanged();
    return ok ? { ok: true } : { ok: false, error: '没找到这一笔，可能已被删除。' };
  });
  ipcMain.handle('ledger:summary', () => ({
    ok: true,
    today: LEDGER.todayTotal(),
    month: LEDGER.monthTotal(),
    todayCount: LEDGER.todayCount(),
    todayStr: new Date().toLocaleDateString('zh-CN'),
    file: ledgerFile()
  }));
  ipcMain.handle('ledger:add', (e, msg) => addExpense(String((msg && msg.text) || '')));

  ipcMain.handle('feat:milktea', () => { const ok = doMilktea('manual'); return { ok }; });
  ipcMain.handle('feat:task', (e, msg) => { onTaskNotify({ type: msg && msg.type === 'help' ? 'help' : 'done', from: '', text: '' }); return { ok: true }; });
  ipcMain.handle('feat:umbrella', async () => checkRainTomorrow('manual', true));
  ipcMain.handle('feat:block', () => ({ ok: startBlock('manual') }));
  ipcMain.handle('feat:release', () => ({ ok: releaseBlock('manual') }));
  ipcMain.handle('block:test', () => ({ ok: startBlock('manual') }));
  ipcMain.handle('block:release', () => ({ ok: releaseBlock('manual') }));
  ipcMain.handle('ui:settings', () => { openPanel(); return { ok: true }; });
  ipcMain.handle('ui:ledger', () => { ensureLedgerWin(); return { ok: true }; });
  ipcMain.handle('ui:entry', () => { ensureEntryWin(); return { ok: true }; });

  ipcMain.handle('app:get', () => ({
    settings: {
      nick: settings.nick, volume: settings.volume, petCount: pets.length, scale: settings.scale,
      city: settings.city, milkteaMinutes: settings.milkteaMinutes, offWorkTime: settings.offWorkTime,
      blockReal: settings.blockReal, blockTimeoutMin: settings.blockTimeoutMin,
      rainEnabled: settings.rainEnabled, rainTime: settings.rainTime,
      chatConfigured: settings.chat.configured, chatBaseUrl: settings.chat.baseUrl, chatModel: settings.chat.model,
      hasApiKey: !!settings.chat.apiKey,     // 只告诉界面「有没有填」，绝不回传 Key 本身
      hidden: settings.hidden
    },
    pets: pets.map(p => ({ id: p.id, x: Math.round(p.st.x), y: Math.round(p.st.y) })),
    block: { active: block.active },
    ledger: { file: ledgerFile(), count: LEDGER.list().length },
    geometry: { base: GEO.base, foot: GEO.foot, charHeight: GEO.charHeight },
    display: (() => { const d = screen.getPrimaryDisplay(); return { bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor }; })()
  }));
  ipcMain.handle('app:reset-positions', () => { resetPositions(); return { ok: true }; });
  ipcMain.handle('app:set', (e, patch) => {
    const p = patch || {};
    if (p.nick !== undefined) {
      const v = String(p.nick).trim().slice(0, 12);
      settings.nick = v;
      flog('settings', '称呼改为「' + settings.nick + '」，所有台词随之变化');
    }
    if (p.volume !== undefined) {
      settings.volume = Math.max(0, Math.min(100, p.volume | 0));
      broadcast('pet:volume', settings.volume);
    }
    if (p.scale !== undefined) {
      const v = store.clampScale(p.scale, null);
      if (v !== null && v !== settings.scale) { settings.scale = v; applyScale(); }
    }
    if (p.petCount !== undefined) { setPetCount(p.petCount); logEnv(); }
    if (p.city !== undefined && String(p.city).trim()) settings.city = String(p.city).trim();
    if (p.milkteaMinutes !== undefined) {
      settings.milkteaMinutes = Math.max(1, Math.min(1440, Number(p.milkteaMinutes) || 60));
      scheduleMilktea();
      flog('settings', `送奶茶间隔改为 ${settings.milkteaMinutes} 分钟，已重新计时`);
    }
    if (p.offWorkTime !== undefined) {
      settings.offWorkTime = store.sanitizeTime(p.offWorkTime, settings.offWorkTime);
      offWorkLastFireDate = '';      // 改了时间允许当天重新触发
      flog('settings', '下班时间改为 ' + settings.offWorkTime);
    }
    if (p.blockReal !== undefined) {
      settings.blockReal = !!p.blockReal;
      // 正在拦截时立即生效
      applyOverlayIgnore();
      flog('settings', '真的挡住 = ' + (settings.blockReal ? '开' : '关'));
    }
    if (p.blockTimeoutMin !== undefined) {
      settings.blockTimeoutMin = Math.max(1, Math.min(180, Number(p.blockTimeoutMin) || 10));
    }
    if (p.rainEnabled !== undefined) settings.rainEnabled = !!p.rainEnabled;
    if (p.rainTime !== undefined) settings.rainTime = store.sanitizeTime(p.rainTime, settings.rainTime);
    if (p.hidden !== undefined) {
      settings.hidden = !!p.hidden;
      for (const q of pets) { if (!q.win.isDestroyed()) settings.hidden ? q.win.hide() : q.win.show(); }
      if (settings.hidden) hideBubble();
    }
    if (!p.live) saveSettings();
    refreshTray();
    return { ok: true };
  });

  ipcMain.handle('weather:get', async (e, msg) => {
    const city = (msg && msg.city) || settings.city;
    try {
      const j = await fetchForecast(city);
      return { ok: true, data: weatherLib.parseWttr(j, city, new Date().toISOString()), source: 'wttr.in' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('weather:tomorrow', async (e, msg) => {
    const city = (msg && msg.city) || settings.city;
    try {
      const j = await fetchForecast(city);
      const fc = weatherLib.parseForecast(j, settings.rainChanceThreshold);
      return { ok: true, city, days: fc.days, source: 'wttr.in' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('chat:send', (e, msg) => chatSend(String((msg && msg.text) || '')));
  ipcMain.handle('chat:history', () => chatHistory.slice(-50));
  ipcMain.handle('chat:status', () => chatStatus());
  ipcMain.handle('chat:configure', (e, patch) => {
    const p = patch || {};
    // API Key 由用户自己填；留空表示「不改」，避免界面没回填就把已有 Key 抹掉
    if (p.baseUrl !== undefined) settings.chat.baseUrl = String(p.baseUrl).trim();
    if (p.model !== undefined) settings.chat.model = String(p.model).trim();
    if (p.apiKey !== undefined && String(p.apiKey).trim()) settings.chat.apiKey = String(p.apiKey).trim();
    if (p.clearKey) settings.chat.apiKey = '';
    settings.chat.configured = !!(settings.chat.baseUrl && settings.chat.apiKey && settings.chat.model);
    saveSettings();
    flog('chat', 'API 配置已保存（configured=' + settings.chat.configured + '，Key 不回显、不外发）');
    return { ok: true, configured: settings.chat.configured };
  });
}

// ================= 右键菜单 =================
const SIZE_OPTIONS = [
  { v: 0.3, label: '特小' }, { v: 0.4, label: '小' }, { v: 0.5, label: '中（默认）' },
  { v: 0.6, label: '稍大' }, { v: 0.75, label: '大' }, { v: 1, label: '特大' }, { v: 1.25, label: '超大' }
];
/** 鼠标停在她身上滚滚轮：每格 ±5%，在 20%~150% 之间自由缩放，停手 0.8 秒后保存 */
let wheelSaveTimer = null;
function wheelResize(deltaY) {
  if (!Number.isFinite(deltaY) || deltaY === 0) return;
  const step = deltaY < 0 ? 0.05 : -0.05;
  const v = store.clampScale(Math.min(store.SCALE_MAX, Math.max(store.SCALE_MIN, (settings.scale || 0.5) + step)), null);
  if (v === null || v === settings.scale) return;
  settings.scale = v;
  applyScale();
  clearTimeout(wheelSaveTimer);
  wheelSaveTimer = setTimeout(() => { saveSettings(); flog('settings', '滚轮调整大小为 ' + Math.round(v * 100) + '%'); }, 800);
}
function showPetMenu(p, sx, sy) {
  const items = [];
  if (block.active) {
    items.push({ label: '放行（结束下班拦截）', click: () => { flog('menu', '菜单放行'); releaseBlock('menu'); } });
    items.push({ type: 'separator' });
  }
  items.push(
    { label: '记一笔…', click: () => { flog('menu', '记一笔'); ensureEntryWin(); } },
    { label: '查看账本', click: () => { flog('menu', '查看账本'); ensureLedgerWin(); } },
    { label: '和大小姐聊天…', click: () => openPanel('chat') },
    { label: '查明天天气', click: async () => { flog('menu', '查明天天气'); const r = await checkRainTomorrow('menu', true); if (!r.ok) say(T('天气查不到呢……' + (r.error || '未知错误')), 4000); } },
    { type: 'separator' },
    {
      label: '大小（当前 ' + Math.round((settings.scale || 0.5) * 100) + '%）',
      submenu: SIZE_OPTIONS.map(o => ({
        label: o.label + '  ' + Math.round(o.v * 100) + '%' + (o.v === settings.scale ? ' ✓' : ''),
        click: () => { settings.scale = o.v; applyScale(); saveSettings(); flog('settings', '大小改为 ' + o.label); }
      })).concat([{ type: 'separator' }, { label: '自由调节…（设置里拖滑块，或在她身上滚滚轮）', click: () => openPanel('settings') }])
    },
    {
      label: '数量：' + pets.length + ' 只',
      submenu: [1, 2, 3, 4, 5, 6].map(n => ({
        label: n + ' 只' + (n === pets.length ? ' ✓' : ''),
        click: () => { setPetCount(n); logEnv(); }
      }))
    },
    { label: '重置位置', click: () => resetPositions() },
    {
      label: settings.hidden ? '显示桌宠' : '隐藏桌宠',
      click: () => {
        settings.hidden = !settings.hidden;
        for (const q of pets) { if (!q.win.isDestroyed()) settings.hidden ? q.win.hide() : q.win.show(); }
        if (settings.hidden) hideBubble();
        saveSettings(); refreshTray();
      }
    },
    { label: '设置…', click: () => openPanel('settings') },
    { type: 'separator' },
    { label: '退出千问大小姐桌宠', click: () => app.quit() }
  );
  const menu = Menu.buildFromTemplate(items);
  const pos = (Number.isFinite(sx) && Number.isFinite(sy)) ? { x: Math.round(sx), y: Math.round(sy) } : undefined;
  menu.popup(pos ? { x: pos.x, y: pos.y } : {});
}

// ================= 托盘 =================
function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: settings.hidden ? '显示桌宠' : '隐藏桌宠', click: () => { settings.hidden = !settings.hidden; for (const p of pets) { if (!p.win.isDestroyed()) settings.hidden ? p.win.hide() : p.win.show(); } if (settings.hidden) hideBubble(); saveSettings(); refreshTray(); } },
    { label: '设置…', click: () => openPanel('settings') },
    { label: '查看账本', click: () => ensureLedgerWin() },
    { label: '记一笔…', click: () => ensureEntryWin() },
    { type: 'separator' },
    { label: '现在送奶茶', click: () => doMilktea('tray') },
    { label: block.active ? '放行（结束拦截）' : '现在下班拦截', click: () => { block.active ? releaseBlock('tray') : startBlock('tray'); } },
    { label: '查明天天气（有雨递伞）', click: () => checkRainTomorrow('tray', true) },
    { type: 'separator' },
    { label: '重置桌宠位置', click: () => resetPositions() },
    { label: '大小姐数量：' + pets.length, enabled: false },
    { type: 'separator' },
    { label: '退出千问大小姐桌宠', click: () => app.quit() }
  ]));
}

function trayIcon() {
  // 托盘图标由 tools/make-icon.cjs 从角色素材等比生成（tray.png），保证不变形
  const p1 = path.join(ASSETS, 'tray.png');
  const p2 = path.join(__dirname, 'build', 'icon.png');
  for (const f of [p1, p2]) {
    if (fs.existsSync(f)) {
      const im = nativeImage.createFromPath(f);
      if (!im.isEmpty()) return im.resize({ width: 32, height: 32 });
    }
  }
  return nativeImage.createEmpty();
}

function buildTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('千问大小姐桌宠');
  refreshTray();
  tray.on('double-click', () => openPanel('settings'));
}

// ================= 设置窗口 =================
function openPanel(tab) {
  if (panel && !panel.isDestroyed()) {
    panel.show(); panel.focus();
    if (tab) panel.webContents.send('panel:tab', tab);
    return;
  }
  panel = new BrowserWindow({
    width: 520, height: 700, show: true, frame: true, title: '千问大小姐桌宠 · 设置',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  panel.setMenu(null);
  panel.loadFile(path.join(__dirname, 'panel.html'), { query: Object.assign({ w: 'settings' }, tab ? { tab } : {}) });
  panel.on('closed', () => { panel = null; });
}

// ================= 启动 =================
// 端到端测试代理：仅当 DAISJ_E2E=1 时加载，生产（安装版/便携版）不启用。
function maybeStartTestAgent() {
  if (process.env.DAISJ_E2E !== '1') return;
  try {
    const { startTestAgent } = require('./tools/e2e-agent.cjs');
    startTestAgent({
      app, screen, logDir: LOG_DIR,
      api: { state: testState, acts: testActs() }
    });
    flog('e2e', '测试代理已启用（DAISJ_E2E=1）');
  } catch (e) {
    flog('e2e', '测试代理启用失败：' + (e && e.message || e));
  }
}

/** 汇总真实运行状态，供端到端测试断言（不编造，全部取自活动窗口/账本/拦截状态） */
function testState() {
  const d = screen.getPrimaryDisplay();
  return {
    version: app.getVersion(),
    userData: app.getPath('userData'),
    display: { workArea: d.workArea, scaleFactor: d.scaleFactor },
    settings: {
      nick: settings.nick, volume: settings.volume, scale: settings.scale,
      petCount: settings.petCount, city: settings.city, milkteaMinutes: settings.milkteaMinutes,
      offWorkTime: settings.offWorkTime, blockReal: settings.blockReal, blockTimeoutMin: settings.blockTimeoutMin,
      rainEnabled: settings.rainEnabled, rainTime: settings.rainTime, chatConfigured: settings.chat.configured
    },
    geometry: { base: GEO.base, foot: GEO.foot, charHeight: GEO.charHeight,
      images: Object.keys(GEO.images), clips: Object.keys(GEO.clips) },
    pets: pets.map(p => ({
      id: p.id, destroyed: p.win.isDestroyed(),
      bounds: p.win.isDestroyed() ? null : p.win.getBounds(),
      st: { x: Math.round(p.st.x), y: Math.round(p.st.y), vx: Math.round(p.st.vx), vy: Math.round(p.st.vy), dragging: p.st.dragging, grounded: p.st.grounded },
      runTarget: p.runTarget
    })),
    bubble: {
      exists: !!(bubbleWin && !bubbleWin.isDestroyed()),
      visible: !!(bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()),
      bounds: (bubbleWin && !bubbleWin.isDestroyed()) ? bubbleWin.getBounds() : null,
      last: lastBubble
    },
    overlay: {
      exists: !!(overlayWin && !overlayWin.isDestroyed()),
      visible: !!(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()),
      ignoreMouse: overlayIgnoreMouse && !!(overlayWin && !overlayWin.isDestroyed()),
      bounds: (overlayWin && !overlayWin.isDestroyed()) ? overlayWin.getBounds() : null
    },
    block: { active: block.active, petId: block.petId, savedPos: block.savedPos, releasing: block.releasing },
    windows: {
      panel: !!(panel && !panel.isDestroyed()),
      ledger: !!(ledgerWin && !ledgerWin.isDestroyed()),
      entry: !!(entryWin && !entryWin.isDestroyed())
    },
    ledger: { file: ledgerFile(), count: LEDGER.list().length, today: LEDGER.todayTotal(), month: LEDGER.monthTotal() },
    tray: !!(tray && !tray.isDestroyed())
  };
}

/** 端到端测试可调用的动作集（全部复用与右键菜单/定时器相同的真实函数） */
function testActs() {
  return {
    // 直接触发各功能（与右键菜单同源）
    milktea: () => doMilktea('e2e'),
    block: () => startBlock('e2e'),
    release: (reason) => releaseBlock(String(reason || 'e2e')),
    umbrella: async () => checkRainTomorrow('e2e', true),
    addExpense: (text) => addExpense(String(text || '')),
    ledgerList: () => LEDGER.list(),
    ledgerClear: () => { LEDGER.entries = []; LEDGER._save(); return { ok: true, count: 0 }; },
    setPetCount: (n) => { setPetCount(Number(n) || 1); return pets.length; },
    setNick: (v) => { settings.nick = String(v || '').slice(0, 12); saveSettings(); return settings.nick; },
    setBlockReal: (v) => {
      settings.blockReal = !!v;
      applyOverlayIgnore();
      saveSettings(); return settings.blockReal;
    },
    resetPositions: () => { resetPositions(); return { ok: true }; },
    // 聊天：配置走与设置窗口同一个 handler 逻辑（Key 只落在 userData，不回显）
    configureChat: (patch) => {
      const p = patch || {};
      if (p.baseUrl !== undefined) settings.chat.baseUrl = String(p.baseUrl).trim();
      if (p.model !== undefined) settings.chat.model = String(p.model).trim();
      if (p.apiKey !== undefined && String(p.apiKey).trim()) settings.chat.apiKey = String(p.apiKey).trim();
      if (p.clearKey) settings.chat.apiKey = '';
      settings.chat.configured = !!(settings.chat.baseUrl && settings.chat.apiKey && settings.chat.model);
      saveSettings();
      // 返回值刻意不含 apiKey，避免密钥经测试通道外泄
      return { ok: true, configured: settings.chat.configured, baseUrl: settings.chat.baseUrl, model: settings.chat.model };
    },
    chatSend: async (text) => chatSend(String(text || '')),
    chatStatus: async () => chatStatus(),
    chatHistory: () => chatHistory.slice(-10),
    // 验证「按 Esc 解除」的全局快捷键保险是否真的注册上了
    escRegistered: () => { try { return globalShortcut.isRegistered('Escape'); } catch { return false; } },
    // 打开各窗口
    openPanel: (tab) => { openPanel(tab); return { ok: true }; },
    openLedger: () => { ensureLedgerWin(); return { ok: true }; },
    openEntry: () => { ensureEntryWin(); return { ok: true }; },
    // 向指定窗口注入真实输入事件（用于验证拖动/点击/Esc）
    inject: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const win = p.win;
      const seq = a.seq || [];
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (const ev of seq) {
        if (ev.t === 'sleep') { await sleep(ev.ms || 16); continue; }
        if (ev.t === 'move') {
          // sendInputEvent 用窗口内坐标；鼠标移动前先确保窗口能收到
          win.webContents.sendInputEvent({ type: 'mouseMove', x: ev.x, y: ev.y, button: 'left', modifiers: ev.mod || [] });
          continue;
        }
        if (ev.t === 'down') { win.webContents.sendInputEvent({ type: 'mouseDown', x: ev.x, y: ev.y, button: 'left', clickCount: 1 }); continue; }
        if (ev.t === 'up') { win.webContents.sendInputEvent({ type: 'mouseUp', x: ev.x, y: ev.y, button: 'left', clickCount: 1 }); continue; }
        if (ev.t === 'key') { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ev.key }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ev.key }); continue; }
      }
      await sleep(30);
      return { ok: true, applied: seq.length, bounds: win.getBounds() };
    },
    // 直接驱动主进程 DragTracker 模拟拖动/甩出。
    // 为什么不用 sendInputEvent：合成的 mouseMove 事件 screenX/screenY 恒为 0，
    // DragTracker 会判定位移=0 把拖拽当成点击（实测 input.log: rendScreen=0,0 dragged=false），
    // 无法覆盖拖动/抛掷路径。这里用「真实屏幕坐标」喂 press/move/up，走的正是 IPC 收到
    // pet:press/move/up 后的同一套 drag.press/move/up + applyDragEvent 代码路径。
    dragSim: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
      const b0 = p.win.getBounds();
      // 抓取点：窗口内 (ox,oy) → 对应屏幕坐标 = 窗口左上 + 抓取偏移
      const ox = Number.isFinite(a.ox) ? a.ox : Math.round(p.st.w / 2);
      const oy = Number.isFinite(a.oy) ? a.oy : Math.round(p.st.h / 2);
      const startScreenX = b0.x + ox, startScreenY = b0.y + oy;
      // press：采样起点用窗口位置与事件坐标（与 IPC handler 一致）
      drag.press({ id: p.id, ox, oy, rsx: startScreenX, rsy: startScreenY, osx: startScreenX, osy: startScreenY, t: Date.now(), wx: b0.x, wy: b0.y });
      // move 序列：a.dx/dy 为相对抓取点的总位移，a.steps 为步数，a.stepMs 为每步间隔
      const steps = Math.max(1, a.steps || 6);
      const dx = a.dx || 0, dy = a.dy || 0;
      for (let i = 1; i <= steps; i++) {
        const sx = startScreenX + Math.round(dx * i / steps);
        const sy = startScreenY + Math.round(dy * i / steps);
        for (const ev of drag.move({ id: p.id, rsx: sx, rsy: sy, t: Date.now() })) applyDragEvent(ev);
        await sleepMs(a.stepMs === undefined ? 25 : a.stepMs);
      }
      // up：携带最后渲染坐标
      const endSX = startScreenX + dx, endSY = startScreenY + dy;
      let endEv = null;
      for (const ev of drag.up({ id: p.id, rsx: endSX, rsy: endSY, t: Date.now() })) { applyDragEvent(ev); if (ev.type === 'end') endEv = ev; }
      await sleepMs(30);
      return {
        ok: true,
        dragged: endEv ? endEv.dragged : null,
        click: endEv ? endEv.click : null,
        throwV: endEv ? { vx: Math.round(endEv.vx), vy: Math.round(endEv.vy) } : null,
        durMs: endEv ? endEv.durMs : null,
        bounds: p.win.getBounds(),
        st: { x: Math.round(p.st.x), y: Math.round(p.st.y), vx: Math.round(p.st.vx), vy: Math.round(p.st.vy) }
      };
    },
    // 向覆盖层注入 Esc（验证「拦截层自身按键」路径）
    overlayEsc: () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      return { ok: true };
    },
    // 读取渲染层自检数据（真实像素统计）
    rendererStats: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const out = await p.win.webContents.executeJavaScript('window.__daisjStats ? window.__daisjStats() : {ready:false,error:"no stats fn"}', true);
      return out;
    },
    // 截取窗口真实像素为 PNG（base64），供视觉核验
    screenshot: async (arg) => {
      const a = arg || {};
      const wins = { overlay: overlayWin, bubble: bubbleWin, panel, ledger: ledgerWin, entry: entryWin };
      const target = a.target && wins[a.target] !== undefined
        ? wins[a.target]
        : (findPet(a.petId || (primaryPet() && primaryPet().id)) || {}).win;
      if (!target || target.isDestroyed()) return { ok: false, error: 'no window ' + (a.target || 'pet') };
      const img = await target.webContents.capturePage();
      return { ok: true, png: img.toPNG().toString('base64'), size: img.getSize() };
    },
    // 读日志文件尾部（验证功能确实走到预期分支）
    logTail: (arg) => {
      const a = arg || {};
      const file = path.join(LOG_DIR, String(a.file || 'features.log'));
      try {
        const txt = fs.readFileSync(file, 'utf8');
        const lines = txt.split('\n').filter(Boolean);
        return lines.slice(-(Number(a.n) || 20));
      } catch (e) { return { error: e.message }; }
    },
    // 在指定窗口内执行只读 JS 表达式，返回其值（账本/记一笔/设置窗口的 DOM 核验）
    evalWindow: async (arg) => {
      const a = arg || {};
      const win = ({ ledger: ledgerWin, entry: entryWin, panel, overlay: overlayWin, bubble: bubbleWin })[a.win];
      if (!win || win.isDestroyed()) return { error: 'no window ' + a.win };
      try {
        const value = await win.webContents.executeJavaScript(String(a.code), true);
        return { value };
      } catch (e) { return { error: e && e.message }; }
    },
    // 在指定窗口内触发一次真实 click（走 DOM .click()，与用户点击删除按钮同源）
    clickInWindow: async (arg) => {
      const a = arg || {};
      const win = ({ ledger: ledgerWin, entry: entryWin, panel, overlay: overlayWin })[a.win];
      if (!win || win.isDestroyed()) return { error: 'no window ' + a.win };
      try {
        const value = await win.webContents.executeJavaScript(
          `(function(){var el=document.querySelector(${JSON.stringify(String(a.selector))});if(!el)return 'no-el';el.click();return 'clicked';})()`, true);
        return { value };
      } catch (e) { return { error: e && e.message }; }
    }
  };
}

if (!app.requestSingleInstanceLock()) { app.quit(); } else {
  app.on('second-instance', () => openPanel('settings'));
  app.whenReady().then(() => {
    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    settings = store.load(settingsFile, { appRoot: APP_ROOT });
    loadGeometry();
    LEDGER = new Ledger(ledgerFile());
    flog('boot', `启动 v${app.getVersion()} userData=${app.getPath('userData')} 账本=${ledgerFile()}（已有 ${LEDGER.list().length} 笔）`);
    loadChat();
    registerIpc();
    buildTray();
    ensureBubble();
    setPetCount(settings.petCount || 1);
    startPhysicsLoop();
    startPerchFollowLoop();
    startClock();
    scheduleMilktea();
    setInterval(idleTick, 1000);
    if (settings.notifyEnabled) startNotifyServer({ port: settings.notifyPort, onNotify: onTaskNotify, log: m => flog('task', m) });
    refreshTemp(); setInterval(refreshTemp, 2 * 3600 * 1000);
    logEnv();
    if (settings.hidden) for (const p of pets) p.win.hide();
    setInterval(logEnv, 5000);
    maybeStartTestAgent();
    // 启动问候：让她先开口，用户立刻知道称呼生效
    setTimeout(() => {
      if (!settings.hidden) say(T('哼，你可算来了。本小姐就在桌面上待着，有事叫我。'), 5000);
    }, 1200);
  });
  app.on('window-all-closed', () => { /* 托盘常驻，不退出 */ });
  app.on('will-quit', () => {
    try { globalShortcut.unregisterAll(); } catch {}
    try { winEdges.stop(); } catch {}
    if (milkteaTimer) clearTimeout(milkteaTimer);
    if (block.timer) clearTimeout(block.timer);
  });
}
