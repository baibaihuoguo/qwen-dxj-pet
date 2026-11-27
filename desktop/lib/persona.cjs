// 千问大小姐 · 台词库
// 台词不带称呼，需要时直接用「你」。
// 人设：傲娇的千问大小姐。语气要点——嘴硬心软、自称「本小姐」、
// 关心藏在嫌弃里，绝不直白撒娇。
'use strict';

/** 点击（摸一摸）时的随机台词 */
const CLICK_LINES = [
  '哼，本小姐才没有在等你呢。',
  '今天也要好好工作哦，别偷懒。',
  '真是的……突然摸头，本小姐会不好意思的啦。',
  '手别乱摸，帽子会歪的！',
  '难得你主动找我，说吧，又有什么事？',
  '本小姐可不是闲着的，只是刚好在休息而已。',
  '你手上的活做完了吗，就在这里戳我。',
  '哼，看在你这么诚恳的份上，就让你摸一下。',
  '别误会，本小姐只是站在这里晒太阳。',
  '盯着本小姐看这么久，是想挨骂吗？'
];

/** 被拖动时 */
const DRAG_LINES = [
  '哇——放本小姐下来！',
  '你这是在绑架知道吗！',
  '轻一点轻一点，本小姐的帽子！',
  '哼，被你拎着走，真是丢脸……'
];

/** 被甩出去 / 撞墙落地 */
const THROW_LINES = [
  '呀啊——！你这个笨蛋！',
  '本小姐的头……哼，才没有摔疼。',
  '你最好给本小姐一个解释！',
  '呜……下次再这样，本小姐就不理你了。'
];

/** 多只互相碰撞 */
const COLLIDE_LINES = [
  '哎呀，撞到本小姐了！',
  '挤什么挤，另一个本小姐也太没礼貌了。',
  '哼，连站位都要抢，真是的。'
];

/** 送奶茶（配合 idle_to_milktea 动作） */
const MILKTEA_LINES = [
  '辛苦啦，喝点奶茶吧。'
];

/** 下班拦截 · 拦住时（配合 overtime_block） */
const BLOCK_LINES = [
  '不许加班了！'
];

/** 下班拦截 · 被放行时 */
const BLOCK_RELEASE_LINES = [
  '哼，就这一次哦。'
];

/** 下雨递伞（配合 umbrella 动作） */
const TASK_DONE_LINE = '我做完了，快来看看！';
const TASK_HELP_LINE = '救救我，需要你来看一下！';

const UMBRELLA_LINES = [
  '明天有雨，记得带伞哦。'
];

/** 记账吐槽模板：按类别分组，{item}=项目 {amount}=金额 {total}=今日合计 */
const LEDGER_LINES = {
  '餐饮': [
    '又吃了{item}，花了{amount}元……今天已经吃掉{total}元了，哼。',
    '{item}{amount}元？本小姐倒要看看好不好吃。今日餐饮共{total}元。',
    '记下了，{item}{amount}元。今天累计花了{total}元，胃和钱包都要注意啊。'
  ],
  '饮品': [
    '{item}{amount}元……你今天喝掉的钱加起来有{total}元了，少喝点啦。',
    '哼，又是{item}。今日合计{total}元，本小姐可都记着呢。',
    '{item}，{amount}元，记下。今天一共花{total}元，糖分超标警告。'
  ],
  '交通': [
    '{item}{amount}元，出行开销记上了。今天累计{total}元。',
    '哼，又到处乱跑，{item}花了{amount}元，今日共{total}元。',
    '{item}{amount}元已记录。今天交通费加其他一共{total}元了。'
  ],
  '购物': [
    '{item}就要{amount}元？今天已经花掉{total}元了，手别太松。',
    '记下了：{item}{amount}元。哼，你今天累计消费{total}元。',
    '{item}{amount}元……本小姐先记着。今日合计{total}元，看清楚了吗？'
  ],
  '娱乐': [
    '玩{item}花了{amount}元，今天一共{total}元，开心归开心，钱包在哭哦。',
    '{item}{amount}元，记下。今日娱乐加其他共{total}元。',
    '哼，还有心思{item}。{amount}元记好了，今天累计{total}元。'
  ],
  '居家': [
    '{item}{amount}元，家用开销本小姐也帮你记着。今日合计{total}元。',
    '记下{item}{amount}元。今天一共花了{total}元。',
    '{item}花{amount}元……会过日子是好事，但今天已经{total}元了。'
  ],
  '其他': [
    '{item}{amount}元，记下了。今天累计{total}元。',
    '哼，「{item}」也算开销？{amount}元记账完毕，今日共{total}元。',
    '{item}，{amount}元。今日合计{total}元，你自己心里有数就好。'
  ]
};

/** 记账金额过大时的追加吐槽（阈值可调） */
const LEDGER_BIG_LINES = [
  '{amount}元！你疯了吗！',
  '这一笔就{amount}元……本小姐需要冷静一下。',
  '{amount}元可不是小数目，想清楚了吗？'
];

/** 记账解析失败时的提示 */
const LEDGER_PARSE_FAIL = [
  '本小姐没看懂……写成「奶茶 18」这样嘛。',
  '哼，连金额都不写，本小姐怎么记账？',
  '至少要告诉本小姐花了多少钱呀。'
];

/** 账本为空时（查看账本） */
const LEDGER_EMPTY = '今天还没有记账，你是忘记花钱了吗？';

