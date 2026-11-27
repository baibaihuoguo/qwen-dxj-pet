package com.qwenpet.android;

import android.content.Context;
import android.content.SharedPreferences;

/** 设置项（全部存在手机本地）。 */
public final class Prefs {
    private Prefs() {}

    static final String FILE = "qwenpet_cfg";
    /** 动作帧统一画布尺寸（由素材预处理脚本生成，宽高比用于窗口大小） */
    static final int CANVAS_W = 560, CANVAS_H = 600;

    static SharedPreferences get(Context c) {
        return c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String nick(SharedPreferences sp) { return "你"; }  // 不再使用「主人」等称呼，也不提供称呼设置
    /** 大小：20%~150%，默认 100%（对应约 170dp 高） */
    static float scale(SharedPreferences sp) { return Math.max(0.2f, Math.min(1.5f, sp.getInt("scalePct", 100) / 100f)); }
    static int volume(SharedPreferences sp) { return Math.max(0, Math.min(100, sp.getInt("volume", 80))); }
    static int milkteaMinutes(SharedPreferences sp) { return Math.max(1, Math.min(1440, sp.getInt("milkteaMin", 60))); }
    static String offWork(SharedPreferences sp) { return validTime(sp.getString("offWork", "18:00"), "18:00"); }
    static String rainTime(SharedPreferences sp) { return validTime(sp.getString("rainTime", "17:30"), "17:30"); }
    static boolean rainOn(SharedPreferences sp) { return sp.getBoolean("rainOn", true); }
    static String city(SharedPreferences sp) { String s = sp.getString("city", "成都"); return s.trim().isEmpty() ? "成都" : s.trim(); }

    /** 把「9:5」「09:05」这样的输入规整成 HH:mm，非法返回默认值 */
    static String validTime(String s, String def) {
        if (s == null) return def;
        String[] p = s.trim().replace('：', ':').split(":");
        if (p.length != 2) return def;
        try {
            int h = Integer.parseInt(p[0].trim()), m = Integer.parseInt(p[1].trim());
            if (h < 0 || h > 23 || m < 0 || m > 59) return def;
            return String.format(java.util.Locale.ROOT, "%02d:%02d", h, m);
        } catch (NumberFormatException e) { return def; }
    }
}
