package com.qwenpet.android;

import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;

/** ThrowEstimator 纯 Java 单测：窗口选择、float 精度回归、异常输入、上限。 */
public class ThrowEstimatorTest {

    private List<ThrowEstimator.Sample> line(float x0, float x1, long t0, long t1, int n) {
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            double f = n == 1 ? 0 : i / (double) (n - 1);
            s.add(new ThrowEstimator.Sample((float) (x0 + (x1 - x0) * f), 0, Math.round(t0 + (t1 - t0) * f)));
        }
        return s;
    }

    @Test
    public void velocityFromWindow() {
        List<ThrowEstimator.Sample> s = line(0, 300, 1000, 1200, 11); // 300px / 200ms
        float[] v = ThrowEstimator.velocity(s);
        assertEquals(1500f, v[0], 60f);
        assertEquals(0f, v[1], 1f);
    }

    @Test
    public void windowPicksLast100msOnly() {
        // 前 300ms 缓慢移动 10px，最后 100ms 快速移动 200px → 速度应≈2000px/s，而非全程平均
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        s.add(new ThrowEstimator.Sample(0, 0, 0));
        s.add(new ThrowEstimator.Sample(5, 0, 150));
        s.add(new ThrowEstimator.Sample(10, 0, 300));
        s.add(new ThrowEstimator.Sample(110, 0, 350));
        s.add(new ThrowEstimator.Sample(210, 0, 400));
        float[] v = ThrowEstimator.velocity(s);
        assertEquals(2000f, v[0], 300f);
    }

    /** float 精度回归：uptimeMillis 级时间戳（~1.79e12）差值 100ms 必须保留。 */
    @Test
    public void longTimestampKeepsSubWindowPrecision() {
        long t0 = 1793211077000L; // 真实 uptimeMillis 量级
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        s.add(new ThrowEstimator.Sample(0, 0, t0));
        s.add(new ThrowEstimator.Sample(50, 0, t0 + 50));
        s.add(new ThrowEstimator.Sample(150, 0, t0 + 100));
        float[] v = ThrowEstimator.velocity(s);
        // 150px / 100ms = 1500 px/s；若用 float 存时间戳，100ms 会被吞掉 → 速度为 0 或 NaN
        assertEquals(1500f, v[0], 2f);
        assertFalse(Float.isNaN(v[0]));
        assertFalse(Float.isInfinite(v[0]));
    }

    @Test
    public void insufficientSamplesZero() {
        assertEquals(0f, ThrowEstimator.velocity(null)[0], 0f);
        assertEquals(0f, ThrowEstimator.velocity(new ArrayList<>())[0], 0f);
        List<ThrowEstimator.Sample> one = new ArrayList<>();
        one.add(new ThrowEstimator.Sample(5, 5, 100));
        assertEquals(0f, ThrowEstimator.velocity(one)[0], 0f);
    }

    @Test
    public void sameTimestampZero() {
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        s.add(new ThrowEstimator.Sample(0, 0, 500));
        s.add(new ThrowEstimator.Sample(100, 0, 500));
        float[] v = ThrowEstimator.velocity(s);
        assertEquals(0f, v[0], 0f); // dt<=1ms 视为不可估
    }

    @Test
    public void speedClamped() {
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        s.add(new ThrowEstimator.Sample(0, 0, 0));
        s.add(new ThrowEstimator.Sample(100000, 0, 10)); // 荒谬速度
        float[] v = ThrowEstimator.velocity(s);
        assertTrue(v[0] <= ThrowEstimator.MAX_SPEED + 0.01f);
    }

    @Test
    public void verticalThrow() {
        List<ThrowEstimator.Sample> s = new ArrayList<>();
        s.add(new ThrowEstimator.Sample(0, 0, 0));
        s.add(new ThrowEstimator.Sample(0, -400, 200)); // 上抛
        float[] v = ThrowEstimator.velocity(s);
        assertEquals(-2000f, v[1], 40f);
    }
}
