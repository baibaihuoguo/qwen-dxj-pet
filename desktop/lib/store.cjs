// 设置存储：JSON 文件，原子写。
// 用户数据目录：开发/便携模式为包根 data\，安装版为 %APPDATA%\千问大小姐桌宠。
// 敏感项（chat.apiKey）只落在本机用户数据目录，绝不写入代码库或安装包。
'use strict';
/** 桌宠大小可自由调节的范围（相对 480 像素高的原始尺寸） */
const SCALE_MIN = 0.2, SCALE_MAX = 1.5;
function clampScale(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < SCALE_MIN || n > SCALE_MAX) return fallback;
  return Math.round(n * 100) / 100;
}
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  nick: '',                // 旧版称呼设置，已不再使用
  volume: 70,              // 0-100，素材音频音量
  petCount: 1,             // 同屏数量（大小姐本体，可多开）
  scale: 0.5,              // 桌宠大小（默认 50%，约 240 像素高），严格等比
  city: '成都',             // 天气城市（下雨递伞用）
  milkteaMinutes: 60,      // 送奶茶间隔（分钟）
  offWorkTime: '18:00',    // 下班拦截时间 HH:mm
  blockReal: true,         // 真的挡住：false 时只播动画不挡点击
  blockTimeoutMin: 10,     // 拦截自动解除分钟数（保险）
  rainEnabled: true,       // 下雨递伞开关
  rainTime: '17:30',       // 每天检查明天天气的时刻 HH:mm
  notifyEnabled: true,     // 接收「任务做完 / 需要帮忙」通知
  notifyPort: 18620,       // 本机通知端口（只监听 127.0.0.1，不对外）
  rainChanceThreshold: 50, // 降雨概率阈值（%），达到即视为「有雨」
  chat: { configured: false, baseUrl: '', apiKey: '', model: '' },
  hidden: false
};

/** 校验 HH:mm（允许 1~2 位，统一补零），非法则回退默认值 */
function sanitizeTime(v, fallback) {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(v || '').trim());
  if (!m) return fallback;
  const h = Number(m[1]), mi = Number(m[2]);
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return fallback;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}

/**
 * 数值夹取：只接受「有限数字」，非法（NaN/字符串/超界）才回退默认值。
 * 不用 `v || fallback`——那样会把合法的下界 0（如静音音量）误判为非法。
 * @param {*} v 原始值
 * @param {number} min 合法下界（含）
 * @param {number} max 合法上界（含）
 * @param {number} fallback 非法时的回退值
 * @param {boolean} [intOnly] 是否只接受整数（默认 true）
 */
function num(v, min, max, fallback, intOnly) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  if (n < min || n > max) return fallback;
  return (intOnly === false) ? n : Math.round(n);
}

function load(file, overrides) {
  let s;
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    s = Object.assign({}, DEFAULTS, overrides || {}, obj, { chat: Object.assign({}, DEFAULTS.chat, obj.chat || {}) });
  } catch {
    s = Object.assign({}, DEFAULTS, overrides || {});
  }
  // 逐项净化：防止手改设置文件导致主循环拿到非法值。
  // 统一规则：非有限数 / 超出合法区间 → 回退默认值（不用 `||`，以免合法的 0 被误判）。
  s.nick = String(s.nick || DEFAULTS.nick).slice(0, 12) || DEFAULTS.nick;
  s.volume = num(s.volume, 0, 100, DEFAULTS.volume);          // 0=静音，是合法值
  s.petCount = num(s.petCount, 1, 6, DEFAULTS.petCount);
  s.scale = clampScale(s.scale, DEFAULTS.scale);
  s.city = String(s.city || DEFAULTS.city).trim() || DEFAULTS.city;
  s.milkteaMinutes = num(s.milkteaMinutes, 1, 1440, DEFAULTS.milkteaMinutes);
  s.offWorkTime = sanitizeTime(s.offWorkTime, DEFAULTS.offWorkTime);
  s.rainTime = sanitizeTime(s.rainTime, DEFAULTS.rainTime);
  s.notifyEnabled = s.notifyEnabled !== false;
  s.notifyPort = num(s.notifyPort, 1024, 65535, DEFAULTS.notifyPort);
  s.blockReal = s.blockReal !== false;
  s.rainEnabled = s.rainEnabled !== false;
  s.blockTimeoutMin = num(s.blockTimeoutMin, 1, 180, DEFAULTS.blockTimeoutMin);
  s.rainChanceThreshold = num(s.rainChanceThreshold, 1, 100, DEFAULTS.rainChanceThreshold);
  // API Key 只做类型收敛，不打印、不外发
  s.chat.baseUrl = String(s.chat.baseUrl || '').trim();
  s.chat.apiKey = String(s.chat.apiKey || '').trim();
  s.chat.model = String(s.chat.model || '').trim();
  s.chat.configured = !!(s.chat.baseUrl && s.chat.apiKey && s.chat.model);
  return s;
}

function save(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

module.exports = { DEFAULTS, load, save, sanitizeTime, clampScale, SCALE_MIN, SCALE_MAX };
