package com.qwenpet.android;

import java.util.List;

/**
 * 抛掷速度估算（纯 Java，可单测）。
 * 时间戳一律用 long（毫秒）——float 存 System.currentTimeMillis()/uptimeMillis 级数值
 * 只有 24 位尾数（约 16.7M），误差达 ±128ms，会把 100ms 采样窗口整个吞掉导致速度必错。
 */
public class ThrowEstimator {

    public static class Sample {
        public final float x, y;
        public final long tMs; // 来自 MotionEvent.getEventTime()（uptimeMillis 基准）
        public Sample(float x, float y, long tMs) { this.x = x; this.y = y; this.tMs = tMs; }
    }

    public static final long WINDOW_MS = 100;
    public static final float MAX_SPEED = 12000f; // px/s 上限，防异常甩值

    /** 取最近 WINDOW_MS 窗口内的首末样本估算速度 [vx, vy]（px/s）。样本不足返回 0。 */
    public static float[] velocity(List<Sample> samples) {
        if (samples == null || samples.size() < 2) return new float[]{0f, 0f};
        Sample last = samples.get(samples.size() - 1);
        Sample first = samples.get(0);
        for (int i = samples.size() - 2; i >= 0; i--) {
            Sample s = samples.get(i);
            if (last.tMs - s.tMs >= WINDOW_MS) { first = s; break; }
            first = s;
        }
        long dtMs = last.tMs - first.tMs;
        if (dtMs <= 1) return new float[]{0f, 0f};
        float dt = dtMs / 1000f;
        float vx = (last.x - first.x) / dt;
        float vy = (last.y - first.y) / dt;
        float sp = (float) Math.hypot(vx, vy);
        if (sp > MAX_SPEED) { vx = vx / sp * MAX_SPEED; vy = vy / sp * MAX_SPEED; }
        return new float[]{vx, vy};
    }
}
