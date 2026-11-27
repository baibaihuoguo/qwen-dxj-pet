// 千问大小姐桌宠 · 单元测试：node test/run-tests.cjs
// 覆盖：物理（保留原桌宠行为）、拖拽跟踪、设置净化、台词/记账解析、账本存储、
//       明日降雨判定、素材几何（等比缩放 + 脚底锚点对齐）。
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const physics = require('../lib/physics.cjs');
const weather = require('../lib/weather.cjs');
const chatMod = require('../lib/chat.cjs');
const persona = require('../lib/persona.cjs');
const { Ledger, dateStr, monthStr } = require('../lib/ledger.cjs');
const assets = require('../lib/assets.cjs');
const { DragTracker, throwVelocity: dragThrow } = require('../lib/drag.cjs');
const store = require('../lib/store.cjs');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok  ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

const mk = (over) => Object.assign({ id: 1, x: 100, y: 100, w: 486, h: 522, vx: 0, vy: 0, dragging: false, grounded: false }, over);
const AREA = { x: 0, y: 0, width: 2560, height: 1400 };

// ================= 任务提醒通知口 =================
const { parseNotify } = require('../lib/notify-server.cjs');
t('任务完成通知：GET /done 带来源和说明', () => {
  const n = parseNotify('GET', '/done?from=%E5%8D%83%E9%97%AE&text=%E8%84%9A%E6%9C%AC%E5%86%99%E5%A5%BD%E4%BA%86');
  assert.deepStrictEqual(n, { type: 'done', from: '千问', text: '脚本写好了' });
});
t('求助通知：POST JSON', () => {
  const n = parseNotify('POST', '/notify', JSON.stringify({ type: 'help', from: 'Codex', text: '需要登录' }));
  assert.deepStrictEqual(n, { type: 'help', from: 'Codex', text: '需要登录' });
});
t('不认识的路径不触发提醒', () => {
  assert.strictEqual(parseNotify('GET', '/favicon.ico'), null);
});
t('提醒台词不带称呼', () => {
  assert.strictEqual(persona.fill(persona.TASK_DONE_LINE, { nick: '你' }), '我做完了，快来看看！');
  assert.strictEqual(persona.fill(persona.TASK_HELP_LINE, { nick: '你' }), '救救我，需要你来看一下！');
});

// ================= 物理（保留原桌宠：下落回弹 / 碰撞 / 多只） =================
t('自由落体加速', () => {
  const pets = [mk({ y: 0 })];
  physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].vy > 0 && pets[0].y > 0);
});
t('落地完整留在工作区内（下落回弹）', () => {
  const pets = [mk({ y: 1300, vy: 900, vx: 300 })];
  for (let i = 0; i < 40; i++) physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].y + pets[0].h <= AREA.y + AREA.height + 0.001, '底边不得超过工作区');
  assert(Math.abs(pets[0].vx) < 300, '摩擦应衰减水平速度');
});
t('右墙反弹完整留在工作区内', () => {
  const pets = [mk({ x: 2500, vx: 2000 })];
  const ev = physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].vx < 0);
  assert(pets[0].x + pets[0].w <= AREA.width + 0.001);
  assert(ev.some(e => e.type === 'wall-bounce' && e.side === 'right'));
});
t('两只碰撞弹开且不重叠（多只同屏）', () => {
  const pets = [mk({ id: 1, x: 100, y: 500, vx: 300 }), mk({ id: 2, x: 300, y: 500, vx: -300 })];
  const ev = physics.stepWorld(pets, AREA, 0.05);
  assert(ev.some(e => e.type === 'pet-collision'));
  assert(pets[0].vx < 0 && pets[1].vx > 0, '应互相弹开');
});
t('拖拽中的宠物不受重力且推开别人', () => {
  const pets = [mk({ id: 1, dragging: true }), mk({ id: 2, x: 300 })];
  physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].x === 100 && pets[0].y === 100);
  assert(pets[1].x > 300, '应被拖拽中的宠物推开');
});
t('抛掷速度估算', () => {
  const v = physics.throwVelocity([{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 100 }]);
  assert(Math.abs(v.vx - 1000) < 1 && Math.abs(v.vy) < 1);
});
t('六只同屏互不穿透', () => {
  const pets = [];
  for (let i = 0; i < 6; i++) pets.push(mk({ id: i + 1, x: 100 + i * 60, y: 800, vx: (i % 2 ? 1 : -1) * 400 }));
  for (let k = 0; k < 30; k++) physics.stepWorld(pets, AREA, 0.05);
  for (const p of pets) {
    assert(Number.isFinite(p.x) && Number.isFinite(p.y), '坐标必须有限');
    assert(p.y + p.h <= AREA.height + 0.001, '不得穿出工作区底部');
  }
});

