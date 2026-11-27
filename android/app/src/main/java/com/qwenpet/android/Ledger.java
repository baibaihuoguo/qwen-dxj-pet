package com.qwenpet.android;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 记账逻辑（纯 Java，可单测）：解析「奶茶 18」「午饭花了35」这类话、归类、算今天/本月合计、生成傲娇吐槽。
 * 存储由 LedgerStore 负责（手机本地 SharedPreferences），这里只管数据。
 */
public final class Ledger {

    public static final class Entry {
        public final String id;
        public final long ts;
        public final String item;
        public final String category;
        public final double amount;

        public Entry(String id, long ts, String item, String category, double amount) {
            this.id = id; this.ts = ts; this.item = item; this.category = category; this.amount = amount;
        }
    }

    public static final class Parsed {
        public final boolean ok;
        public final String item;
        public final String category;
        public final double amount;
        public final String reason;

        Parsed(boolean ok, String item, String category, double amount, String reason) {
            this.ok = ok; this.item = item; this.category = category; this.amount = amount; this.reason = reason;
        }
    }

    private static final String[][] CATEGORY_KEYWORDS = {
            {"饮品", "奶茶", "咖啡", "拿铁", "美式", "饮料", "果汁", "可乐", "雪碧", "茶", "水", "酒", "啤酒", "星巴克", "瑞幸", "喜茶", "蜜雪"},
            {"餐饮", "早饭", "早餐", "午饭", "午餐", "晚饭", "晚餐", "夜宵", "宵夜", "外卖", "吃饭", "饭", "面", "粉", "火锅", "烧烤", "零食", "小吃", "快餐", "食堂", "水果", "蛋糕", "面包", "汉堡", "披萨", "寿司", "便当", "餐"},
            {"交通", "打车", "滴滴", "出租车", "地铁", "公交", "高铁", "火车", "飞机", "机票", "车票", "加油", "油费", "停车", "过路费", "共享单车", "交通"},
            {"购物", "衣服", "裤子", "裙子", "鞋", "包包", "化妆品", "护肤", "口红", "数码", "手机", "电脑", "键盘", "耳机", "书", "文具", "日用品", "超市", "淘宝", "京东", "拼多多", "购物"},
            {"娱乐", "电影", "游戏", "氪金", "唱歌", "ktv", "旅游", "门票", "展览", "演出", "剧本杀", "健身", "运动", "娱乐"},
            {"居家", "房租", "水电", "电费", "水费", "燃气", "物业", "网费", "话费", "流量", "宽带", "家具", "家电", "居家"}
    };

    private static final Pattern NUM = Pattern.compile("\\d+(?:\\.\\d+)?");
    private static final Random RND = new Random();

    private Ledger() {}

    public static String categorize(String item) {
        String s = item == null ? "" : item.toLowerCase(Locale.ROOT);
        if (s.isEmpty()) return "其他";
        for (String[] row : CATEGORY_KEYWORDS) {
            for (int i = 1; i < row.length; i++) if (s.contains(row[i])) return row[0];
        }
        return "其他";
    }