/** 分类关键词 → 类别。按数组顺序匹配，命中即止。 */
const CATEGORY_KEYWORDS = [
  ['饮品', ['奶茶', '咖啡', '拿铁', '美式', '饮料', '果汁', '可乐', '雪碧', '茶', '水', '酒', '啤酒', '奶茶店', '星巴克', '瑞幸', '喜茶', '蜜雪']],
  ['餐饮', ['早饭', '早餐', '午饭', '午餐', '晚饭', '晚餐', '夜宵', '宵夜', '外卖', '吃饭', '饭', '面', '粉', '火锅', '烧烤', '零食', '小吃', '快餐', '食堂', '水果', '蛋糕', '面包', '汉堡', '披萨', '寿司', '便当', '餐']],
  ['交通', ['打车', '滴滴', '出租车', '地铁', '公交', '高铁', '火车', '飞机', '机票', '车票', '加油', '油费', '停车', '过路费', '骑车', '共享单车', '交通']],
  ['购物', ['衣服', '裤子', '裙子', '鞋', '包包', '化妆品', '护肤', '口红', '数码', '手机', '电脑', '键盘', '耳机', '书', '文具', '日用品', '超市', '淘宝', '京东', '拼多多', '购物']],
  ['娱乐', ['电影', '游戏', '氪金', '唱歌', 'ktv', '旅游', '门票', '展览', '演出', '剧本杀', '健身', '运动', '娱乐']],
  ['居家', ['房租', '水电', '电费', '水费', '燃气', '物业', '网费', '话费', '流量', '宽带', '家具', '家电', '居家']]
];

/**
 * 按项目名推断类别。
 * @param {string} item 消费项目名（如「奶茶」「午饭」）
 * @returns {string} 类别名（饮品/餐饮/交通/购物/娱乐/居家/其他）
 */
function categorize(item) {
  const s = String(item || '').toLowerCase();
  if (!s) return '其他';
  for (const [cat, words] of CATEGORY_KEYWORDS) {
    for (const w of words) {
      if (s.includes(w.toLowerCase())) return cat;
    }
  }
  return '其他';
}

/**
 * 解析自然语言记账，如「奶茶 18」「午饭花了35」「打车 25.5 元」。
 * 规则：取第一个数字（支持小数）为金额；剔除数字、金额单位与「花了」等动词后剩余文本为项目名。
 * @param {string} text 用户输入
 * @returns {{ok:true,item:string,category:string,amount:number}|{ok:false,reason:string}}
 */
function parseExpense(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };

  // 金额：第一个数字（可带小数）。支持全角数字与「￥/¥」。
  const normalized = raw
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.');
  const numMatch = normalized.match(/\d+(?:\.\d+)?/);
  if (!numMatch) return { ok: false, reason: 'no-amount' };
  const amount = Math.round(parseFloat(numMatch[0]) * 100) / 100;
  if (!(amount > 0)) return { ok: false, reason: 'bad-amount' };
  if (amount > 10000000) return { ok: false, reason: 'amount-too-large' };

  // 项目名：去掉金额数字、货币符号、金额单位、常见动词与连接词、标点
  let item = normalized
    .replace(numMatch[0], ' ')                    // 去掉金额本身
    .replace(/\d+(?:\.\d+)?/g, ' ')               // 去掉其它数字（如「2杯奶茶18」）
    .replace(/[￥¥$€£]/g, ' ')
    .replace(/(块钱|块|元|人民币|软妹币|大洋|毛|角|分|rmb|RMB|钱)/gi, ' ')
    .replace(/(花掉|花了|花费|用掉|用了|消费|支出|付了|付|共计|合计|共|计|大约|大概|差不多|接近|刚好|正好)/g, ' ')
    .replace(/(今天|昨天|刚才|刚刚|上午|下午|晚上|中午|早上)/g, ' ')
    .replace(/[:：,，。.!！?？、;；\-\s]+/g, ' ')
    .trim();

  if (!item) item = '未命名开销';
  if (item.length > 24) item = item.slice(0, 24);

  return { ok: true, item, category: categorize(item), amount };
}

/** 把台词里的 {nick} 等占位符替换掉 */
function fill(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
}

function pick(list) {
  if (!list || !list.length) return '';
  return list[Math.floor(Math.random() * list.length)];
}

/** 生成记账吐槽：按类别取模板，金额偏大时追加一句 */
function ledgerComment(opts) {
  const { item, amount, category, totalToday, nick } = opts;
  const bigThreshold = opts.bigThreshold || 200;
  const pool = LEDGER_LINES[category] || LEDGER_LINES['其他'];
  let text = fill(pick(pool), {
    item, amount: fmtMoney(amount), total: fmtMoney(totalToday), nick
  });
  if (amount >= bigThreshold) {
    text += ' ' + fill(pick(LEDGER_BIG_LINES), { amount: fmtMoney(amount), nick });
  }
  return text;
}

/** 金额格式化：整数不带小数点，小数最多两位 */
function fmtMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

module.exports = {
  CLICK_LINES, DRAG_LINES, THROW_LINES, COLLIDE_LINES, MILKTEA_LINES,
  BLOCK_LINES, BLOCK_RELEASE_LINES, UMBRELLA_LINES, TASK_DONE_LINE, TASK_HELP_LINE,
  LEDGER_PARSE_FAIL, LEDGER_EMPTY, LEDGER_BIG_LINES,
  CATEGORY_KEYWORDS, categorize, parseExpense, ledgerComment, fmtMoney, fill, pick
};