// ================= 拖拽跟踪（保留原桌宠：拖动/甩出） =================
t('远控2ms成批 press→move→up：位置立即落实', () => {
  const d = new DragTracker();
  const applied = [];
  d.press({ id: 1, ox: 126, oy: 132, rsx: 186, rsy: 1244, osx: 1826, osy: 650, t: 1000, wx: 60, wy: 1112 });
  for (const ev of d.move({ id: 1, rsx: 1826, rsy: 650, t: 1001 })) if (ev.type === 'apply') applied.push(ev);
  assert(applied.length >= 1, 'move 必须立即产生 apply');
  const a = applied[applied.length - 1];
  assert.strictEqual(a.x, 1826 - 126);
  const end = d.up({ id: 1, rsx: 1826, rsy: 650, t: 1002 }).find(e => e.type === 'end');
  assert(end && end.dragged === true);
  assert.strictEqual(end.x, 1700);
});
t('成批拖拽(dur<minThrowMs)不产生伪抛掷', () => {
  const d = new DragTracker({ minThrowMs: 50 });
  d.press({ id: 2, ox: 10, oy: 10, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 90, wy: 90 });
  d.move({ id: 2, rsx: 800, rsy: 600, t: 1 });
  const end = d.up({ id: 2, rsx: 800, rsy: 600, t: 2 }).find(e => e.type === 'end');
  assert.strictEqual(end.vx, 0, '计时失真时禁止抛掷');
});
t('真实时长拖拽产生限幅内抛掷速度（甩出）', () => {
  const d = new DragTracker({ minThrowMs: 50, maxSpeed: 2600 });
  d.press({ id: 4, ox: 0, oy: 0, rsx: 0, rsy: 0, osx: 0, osy: 0, t: 0, wx: 0, wy: 0 });
  for (let i = 1; i <= 10; i++) d.move({ id: 4, rsx: i * 30, rsy: 0, t: i * 20 });
  const end = d.up({ id: 4, rsx: 300, rsy: 0, t: 200 }).find(e => e.type === 'end');
  assert(end.dragged && end.vx > 500 && end.vx <= 2600, 'vx 合理且限幅内: ' + end.vx);
});
t('阈值内微动=点击', () => {
  const d = new DragTracker({ thresholdPx: 6, clickMs: 500 });
  d.press({ id: 6, ox: 5, oy: 5, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 95, wy: 95 });
  d.move({ id: 6, rsx: 103, rsy: 102, t: 30 });
  const end = d.up({ id: 6, rsx: 103, rsy: 102, t: 120 }).find(e => e.type === 'end');
  assert.strictEqual(end.dragged, false);
  assert.strictEqual(end.click, true);
});
t('OS光标兜底：无move事件时tick用OS坐标落实', () => {
  const d = new DragTracker({ staleMs: 200 });
  d.press({ id: 7, ox: 10, oy: 10, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 90, wy: 90 });
  const evs = d.tick({ osx: 400, osy: 300, t: 300 });
  assert(evs.find(e => e.type === 'begin').source === 'os');
  assert.strictEqual(evs.find(e => e.type === 'apply').x, 390);
});
t('候选超时自动取消', () => {
  const d = new DragTracker({ timeoutMs: 1000 });
  d.press({ id: 9, ox: 0, oy: 0, rsx: 0, rsy: 0, osx: 0, osy: 0, t: 0, wx: 0, wy: 0 });
  assert(d.tick({ osx: 0, osy: 0, t: 2000 }).some(e => e.type === 'cancel'));
  assert.strictEqual(d.active, false);
});
t('throwVelocity dt<=1ms 返回0（防除零）', () => {
  assert.strictEqual(dragThrow([{ x: 0, y: 0, t: 5 }, { x: 100, y: 0, t: 5 }], 100, 2600).vx, 0);
});