    public static Parsed parse(String text) {
        String raw = text == null ? "" : text.trim();
        if (raw.isEmpty()) return new Parsed(false, null, null, 0, "empty");
        StringBuilder sb = new StringBuilder();
        for (char c : raw.toCharArray()) {
            if (c >= '０' && c <= '９') sb.append((char) (c - '０' + '0'));
            else if (c == '．') sb.append('.');
            else sb.append(c);
        }
        String norm = sb.toString();
        Matcher m = NUM.matcher(norm);
        if (!m.find()) return new Parsed(false, null, null, 0, "no-amount");
        double amount = Math.round(Double.parseDouble(m.group()) * 100) / 100.0;
        if (!(amount > 0)) return new Parsed(false, null, null, 0, "bad-amount");
        if (amount > 10000000) return new Parsed(false, null, null, 0, "too-large");
        String item = norm.substring(0, m.start()) + " " + norm.substring(m.end());
        item = item.replaceAll("\\d+(?:\\.\\d+)?", " ")
                .replaceAll("[￥¥$€£]", " ")
                .replaceAll("(块钱|块|元|人民币|软妹币|毛|角|rmb|RMB|钱)", " ")
                .replaceAll("(花掉|花了|花费|用掉|用了|消费|支出|付了|付|共计|合计|共|大约|大概|差不多|刚好|正好)", " ")
                .replaceAll("(今天|昨天|刚才|刚刚|上午|下午|晚上|中午|早上)", " ")
                .replaceAll("[:：,，。.!！?？、;；\\-\\s]+", " ")
                .trim();
        if (item.isEmpty()) item = "未命名开销";
        if (item.length() > 24) item = item.substring(0, 24);
        return new Parsed(true, item, categorize(item), amount, null);
    }

    public static String money(double v) {
        if (Math.abs(v - Math.rint(v)) < 1e-9) return String.valueOf((long) Math.rint(v));
        return String.valueOf(Math.round(v * 100) / 100.0);
    }

    static boolean sameDay(long a, long b) {
        Calendar x = Calendar.getInstance(), y = Calendar.getInstance();
        x.setTimeInMillis(a); y.setTimeInMillis(b);
        return x.get(Calendar.YEAR) == y.get(Calendar.YEAR) && x.get(Calendar.DAY_OF_YEAR) == y.get(Calendar.DAY_OF_YEAR);
    }

    static boolean sameMonth(long a, long b) {
        Calendar x = Calendar.getInstance(), y = Calendar.getInstance();
        x.setTimeInMillis(a); y.setTimeInMillis(b);
        return x.get(Calendar.YEAR) == y.get(Calendar.YEAR) && x.get(Calendar.MONTH) == y.get(Calendar.MONTH);
    }

    public static double totalOn(List<Entry> list, long now, boolean month) {
        double t = 0;
        for (Entry e : list) if (month ? sameMonth(e.ts, now) : sameDay(e.ts, now)) t += e.amount;
        return Math.round(t * 100) / 100.0;
    }

    public static List<Entry> newestFirst(List<Entry> list) {
        List<Entry> out = new ArrayList<>(list);
        out.sort((a, b) -> Long.compare(b.ts, a.ts));
        return out;
    }

    /** 傲娇吐槽：按类别挑一句，再报今天合计；单笔 ≥200 元再加一句。 */
    public static String comment(String item, String category, double amount, double totalToday, String nick) {
        String a = money(amount), t = money(totalToday);
        String[] pool;
        switch (category) {
            case "饮品": pool = new String[]{"又是{item}？{a}元……本小姐记下了，不许再喝了！", "{item}{a}元，你是有多爱喝甜的。"}; break;
            case "餐饮": pool = new String[]{"{item}{a}元，嗯，吃饭本小姐就不说你了。", "{item}花了{a}元？吃得挺好嘛。"}; break;
            case "交通": pool = new String[]{"{item}{a}元，记好了。路上小心。", "{item}{a}元……下次早点出门就能省了。"}; break;
            case "购物": pool = new String[]{"{item}{a}元！又乱花钱了！", "买{item}花了{a}元？哼，本小姐记在小本子上了。"}; break;
            case "娱乐": pool = new String[]{"{item}{a}元，玩得开心就好……才怪，记下了！", "{item}{a}元，适可而止哦。"}; break;
            default: pool = new String[]{"{item}{a}元，本小姐记下了。", "{item}花了{a}元，哼，记在小本子上了。"}; break;
        }
        String s = pool[RND.nextInt(pool.length)].replace("{item}", item).replace("{a}", a);
        s = Lines.fill(s, nick) + " 今天一共花了" + t + "元。";
        if (amount >= 200) s += " " + Lines.fill(a + "元！你冷静一点！", nick);
        return s;
    }
}
