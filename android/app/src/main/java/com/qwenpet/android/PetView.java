package com.qwenpet.android;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.LruCache;
import android.view.View;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 千问大小姐的画布：所有动作帧都预先对齐到同一张画布（脚底在同一点、角色同高），
 * 这里只需整张等比绘制，切动作不跳位、logo 不变形。
 * 帧按需解码 + LRU 缓存（约 40MB），手机内存吃得消。
 */
public class PetView extends View {
    private static final String TAG = "QwenPetView";

    public interface OnClipEnd { void onEnd(String clip); }

    private final Map<String, String[]> clipFiles = new HashMap<>();
    private final Map<String, Integer> clipFps = new HashMap<>();
    private final LruCache<String, Bitmap> cache = new LruCache<String, Bitmap>(40 * 1024 * 1024) {
        @Override protected int sizeOf(String k, Bitmap b) { return b.getByteCount(); }
    };
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
    private final Rect dst = new Rect();
    private final Handler handler = new Handler(Looper.getMainLooper());

    private String clip = "idle";
    private boolean loop = true, holdLast = false, breath = true, flip = false;
    private long startMs = SystemClock.uptimeMillis();
    private boolean ended = false;
    private OnClipEnd onEnd;
    private boolean running = false;

    private final Runnable frameTick = new Runnable() {
        @Override public void run() {
            if (!running) return;
            invalidate();
            handler.postDelayed(this, 1000 / 24);
        }
    };

    public PetView(Context c) {
        super(c);
        setLayerType(LAYER_TYPE_HARDWARE, null);
        scanAssets();
    }

    private void scanAssets() {
        try {
            String[] clips = getContext().getAssets().list("daisj/frames");
            if (clips != null) for (String name : clips) {
                String[] files = getContext().getAssets().list("daisj/frames/" + name);
                if (files == null || files.length == 0) continue;
                List<String> imgs = new ArrayList<>();
                for (String f : files) if (f.endsWith(".webp") || f.endsWith(".png")) imgs.add(f);
                String[] arr = imgs.toArray(new String[0]);
                Arrays.sort(arr);
                clipFiles.put(name, arr);
                clipFps.put(name, name.equals("run_loop") ? 30 : 12);
            }
        } catch (Exception e) { Log.e(TAG, "scan assets", e); }
    }

    public boolean hasClip(String name) { return clipFiles.containsKey(name); }

    /** 动作时长（毫秒）；静态图返回 0 */
    public long clipMs(String name) {
        String[] f = clipFiles.get(name);
        Integer fps = clipFps.get(name);
        if (f == null || fps == null) return 0;
        return f.length * 1000L / fps;
    }

    public void setOnClipEnd(OnClipEnd l) { onEnd = l; }

    /** 播放动作。name="idle" 或静态图名时显示 images/<name>.webp。 */
    public void play(String name, boolean loop, boolean holdLast, boolean flip) {
        this.clip = name; this.loop = loop; this.holdLast = holdLast; this.flip = flip;
        this.breath = !clipFiles.containsKey(name);
        this.startMs = SystemClock.uptimeMillis();
        this.ended = false;
        invalidate();
    }

    public String current() { return clip; }

    public void start() { if (!running) { running = true; handler.post(frameTick); } }
    public void stop() { running = false; handler.removeCallbacks(frameTick); }

    public void release() {
        stop();
        cache.evictAll();
    }

    private Bitmap load(String path) {
        Bitmap b = cache.get(path);
        if (b != null) return b;
        try (InputStream is = getContext().getAssets().open(path)) {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inPreferredConfig = Bitmap.Config.ARGB_8888;
            b = BitmapFactory.decodeStream(is, null, o);
            if (b != null) cache.put(path, b);
        } catch (Exception e) { Log.w(TAG, "decode " + path + ": " + e.getMessage()); }
        return b;
    }

    @Override protected void onDraw(Canvas c) {
        Bitmap b;
        String[] files = clipFiles.get(clip);
        if (files != null) {
            int fps = clipFps.get(clip);
            long el = SystemClock.uptimeMillis() - startMs;
            int idx = (int) (el * fps / 1000);
            if (idx >= files.length) {
                if (loop) idx = idx % files.length;
                else {
                    idx = files.length - 1;
                    if (!ended) {
                        ended = true;
                        final String done = clip;
                        if (onEnd != null) handler.post(() -> onEnd.onEnd(done));
                    }
                    if (!holdLast && ended) idx = files.length - 1;
                }
            }
            b = load("daisj/frames/" + clip + "/" + files[idx]);
        } else {
            b = load("daisj/images/" + clip + ".webp");
            if (b == null) b = load("daisj/images/idle.webp");
        }
        if (b == null) return;
        int w = getWidth(), h = getHeight();
        float s = Math.min(w / (float) b.getWidth(), h / (float) b.getHeight());
        int dw = Math.round(b.getWidth() * s), dh = Math.round(b.getHeight() * s);
        int left = (w - dw) / 2, top = h - dh;
        c.save();
        if (breath) {
            float ph = (SystemClock.uptimeMillis() % 3400) / 3400f;
            float k = 1f + 0.018f * (0.5f - 0.5f * (float) Math.cos(ph * Math.PI * 2));
            c.scale(k, k, w / 2f, h);
        }
        if (flip) c.scale(-1f, 1f, w / 2f, 0);
        dst.set(left, top, left + dw, top + dh);
        c.drawBitmap(b, null, dst, paint);
        c.restore();
    }
}