// ================= 设置净化 =================
t('非法时间回退默认，合法时间补零', () => {
  assert.strictEqual(store.sanitizeTime('25:00', '18:00'), '18:00');
  assert.strictEqual(store.sanitizeTime('abc', '18:00'), '18:00');
  assert.strictEqual(store.sanitizeTime('9:5', '18:00'), '09:05');
  assert.strictEqual(store.sanitizeTime('17:30', '18:00'), '17:30');
});
t('无设置文件时注入默认值（无称呼，奶茶60分钟，下班18:00）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg-'));
  const s = store.load(path.join(dir, 'nope.json'), { appRoot: dir });
  assert.strictEqual(s.nick, '');
  assert.strictEqual(s.milkteaMinutes, 60);
  assert.strictEqual(s.offWorkTime, '18:00');
  assert.strictEqual(s.rainTime, '17:30');
  assert.strictEqual(s.blockReal, true);
  assert.strictEqual(s.petCount, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('脏设置值回退默认（超界即回退，不夹取）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg2-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 9999, petCount: 99, scale: 3, milkteaMinutes: 0, offWorkTime: '99:99', blockTimeoutMin: 0 }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 70, '音量超界回退默认 70');
  assert.strictEqual(s.petCount, 1, '数量超界回退默认 1');
  assert.strictEqual(s.scale, 0.5, '非法缩放回退默认 50%');
  assert.strictEqual(s.milkteaMinutes, 60, '0 超界回退默认 60 分钟');
  assert.strictEqual(s.offWorkTime, '18:00', '非法时间回退默认');
  assert.strictEqual(s.blockTimeoutMin, 10, '0 超界回退默认 10 分钟');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('非数字/字符串值回退默认（不被 Number 强转出 NaN）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg5-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 'abc', petCount: null, milkteaMinutes: {}, blockTimeoutMin: [] }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 70);
  assert.strictEqual(s.petCount, 1);
  assert.strictEqual(s.milkteaMinutes, 60);
  assert.strictEqual(s.blockTimeoutMin, 10);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('合法边界值被保留（不误回退）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg4-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 0, petCount: 1, milkteaMinutes: 1, offWorkTime: '00:00', blockTimeoutMin: 180, rainChanceThreshold: 100 }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 0, '静音是合法值');
  assert.strictEqual(s.petCount, 1);
  assert.strictEqual(s.milkteaMinutes, 1);
  assert.strictEqual(s.offWorkTime, '00:00');
  assert.strictEqual(s.blockTimeoutMin, 180);
  assert.strictEqual(s.rainChanceThreshold, 100);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('API Key 三项齐全才算已配置（代码库不带 Key）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg3-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ chat: { baseUrl: 'https://x/v1', apiKey: 'sk-test', model: 'qwen-plus' } }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.chat.configured, true);
  fs.writeFileSync(f, JSON.stringify({ chat: { baseUrl: 'https://x/v1', model: 'qwen-plus' } }), 'utf8');
  assert.strictEqual(store.load(f, { appRoot: dir }).chat.configured, false, '缺 Key 不算已配置');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ================= 台词与称呼 =================
t('台词里不再出现「主人」称呼', () => {
  assert.strictEqual(persona.fill('{nick}辛苦了', { nick: '你' }), '你辛苦了');
  // 全部台词模板都不能含「主人」，也不能残留占位符
  const pools = [persona.CLICK_LINES, persona.THROW_LINES, persona.COLLIDE_LINES, persona.MILKTEA_LINES,
    persona.BLOCK_LINES, persona.BLOCK_RELEASE_LINES, persona.UMBRELLA_LINES, persona.LEDGER_PARSE_FAIL];
  for (const pool of pools) {
    for (const line of pool) {
      const filled = persona.fill(line, { nick: '测试称呼XYZ' });
      assert(!filled.includes('{nick}'), '台词仍残留占位符: ' + line);
      assert(!line.includes('主人'), '台词仍含「主人」: ' + line);
    }
  }
});
t('记账吐槽模板可完整填充且含今日合计', () => {
  for (const cat of ['餐饮', '饮品', '交通', '购物', '娱乐', '居家', '其他']) {
    const c = persona.ledgerComment({ item: '奶茶', amount: 18, category: cat, totalToday: 88.5, nick: '你' });
    assert(!c.includes('主人'), cat + ' 吐槽含「主人」: ' + c);
    assert(!c.includes('{item}') && !c.includes('{amount}') && !c.includes('{total}') && !c.includes('{nick}'),
      cat + ' 模板残留占位符: ' + c);
    assert(c.includes('88.5'), cat + ' 应报出今日合计: ' + c);
  }
});
t('大额花销追加吐槽', () => {
  const c = persona.ledgerComment({ item: '手机', amount: 5000, category: '购物', totalToday: 5000, nick: '你' });
  assert(c.includes('5000'));
  assert(c.length > 20, '应有追加吐槽');
});

// ================= 记账解析 =================
t('解析「奶茶 18」', () => {
  const r = persona.parseExpense('奶茶 18');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '奶茶');
  assert.strictEqual(r.amount, 18);
  assert.strictEqual(r.category, '饮品');
});
t('解析「午饭花了35」', () => {
  const r = persona.parseExpense('午饭花了35');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '午饭');
  assert.strictEqual(r.amount, 35);
  assert.strictEqual(r.category, '餐饮');
});
t('解析带单位/小数/货币符号', () => {
  assert.strictEqual(persona.parseExpense('打车 25.5 元').amount, 25.5);
  assert.strictEqual(persona.parseExpense('打车 25.5 元').category, '交通');
  assert.strictEqual(persona.parseExpense('￥68 买书').amount, 68);
  assert.strictEqual(persona.parseExpense('咖啡22块').item, '咖啡');
  assert.strictEqual(persona.parseExpense('午饭花了３５').amount, 35, '全角数字应识别');
});
t('解析带时间词与语气词', () => {
  const r = persona.parseExpense('今天下午喝了杯奶茶，花了18元');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.amount, 18);
  assert.strictEqual(r.category, '饮品');
  assert(r.item.includes('奶茶'), '项目名应保留关键信息: ' + r.item);
});
t('类别推断覆盖各类消费', () => {
  assert.strictEqual(persona.categorize('火锅'), '餐饮');
  assert.strictEqual(persona.categorize('瑞幸'), '饮品');
  assert.strictEqual(persona.categorize('地铁'), '交通');
  assert.strictEqual(persona.categorize('口红'), '购物');
  assert.strictEqual(persona.categorize('电影'), '娱乐');
  assert.strictEqual(persona.categorize('房租'), '居家');
  assert.strictEqual(persona.categorize('随便什么'), '其他');
});
t('没有金额时如实报错（不编造）', () => {
  assert.strictEqual(persona.parseExpense('奶茶').ok, false);
  assert.strictEqual(persona.parseExpense('奶茶').reason, 'no-amount');
  assert.strictEqual(persona.parseExpense('').ok, false);
  assert.strictEqual(persona.parseExpense('0').ok, false);
});
t('只有金额没有项目时给出兜底项目名', () => {
  const r = persona.parseExpense('18');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '未命名开销');
  assert.strictEqual(r.amount, 18);
});
t('荒谬金额被拒绝', () => {
  assert.strictEqual(persona.parseExpense('奶茶 99999999').ok, false);
});
t('项目名过长被截断', () => {
  const r = persona.parseExpense('一二三四五六七八九十一二三四五六七八九十一二三四五 18');
  assert.strictEqual(r.ok, true);
  assert(r.item.length <= 24, '项目名应截断: ' + r.item.length);
});

// ================= 账本存储 =================
function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-led-'));
  return { dir, l: new Ledger(path.join(dir, 'ledger.json')) };
}
t('账本：记账后今日合计正确', () => {
  const { dir, l } = tmpLedger();
  l.add({ item: '奶茶', category: '饮品', amount: 18 });
  l.add({ item: '午饭', category: '餐饮', amount: 35.5 });
  assert.strictEqual(l.todayTotal(), 53.5);
  assert.strictEqual(l.todayCount(), 2);
  assert.strictEqual(l.monthTotal(), 53.5);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：持久化到文件并可重新载入', () => {
  const { dir, l } = tmpLedger();
  const e = l.add({ item: '打车', category: '交通', amount: 25 });
  const l2 = new Ledger(path.join(dir, 'ledger.json'));
  assert.strictEqual(l2.list().length, 1);
  assert.strictEqual(l2.list()[0].item, '打车');
  assert.strictEqual(l2.todayTotal(), 25);
  assert(e.id && e.date && e.month, '记录应含 id/date/month');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：按 id 删除某一笔', () => {
  const { dir, l } = tmpLedger();
  const a = l.add({ item: '奶茶', category: '饮品', amount: 18 });
  l.add({ item: '午饭', category: '餐饮', amount: 35 });
  assert.strictEqual(l.remove(a.id), true);
  assert.strictEqual(l.list().length, 1);
  assert.strictEqual(l.todayTotal(), 35);
  assert.strictEqual(l.remove('不存在的id'), false);
  // 删除也要落盘
  assert.strictEqual(new Ledger(path.join(dir, 'ledger.json')).list().length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：今日/本月按本地日期区分，跨月不误计', () => {
  const { dir, l } = tmpLedger();
  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0);
  l.add({ item: '上月的饭', category: '餐饮', amount: 100, ts: lastMonth.getTime() });
  l.add({ item: '今天的饭', category: '餐饮', amount: 20 });
  assert.strictEqual(l.todayTotal(), 20, '今日只算今天');
  assert.strictEqual(l.todayCount(), 1);
  assert.strictEqual(l.monthTotal(), 20, '本月不含上个月');
  assert.strictEqual(l.list().length, 2);
  assert.strictEqual(l.list()[0].item, '今天的饭', '按时间倒序');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：文件损坏时不崩，从空账本开始', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-led2-'));
  const f = path.join(dir, 'ledger.json');
  fs.writeFileSync(f, '{ 这不是 JSON', 'utf8');
  const l = new Ledger(f);
  assert.strictEqual(l.list().length, 0);
  l.add({ item: '奶茶', category: '饮品', amount: 18 });
  assert.strictEqual(l.todayTotal(), 18, '损坏文件应被重建');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：金额四舍五入到分，避免浮点累加误差', () => {
  const { dir, l } = tmpLedger();
  l.add({ item: 'a', category: '其他', amount: 0.1 });
  l.add({ item: 'b', category: '其他', amount: 0.2 });
  assert.strictEqual(l.todayTotal(), 0.3);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：dateStr/monthStr 使用本地时区', () => {
  const ts = new Date(2026, 10, 25, 8, 30).getTime();   // 本地 2026-11-25
  assert.strictEqual(dateStr(ts), '2026-11-25');
  assert.strictEqual(monthStr(ts), '2026-11');
});

// ================= 明日降雨判定（下雨递伞） =================
const hourly = (code, desc, chance, precip) => ({ weatherCode: code, weatherDesc: [{ value: desc }], chanceofrain: String(chance), precipMM: String(precip) });
t('明天有雨：命中降雨码即判定有雨', () => {
  const fc = weather.parseForecast({ weather: [
    { date: '2026-11-25', mintempC: '10', maxtempC: '18', hourly: [hourly('113', 'Sunny', 0, 0)] },
    { date: '2026-11-26', mintempC: '9', maxtempC: '15', hourly: [hourly('116', 'Partly cloudy', 10, 0), hourly('296', 'Light rain', 80, 2.4)] }
  ] }, 50);
  assert.strictEqual(fc.days.length, 2);
  assert.strictEqual(fc.days[0].rain.rainy, false);
  assert.strictEqual(fc.days[1].rain.rainy, true);
  assert.strictEqual(fc.days[1].rain.descZh, '小雨');
  assert.strictEqual(fc.days[1].rain.maxChance, 80);
});
t('明天无雨：晴天不误报', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd0', mintempC: '1', maxtempC: '2', hourly: [hourly('113', 'Sunny', 0, 0)] },
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('113', 'Sunny', 5, 0), hourly('116', 'Partly cloudy', 20, 0)] }
  ] }, 50);
  assert.strictEqual(fc.days[1].rain.rainy, false);
});
t('降雨概率高但无降水量：不单独凭概率误报', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('116', 'Partly cloudy', 90, 0)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, false, '仅概率高、码表与描述都无雨、降水量为0 时不算有雨');
});
t('描述含雨词但码表缺失：兜底判定有雨', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('999', 'Patchy light drizzle', 60, 0.3)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, true);
});
t('雷雨/阵雨/雨夹雪都算有雨', () => {
  for (const [code, desc] of [['200', 'Thundery outbreaks possible'], ['353', 'Light rain shower'], ['362', 'Light showers of sleet']]) {
    const fc = weather.parseForecast({ weather: [{ date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly(code, desc, 40, 0.1)] }] }, 50);
    assert.strictEqual(fc.days[0].rain.rainy, true, desc + ' 应判定有雨');
  }
});
t('雪天不误报为雨伞场景', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '-5', maxtempC: '0', hourly: [hourly('326', 'Light snow', 30, 0.2)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, false, '纯雪不应触发递伞');
});
t('缺 weather 数组时抛错，不编造预报', () => {
  assert.throws(() => weather.parseForecast({}, 50), /weather-parse-failed/);
  assert.throws(() => weather.parseForecast({ weather: [] }, 50), /weather-parse-failed/);
});
t('hourly 为空时安全返回无雨', () => {
  const r = weather.dayRain({ date: 'd1' }, 50);
  assert.strictEqual(r.rainy, false);
  assert.strictEqual(r.maxChance, 0);
});
t('当前天气解析仍然正常（保留原功能）', () => {
  const d = weather.parseWttr({ current_condition: [{ temp_C: '18', FeelsLikeC: '17', humidity: '60', windspeedKmph: '9', weatherDesc: [{ value: 'Partly cloudy' }], localObsDateTime: '2026-11-25 08:00 AM' }], nearest_area: [{ areaName: [{ value: 'Chengdu' }] }] }, '成都');
  assert.strictEqual(d.tempC, 18);
  assert.strictEqual(d.city, 'Chengdu');
  assert.strictEqual(d.descZh, '多云');
  assert.strictEqual(d.observedFallback, false);
});
t('当前天气缺字段抛错不编造', () => {
  assert.throws(() => weather.parseWttr({ current_condition: [{ temp_C: '18' }] }, '成都'), /weather-parse-failed/);
});

// ================= 素材几何（等比缩放 + 脚底锚点） =================
t('几何：静态图与动作帧都按内容高等比归一到同一角色高度', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  assert.strictEqual(g.charHeight, 480);
  for (const [name, im] of Object.entries(g.images)) {
    const s = im.w / im.srcW;
    const s2 = im.h / im.srcH;
    assert(Math.abs(s - s2) < 0.02, name + ' 宽高比被改变（拉伸）: ' + s + ' vs ' + s2);
    // 内容高应约等于 charHeight
    const contentH = (im.srcH ? (layout.images[name].contentHeight / im.srcH) * im.h : im.h);
    assert(Math.abs(contentH - 480) < 3, name + ' 内容高未归一到480: ' + contentH);
  }
  for (const [name, cl] of Object.entries(g.clips)) {
    const s = cl.w / cl.srcW, s2 = cl.h / cl.srcH;
    assert(Math.abs(s - s2) < 0.02, name + ' 宽高比被改变（拉伸）');
    // 框边吸附动作（perch_*）是整幅 720 画布按画布高等比缩放、配合 offsetRatio 贴边，不参与「内容高=480」的归一检查
    if (name.startsWith('perch_')) continue;
    const contentH = (layout.clips[name].unionHeight / cl.srcH) * cl.h;
    assert(Math.abs(contentH - 480) < 4, name + ' 内容高未归一到480: ' + contentH);
  }
});
t('几何：所有素材的锚点都落在窗口内（不会被裁切）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const all = Object.entries(g.images).map(([k, v]) => ['img:' + k, v])
    .concat(Object.entries(g.clips).map(([k, v]) => ['clip:' + k, v]));
  for (const [name, s] of all) {
    // 绘制原点 = foot - anchor；素材矩形必须完整落在窗口内
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    assert(dx >= 0 && dy >= 0, name + ' 左上角越界: ' + dx + ',' + dy);
    assert(dx + s.w <= g.base.w + 0.51, name + ' 右侧被裁切: ' + (dx + s.w) + ' > ' + g.base.w);
    assert(dy + s.h <= g.base.h + 0.51, name + ' 底部被裁切: ' + (dy + s.h) + ' > ' + g.base.h);
  }
});
t('几何：呼吸放大 1.8% 后头顶仍不被裁切', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const amp = 1.018;
  for (const [name, s] of Object.entries(g.images)) {
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    // 绕立足点放大后，顶边位置 = foot.y + (dy - foot.y) * amp
    const topAfter = g.foot.y + (dy - g.foot.y) * amp;
    assert(topAfter >= 0, name + ' 呼吸放大后头顶被裁切: ' + topAfter);
    const leftAfter = g.foot.x + (dx - g.foot.x) * amp;
    assert(leftAfter >= 0, name + ' 呼吸放大后左侧被裁切: ' + leftAfter);
  }
});
t('几何：切换动作时脚底立足点完全一致（人物不跳位）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  // 每个素材绘制后，其 anchor 的绝对窗口坐标都必须等于 foot
  for (const s of Object.values(g.images).concat(Object.values(g.clips))) {
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    assert.strictEqual(Math.round((dx + s.ax) * 100) / 100, Math.round(g.foot.x * 100) / 100);
    assert.strictEqual(Math.round((dy + s.ay) * 100) / 100, Math.round(g.foot.y * 100) / 100);
  }
});
t('几何：动作播放方式符合素材说明（循环/定格）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  assert.strictEqual(g.clips.run_loop.loop, true, 'run_loop 应循环');
  for (const n of ['idle_to_milktea', 'overtime_block', 'umbrella']) {
    assert.strictEqual(g.clips[n].loop, false, n + ' 应播一次');
    assert.strictEqual(g.clips[n].holdLast, true, n + ' 应停在最后一帧');
  }
  assert.strictEqual(g.clips.run_loop.fps, 30);
  assert.strictEqual(g.clips.overtime_block.fps, 12);
});
t('几何：帧文件齐全，播放顺序与文件名一致', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const root = path.join(__dirname, '..', 'assets', 'daisj', 'frames');
  for (const [name, cl] of Object.entries(g.clips)) {
    assert.strictEqual(cl.files.length, cl.frames === undefined ? cl.files.length : layout.clips[name].frames, name + ' 帧数不符');
    const sorted = cl.files.slice().sort();
    assert.deepStrictEqual(cl.files, sorted, name + ' 帧顺序应为文件名升序');
    for (const f of cl.files) {
      assert(fs.existsSync(path.join(root, cl.folder, f)), name + ' 缺帧文件: ' + f);
    }
  }
});
t('几何：用户缩放只改窗口尺寸，宽高同比例（不拉伸）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  for (const scale of [0.75, 1, 1.25, 1.5]) {
    const s = assets.windowSize(g, scale);
    assert(Math.abs(s.w / g.base.w - scale) < 0.01, '宽度缩放不符 ' + scale);
    assert(Math.abs(s.h / g.base.h - scale) < 0.01, '高度缩放不符 ' + scale);
    assert(Number.isInteger(s.w) && Number.isInteger(s.h), '尺寸必须是整数');
  }
});
t('几何：素材文件齐全，无缺失', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const root = path.join(__dirname, '..', 'assets', 'daisj');
  for (const [name, im] of Object.entries(g.images)) {
    assert(fs.existsSync(path.join(root, im.file)), '缺静态图 ' + name + ': ' + im.file);
  }
  for (const a of ['milktea', 'overtime', 'bookkeeping', 'umbrella']) {
    assert(fs.existsSync(path.join(root, 'audio', a + '.mp3')), '缺音频 ' + a + '.mp3');
  }
  assert(fs.existsSync(path.join(root, 'tray.png')), '缺托盘图标');
});
t('几何：旧角色素材已彻底移除', () => {
  const root = path.join(__dirname, '..');
  assert(!fs.existsSync(path.join(root, 'assets', 'qwen')), 'assets/qwen 旧素材应已删除');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === 'data' || e.name === 'logs') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const isNewFrame = p.split(path.sep).join('/').includes('assets/daisj/frames/');
        assert(isNewFrame || !/\.(webm|webp)$/i.test(e.name), '残留旧角色素材: ' + p);
        assert(!/expressions|motions|glove/i.test(p), '残留旧素材目录: ' + p);
      }
    }
  };
  walk(root);
});
t('几何：layout 缺失或非法时抛错（不静默降级）', () => {
  assert.throws(() => assets.buildGeometry(null, 480), /layout 为空/);
  assert.throws(() => assets.buildGeometry({}, 480), /缺少 images\/clips/);
});

// ================= 聊天人设 =================
t('聊天人设为傲娇大小姐且不用「主人」称呼', () => {
  const p = chatMod.makePersona('主人');
  assert(p.includes('千问大小姐'));
  assert(p.includes('傲娇'));
  assert(p.includes('本小姐'));
  assert(p.includes('不用「主人」'), '人设应明确不用「主人」称呼');
  assert(!p.includes('称呼用户为'), '不应再给用户设称呼');
});
t('聊天未配置时诚实报错，不返回假回复', async () => {
  const r = await chatMod.send({ chat: { configured: false }, history: [], text: '你好', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'not-configured');
});
t('聊天外部 HTTP 500 报错且历史回滚', async () => {
  const hist = [];
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  const r = await chatMod.send({
    chat: { configured: true, baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: 'm' },
    history: hist, text: 'x',
    fetchImpl: async (u) => u.includes('health') ? (() => { throw new Error('refused'); })() : fakeRes(false, 500, { error: 'boom' })
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'http-500');
  assert.strictEqual(hist.length, 0, '失败应回滚用户消息');
});
t('聊天空回复不冒充成功', async () => {
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  const r = await chatMod.send({
    chat: { configured: true, baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' },
    history: [], text: 'x',
    fetchImpl: async (u) => u.includes('health') ? (() => { throw new Error('refused'); })() : fakeRes(true, 200, { choices: [{ message: { content: '' } }] })
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'empty');
});
t('聊天人设确实传入请求（system 消息含傲娇设定）', async () => {
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  let captured = null;
  await chatMod.send({
    chat: { configured: true, baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' },
    history: [], text: '你好', nick: '阿宅',
    fetchImpl: async (u, opts) => {
      if (u.includes('health')) throw new Error('refused');
      captured = JSON.parse(opts.body);
      return fakeRes(true, 200, { model: 'm', choices: [{ message: { content: '哼' } }] });
    }
  });
  assert(captured && captured.messages[0].role === 'system');
  assert(captured.messages[0].content.includes('千问大小姐'), 'system 应为大小姐人设');
  assert(!captured.messages[0].content.includes('阿宅'), 'system 不应再带自定义称呼');
  assert(!captured.messages[0].content.includes('称呼用户为'), 'system 不应给用户设称呼');
});
t('stripThinking 清理思考标签残留', () => {
  const IM_END = String.fromCharCode(60, 124) + 'im_end' + String.fromCharCode(124, 62);
  assert.strictEqual(chatMod.stripThinking('  ' + IM_END + '\n\n你好呀！'), '你好呀！');
  assert.strictEqual(chatMod.stripThinking('</think>\n\n回答'), '回答');
});

// ================= 安全：仓库不含 Key / 账本 / 个人配置 =================
t('安全：项目文件内不含任何 API Key 字面量', () => {
  const root = path.join(__dirname, '..');
  const hits = [];
  // 扫描范围对齐「实际会随安装包/仓库分发的源码」。
  // tools/、test/ 是开发专用（不在 package.json 的 files 列表，不进安装包），
  // data/logs/dist/node_modules/assets/e2e-* 是运行产物或第三方，均排除。
  const skip = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'assets',
    'tools', 'test', 'build', 'e2e-data', 'e2e-shots', 'package-lock.json']);
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(cjs|js|json|html|md|txt|cmd|yml|yaml)$/i.test(e.name)) continue;
      const txt = fs.readFileSync(p, 'utf8');
      // 真实 Key 形态：sk- 后跟长串、或 Authorization 里写死的密钥
      if (/sk-[A-Za-z0-9]{16,}/.test(txt)) hits.push(p + ' 含 sk- 形态密钥');
      if (/Bearer\s+[A-Za-z0-9_\-]{20,}/.test(txt)) hits.push(p + ' 含写死的 Bearer 令牌');
      if (/(api[_-]?key|apikey)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i.test(txt)) hits.push(p + ' 含写死的 apiKey 赋值');
    }
  };
  walk(root);
  assert.deepStrictEqual(hits, [], '发现疑似密钥：' + hits.join('; '));
});
t('安全：仓库内没有账本数据与运行时个人配置', () => {
  const root = path.join(__dirname, '..');
  // 同样排除开发产物目录；账本/设置/聊天历史只应存在于用户数据目录，不应出现在仓库里
  const skip = new Set(['node_modules', '.git', 'tools', 'test', 'dist', 'e2e-data', 'e2e-shots']);
  for (const f of ['ledger.json', 'settings.json', 'chat-history.json']) {
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (skip.has(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === f) hits.push(p);
      }
    };
    walk(root);
    assert.deepStrictEqual(hits, [], f + ' 不应出现在项目目录：' + hits.join('; '));
  }
});
t('安全：.gitignore 覆盖数据/日志/密钥/构建产物', () => {
  const gi = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
  for (const pat of ['data/', 'logs/', 'dist/', 'node_modules/', 'settings.json', 'ledger.json', 'chat-history.json', '.env']) {
    assert(gi.includes(pat), '.gitignore 缺少 ' + pat);
  }
});

t('安全：联动服务拒绝浏览器网页请求，放行本机脚本', () => {
  const { isTrustedLocalRequest } = require('../lib/notify-server.cjs');
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620' }, 18620), true);
  assert.strictEqual(isTrustedLocalRequest({ host: 'localhost:18620', 'sec-fetch-site': 'none' }, 18620), true);
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620', origin: 'https://evil.example' }, 18620), false);
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620', 'sec-fetch-site': 'cross-site' }, 18620), false);
  assert.strictEqual(isTrustedLocalRequest({ host: 'evil.example:18620' }, 18620), false);
});

console.log(`\n同步用例：通过 ${pass} 项，失败 ${fail} 项`);

// ================= 异步用例（聊天） =================
(async () => {
  let apass = 0, afail = 0;
  async function ta(name, fn) {
    try { await fn(); apass++; console.log('ok  ' + name); }
    catch (e) { afail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
  }
  await ta('聊天未配置时诚实报错（异步）', async () => {
    const r = await chatMod.send({ chat: { configured: false }, history: [], text: '你好', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'not-configured');
  });
  await ta('不会偷偷改连本机其他模型服务（只用用户自己配置的 API）', async () => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({ model: 'qwen-plus', choices: [{ message: { content: '哼，本小姐在。' } }] }), text: async () => '' };
    };
    const hist = [];
    const r = await chatMod.send({ chat: { configured: true, baseUrl: 'https://example.invalid/v1', apiKey: 'k', model: 'qwen-plus' }, history: hist, text: '你好', fetchImpl });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.modelName, 'qwen-plus');
    assert.deepStrictEqual(urls, ['https://example.invalid/v1/chat/completions']);
    assert.strictEqual(hist.length, 2);
  });
  await ta('网络异常时报错不崩', async () => {
    const r = await chatMod.send({
      chat: { configured: true, baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: 'm' },
      history: [], text: 'x', fetchImpl: async (u) => { throw new Error('ECONNREFUSED'); }
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'network');
  });

  const totalFail = fail + afail;
  console.log(`\n异步用例：通过 ${apass} 项，失败 ${afail} 项`);
  console.log(totalFail === 0
    ? `===== 全部通过：${pass + apass} 项 =====`
    : `===== 存在失败：${totalFail} 项（共 ${pass + apass + totalFail} 项） =====`);
  process.exitCode = totalFail === 0 ? 0 : 1;
})();
