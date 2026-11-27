package com.qwenpet.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Random;

/**
 * 千问大小姐 · 手机悬浮窗服务。
 * 支持：
 * 1. 多只物理弹跳（最多 4 只）：甩出去带重力抛物线、四边弹跳、互相碰撞弹开吐槽；
 * 2. 单击说话 + 轻跳互动；长按或双击呼出悬浮快捷功能条（记一笔、送奶茶、再来一只、看账本、下班拦屏、收起）；
 * 3. 原地悬浮记账弹窗，不用切出当前 App；
 * 4. 手机端下班全屏蓝雾拦屏（硬点遮罩傲娇抱怨，点大小姐或拖开放行，10 分钟安全保险）。
 */
public class PetService extends Service {
    private static final String TAG = "QwenPetService";
    private static final int MAX_PETS = 4;

    public static final String ACTION_START = "com.qwenpet.android.START";
    public static final String ACTION_STOP = "com.qwenpet.android.STOP";
    public static final String ACTION_HIDE = "com.qwenpet.android.HIDE";
    public static final String ACTION_SHOW = "com.qwenpet.android.SHOW";
    public static final String ACTION_RELOAD = "com.qwenpet.android.RELOAD";
    public static final String ACTION_MILKTEA = "com.qwenpet.android.MILKTEA";
    public static final String ACTION_OVERTIME = "com.qwenpet.android.OVERTIME";
    public static final String ACTION_UMBRELLA = "com.qwenpet.android.UMBRELLA";
    public static final String ACTION_LEDGER = "com.qwenpet.android.LEDGER";
    public static final String ACTION_SPAWN = "com.qwenpet.android.SPAWN";
    public static final String ACTION_CLEAR_EXTRA = "com.qwenpet.android.CLEAR_EXTRA";
    public static final String ACTION_QUICK_LEDGER = "com.qwenpet.android.QUICK_LEDGER";
    public static final String EXTRA_TEXT = "text";

    private static final int COLOR_INDIGO = Color.parseColor("#2B356A");
    private static final int COLOR_ACCENT = Color.parseColor("#4F5BD5");
    private static final int COLOR_BORDER = Color.parseColor("#DCE2F4");
    private static final int COLOR_SOFT_BG = Color.parseColor("#F3F6FC");

    static volatile boolean running = false;

    private static class PetNode {
        final int id;
        final PetPhysics.Pet body;
        final PetView view;
        final WindowManager.LayoutParams lp;
        final List<ThrowEstimator.Sample> samples = new ArrayList<>();
        float downRawX, downRawY, startX, startY;
        boolean dragging = false;
        boolean longPressFired = false;
        long lastTapUpMs = 0;
        Runnable longPressTask;
        Runnable singleTapTask;
        long busyUntil = 0;
        long lastInteract = System.currentTimeMillis();
        long idleNext = System.currentTimeMillis() + 16000;
        String idleMode = "idle";

        PetNode(int id, PetPhysics.Pet body, PetView view, WindowManager.LayoutParams lp) {
            this.id = id;
            this.body = body;
            this.view = view;
            this.lp = lp;
        }
    }

    private WindowManager wm;
    private Handler handler;
    private SharedPreferences sp;
    private LedgerStore store;
    private final Random rnd = new Random();

    private final List<PetNode> nodes = new ArrayList<>();
    private int nextPetId = 1;

    private TextView bubble;
    private WindowManager.LayoutParams blp;
    private boolean bubbleShown = false;
    private PetNode bubbleAnchor;

    private View quickMenuRoot;
    private View quickLedgerRoot;

    // 下班全屏拦屏层
    private FrameLayout overtimeRoot;
    private PetView overtimePet;
    private TextView overtimeBubble;
    private int overtimeTapCount = 0;
    private Runnable overtimeSafetyTask;

    private MediaPlayer player;
    private int touchSlop;
    private boolean hidden = false;
    private long teaUntil = 0;
    private long lastCollideSayMs = 0;
    private long lastThrowSayMs = 0;
    private String lastOffFire = "", lastRainFire = "";

    private long lastPhysicsMs = 0;
    private boolean physicsActive = false;

    private final Runnable hideBubble = this::hideBubbleNow;
    private Runnable milkteaTimer;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        handler = new Handler(Looper.getMainLooper());
        sp = Prefs.get(this);
        store = new LedgerStore(this);
        touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        startForegroundCompat();
    }

    // ================= 生命周期 =================
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? ACTION_START : intent.getAction();
        if (a == null) a = ACTION_START;
        if (ACTION_STOP.equals(a)) { stopSelf(); return START_NOT_STICKY; }
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "需要先打开「显示在其他应用上层」权限", Toast.LENGTH_LONG).show();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (nodes.isEmpty()) initStage();
        switch (a) {
            case ACTION_HIDE: setHidden(true); break;
            case ACTION_SHOW: setHidden(false); break;
            case ACTION_RELOAD: applySize(); scheduleMilktea(); break;
            case ACTION_MILKTEA: doMilktea(); break;
            case ACTION_OVERTIME: showOvertimeOverlay(); break;
            case ACTION_UMBRELLA: checkRain(); break;
            case ACTION_LEDGER: doLedger(intent.getStringExtra(EXTRA_TEXT)); break;
            case ACTION_SPAWN: spawnExtraPet(); break;
            case ACTION_CLEAR_EXTRA: clearExtraPets(); break;
            case ACTION_QUICK_LEDGER: showQuickLedgerDialog(); break;
            default: setHidden(false); break;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        physicsActive = false;
        handler.removeCallbacksAndMessages(null);
        dismissQuickMenu();
        dismissQuickLedger();
        dismissOvertimeOverlay(false);
        hideBubbleNow();
        for (PetNode n : nodes) {
            try { n.view.release(); wm.removeView(n.view); } catch (Exception ignored) {}
        }
        nodes.clear();
        if (player != null) { try { player.release(); } catch (Exception ignored) {} player = null; }
        super.onDestroy();
    }

    // ================= 工具方法 =================
    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private int overlayType() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
    }

    private int statusBarHeight() {
        int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
        return resId > 0 ? getResources().getDimensionPixelSize(resId) : dp(28);
    }

    private int navBarInset() {
        return dp(24);
    }

    private int[] petSizePx() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float scale = Prefs.scale(sp);
        int h = Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 155, dm) * scale);
        int w = Math.round(h * Prefs.CANVAS_W / (float) Prefs.CANVAS_H);
        return new int[]{w, h};
    }

    private GradientDrawable roundRect(int fill, int strokeColor, int strokePx, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (strokePx > 0) d.setStroke(strokePx, strokeColor);
        return d;
    }

    // ================= 初始化与多宠管理 =================
    private void initStage() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int[] sz = petSizePx();
        int initX = sp.getInt("posX", dm.widthPixels - sz[0] - dp(14));
        int initY = sp.getInt("posY", dm.heightPixels - sz[1] - navBarInset() - dp(36));
        PetNode main = addPetNode(initX, initY, 0f, 0f);

        bubble = new TextView(this);
        bubble.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        bubble.setTextColor(COLOR_INDIGO);
        bubble.setLineSpacing(dp(2), 1f);
        bubble.setPadding(dp(12), dp(8), dp(12), dp(8));
        bubble.setBackground(roundRect(Color.WHITE, COLOR_ACCENT, dp(1.5f), 14));
        bubble.setElevation(dp(4));
        bubble.setMaxWidth(Math.round(dm.widthPixels * 0.72f));
        blp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
        blp.gravity = Gravity.TOP | Gravity.START;

        handler.post(idleTick);
        handler.post(clockTick);
        scheduleMilktea();
        ensurePhysicsRunning();
        sayAt(main, Lines.fill(Lines.HELLO, Prefs.nick(sp)), 5200);
    }

    private PetNode addPetNode(int x, int y, float vx, float vy) {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int[] sz = petSizePx();
        int topBound = statusBarHeight();
        int maxX = Math.max(0, dm.widthPixels - sz[0]);
        int maxY = Math.max(topBound, dm.heightPixels - sz[1] - navBarInset());
        int cx = Math.max(0, Math.min(x, maxX));
        int cy = Math.max(topBound, Math.min(y, maxY));

        PetView view = new PetView(this);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                sz[0], sz[1], overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = cx;
        lp.y = cy;

        PetPhysics.Pet body = new PetPhysics.Pet(nextPetId++, cx, cy, sz[0], sz[1]);
        body.vx = vx;
        body.vy = vy;
        PetNode node = new PetNode(body.id, body, view, lp);
        view.setOnClipEnd(clip -> {
            if ("idle_sip".equals(clip)) {
                node.idleMode = "idle_holdtea";
                backToIdle(node);
            }
        });
        attachTouch(node);
        wm.addView(view, lp);
        view.play("idle", true, false, false);
        view.start();
        nodes.add(node);
        ensurePhysicsRunning();
        return node;
    }

    private void spawnExtraPet() {
        if (hidden) setHidden(false);
        if (nodes.size() >= MAX_PETS) {
            sayAt(primaryNode(), "屏幕快站不下啦，最多 " + MAX_PETS + " 只大小姐哦。", 3000);
            return;
        }
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int[] sz = petSizePx();
        int x = dp(24) + rnd.nextInt(Math.max(1, dm.widthPixels - sz[0] - dp(48)));
        int y = statusBarHeight() + dp(12);
        float vx = (rnd.nextBoolean() ? 1 : -1) * (350f + rnd.nextInt(500));
        PetNode extra = addPetNode(x, y, vx, 120f);
        if (extra.view.hasClip("run_loop")) extra.view.play("run_loop", true, false, vx < 0);
        sayAt(extra, "哼，本小姐来凑热闹啦！", 3000);
    }

    private void clearExtraPets() {
        if (nodes.size() <= 1) return;
        for (int i = nodes.size() - 1; i >= 1; i--) {
            PetNode n = nodes.remove(i);
            cancelPendingGestures(n);
            if (bubbleAnchor == n) hideBubbleNow();
            try { n.view.release(); wm.removeView(n.view); } catch (Exception ignored) {}
        }
        sayAt(primaryNode(), "好啦，只留本小姐陪着你。", 2800);
    }

    private PetNode primaryNode() {
        return nodes.isEmpty() ? null : nodes.get(0);
    }

    private void applySize() {
        if (nodes.isEmpty()) return;
        int[] sz = petSizePx();
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int maxX = Math.max(0, dm.widthPixels - sz[0]);
        int maxY = Math.max(statusBarHeight(), dm.heightPixels - sz[1] - navBarInset());
        for (PetNode n : nodes) {
            float bottom = n.body.y + n.body.h;
            n.body.w = sz[0];
            n.body.h = sz[1];
            n.body.y = Math.max(statusBarHeight(), Math.min(bottom - sz[1], maxY));
            n.body.x = Math.max(0, Math.min(n.body.x, maxX));
            n.lp.width = sz[0];
            n.lp.height = sz[1];
            n.lp.x = Math.round(n.body.x);
            n.lp.y = Math.round(n.body.y);
            try { wm.updateViewLayout(n.view, n.lp); } catch (Exception ignored) {}
        }
        if (player != null) {
            float v = Prefs.volume(sp) / 100f;
            try { player.setVolume(v, v); } catch (Exception ignored) {}
        }
    }

    private void setHidden(boolean h) {
        hidden = h;
        for (PetNode n : nodes) n.view.setVisibility(h ? View.GONE : View.VISIBLE);
        if (h) {
            hideBubbleNow();
            dismissQuickMenu();
        }
    }

    // ================= 物理引擎循环（抛掷 / 重力 / 反弹 / 碰撞） =================
    private void ensurePhysicsRunning() {
        if (physicsActive) return;
        physicsActive = true;
        lastPhysicsMs = SystemClock.uptimeMillis();
        handler.post(physicsTick);
    }

    private final Runnable physicsTick = new Runnable() {
        @Override
        public void run() {
            if (!physicsActive || nodes.isEmpty()) {
                physicsActive = false;
                return;
            }
            long now = SystemClock.uptimeMillis();
            float dt = Math.min(0.032f, Math.max(0.004f, (now - lastPhysicsMs) / 1000f));
            lastPhysicsMs = now;

            DisplayMetrics dm = getResources().getDisplayMetrics();
            float top = statusBarHeight();
            float areaH = Math.max(200f, dm.heightPixels - top - navBarInset());

            List<PetPhysics.Pet> bodies = new ArrayList<>(nodes.size());
            boolean anyMoving = false;
            for (PetNode n : nodes) {
                bodies.add(n.body);
                if (!n.body.dragging && (!n.body.grounded || Math.abs(n.body.vx) > 8f || Math.abs(n.body.vy) > 8f)) {
                    anyMoving = true;
                }
            }

            if (anyMoving && !hidden) {
                PetPhysics.StepResult res = PetPhysics.step(bodies, 0f, top, dm.widthPixels, areaH, dt);
                for (PetNode n : nodes) {
                    if (n.body.dragging) continue;
                    int nx = Math.round(n.body.x);
                    int ny = Math.round(n.body.y);
                    if (nx != n.lp.x || ny != n.lp.y) {
                        n.lp.x = nx;
                        n.lp.y = ny;
                        try { wm.updateViewLayout(n.view, n.lp); } catch (Exception ignored) {}
                        if (bubbleShown && bubbleAnchor == n) placeBubble();
                    }
                    // 刚落稳时切回待机
                    if (n.body.grounded && Math.abs(n.body.vx) < 25f && "run_loop".equals(n.view.current()) && System.currentTimeMillis() >= n.busyUntil) {
                        backToIdle(n);
                        if (n == primaryNode()) {
                            sp.edit().putInt("posX", n.lp.x).putInt("posY", n.lp.y).apply();
                        }
                    }
                }
                // 碰撞反馈
                long wallNow = System.currentTimeMillis();
                if (!res.collisions.isEmpty() && wallNow - lastCollideSayMs > 2600) {
                    for (PetPhysics.CollisionEvent ce : res.collisions) {
                        if (ce.strength > 260f) {
                            lastCollideSayMs = wallNow;
                            PetNode hit = findNode(ce.a);
                            if (hit != null) sayAt(hit, Lines.pick(Lines.COLLIDE, Prefs.nick(sp)), 2400);
                            break;
                        }
                    }
                }
                if (!res.bounces.isEmpty() && wallNow - lastThrowSayMs > 3000) {
                    for (PetPhysics.BounceEvent be : res.bounces) {
                        if (!"bottom".equals(be.side)) {
                            lastThrowSayMs = wallNow;
                            PetNode hit = findNode(be.id);
                            if (hit != null) sayAt(hit, Lines.pick(Lines.THROW, Prefs.nick(sp)), 2400);
                            break;
                        }
                    }
                }
                handler.postDelayed(this, 16);
            } else {
                physicsActive = false;
            }
        }
    };

    private PetNode findNode(int id) {
        for (PetNode n : nodes) if (n.id == id) return n;
        return null;
    }

    // ================= 触摸手势：单击说话小跳 / 长按或双击快捷菜单 / 拖动抛掷 =================
    private void cancelPendingGestures(PetNode node) {
        if (node.longPressTask != null) { handler.removeCallbacks(node.longPressTask); node.longPressTask = null; }
        if (node.singleTapTask != null) { handler.removeCallbacks(node.singleTapTask); node.singleTapTask = null; }
    }

    private void attachTouch(final PetNode node) {
        node.view.setOnTouchListener((v, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    dismissQuickMenu();
                    node.downRawX = e.getRawX();
                    node.downRawY = e.getRawY();
                    node.startX = node.body.x;
                    node.startY = node.body.y;
                    node.dragging = false;
                    node.longPressFired = false;
                    node.samples.clear();
                    node.samples.add(new ThrowEstimator.Sample(e.getRawX(), e.getRawY(), e.getEventTime()));
                    if (node.longPressTask != null) handler.removeCallbacks(node.longPressTask);
                    node.longPressTask = () -> {
                        if (!node.dragging) {
                            node.longPressFired = true;
                            if (node.singleTapTask != null) {
                                handler.removeCallbacks(node.singleTapTask);
                                node.singleTapTask = null;
                            }
                            showQuickMenu(node);
                        }
                    };
                    handler.postDelayed(node.longPressTask, 420);
                    return true;

                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getRawX() - node.downRawX;
                    float dy = e.getRawY() - node.downRawY;
                    if (!node.dragging && Math.hypot(dx, dy) > touchSlop) {
                        node.dragging = true;
                        node.body.dragging = true;
                        node.body.vx = 0;
                        node.body.vy = 0;
                        cancelPendingGestures(node);
                        markInteract(node);
                        if (node.view.hasClip("run_loop")) node.view.play("run_loop", true, false, dx < 0);
                    }
                    if (node.dragging) {
                        DisplayMetrics dm = getResources().getDisplayMetrics();
                        float nx = Math.max(-node.body.w * 0.2f, Math.min(node.startX + dx, dm.widthPixels - node.body.w * 0.8f));
                        float ny = Math.max(statusBarHeight(), Math.min(node.startY + dy, dm.heightPixels - node.body.h - navBarInset()));
                        node.body.x = nx;
                        node.body.y = ny;
                        node.lp.x = Math.round(nx);
                        node.lp.y = Math.round(ny);
                        try { wm.updateViewLayout(node.view, node.lp); } catch (Exception ignored) {}
                        if (bubbleShown && bubbleAnchor == node) placeBubble();
                        node.samples.add(new ThrowEstimator.Sample(e.getRawX(), e.getRawY(), e.getEventTime()));
                        if (node.samples.size() > 18) node.samples.remove(0);
                    }
                    return true;
                }

                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    if (node.longPressTask != null) {
                        handler.removeCallbacks(node.longPressTask);
                        node.longPressTask = null;
                    }
                    if (node.dragging) {
                        node.dragging = false;
                        node.body.dragging = false;
                        node.samples.add(new ThrowEstimator.Sample(e.getRawX(), e.getRawY(), e.getEventTime()));
                        float[] vel = ThrowEstimator.velocity(node.samples);
                        float speed = (float) Math.hypot(vel[0], vel[1]);
                        if (speed > 280f) {
                            node.body.vx = vel[0] * 0.85f;
                            node.body.vy = vel[1] * 0.85f;
                            node.body.grounded = false;
                            if (node.view.hasClip("run_loop")) node.view.play("run_loop", true, false, node.body.vx < 0);
                            if (speed > 1100f && System.currentTimeMillis() - lastThrowSayMs > 2600) {
                                lastThrowSayMs = System.currentTimeMillis();
                                sayAt(node, Lines.pick(Lines.THROW, Prefs.nick(sp)), 2400);
                            }
                        } else {
                            // 轻轻放手也自然落下停稳
                            node.body.vx = 0;
                            node.body.vy = 0;
                            node.body.grounded = false;
                        }
                        ensurePhysicsRunning();
                    } else if (!node.longPressFired && e.getActionMasked() == MotionEvent.ACTION_UP) {
                        v.performClick();
                        long now = SystemClock.uptimeMillis();
                        if (now - node.lastTapUpMs < 280) {
                            // 双击：取消单击任务，直接弹快捷功能条
                            node.lastTapUpMs = 0;
                            if (node.singleTapTask != null) {
                                handler.removeCallbacks(node.singleTapTask);
                                node.singleTapTask = null;
                            }
                            showQuickMenu(node);
                        } else {
                            node.lastTapUpMs = now;
                            node.singleTapTask = () -> {
                                node.singleTapTask = null;
                                onSingleTap(node);
                            };
                            handler.postDelayed(node.singleTapTask, 260);
                        }
                    }
                    return true;
            }
            return false;
        });
    }

    private void onSingleTap(PetNode node) {
        markInteract(node);
        // 轻跳一下 + 说话互动
        if (node.body.grounded) {
            node.body.vy = -880f;
            node.body.grounded = false;
            ensurePhysicsRunning();
        }
        sayAt(node, Lines.pick(Lines.CLICK, Prefs.nick(sp)), 3600);
    }

    private void markInteract(PetNode node) {
        node.lastInteract = System.currentTimeMillis();
        node.idleMode = "idle";
        node.idleNext = node.lastInteract + 20000;
    }

    // ================= 悬浮快捷功能条（长按或双击呼出） =================
    private void showQuickMenu(PetNode anchor) {
        dismissQuickMenu();
        if (anchor == null) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();

        FrameLayout backdrop = new FrameLayout(this);
        backdrop.setBackgroundColor(Color.TRANSPARENT);
        backdrop.setOnClickListener(v -> dismissQuickMenu());

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(10), dp(10), dp(10), dp(10));
        card.setBackground(roundRect(Color.WHITE, COLOR_BORDER, dp(1), 16));
        card.setElevation(dp(8));
        card.setOnClickListener(v -> {}); // 吞掉卡片内点击

        TextView head = new TextView(this);
        head.setText("千问大小姐");
        head.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        head.setTypeface(Typeface.DEFAULT_BOLD);
        head.setTextColor(COLOR_INDIGO);
        head.setPadding(dp(4), 0, dp(4), dp(6));
        card.addView(head);

        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        addMenuChip(row1, "记一笔", true, v -> { dismissQuickMenu(); showQuickLedgerDialog(); });
        addMenuChip(row1, "送奶茶", false, v -> { dismissQuickMenu(); doMilktea(); });
        addMenuChip(row1, nodes.size() >= MAX_PETS ? "只留一只" : "再来一只", false, v -> {
            dismissQuickMenu();
            if (nodes.size() >= MAX_PETS) clearExtraPets(); else spawnExtraPet();
        });
        card.addView(row1);

        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams r2p = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        r2p.topMargin = dp(6);
        addMenuChip(row2, "看账本", false, v -> {
            dismissQuickMenu();
            Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        });
        addMenuChip(row2, nodes.size() > 1 ? "只留一只" : "下班拦屏", false, v -> {
            dismissQuickMenu();
            if (nodes.size() > 1) clearExtraPets(); else showOvertimeOverlay();
        });
        addMenuChip(row2, "收起", false, v -> {
            dismissQuickMenu();
            stopSelf();
        });
        card.addView(row2, r2p);

        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.gravity = Gravity.TOP | Gravity.START;
        int estW = dp(246);
        int estH = dp(116);
        int mx = Math.max(dp(12), Math.min(anchor.lp.x + anchor.lp.width / 2 - estW / 2, dm.widthPixels - estW - dp(12)));
        int my = anchor.lp.y - estH - dp(8);
        if (my < statusBarHeight() + dp(8)) my = Math.min(dm.heightPixels - estH - dp(24), anchor.lp.y + anchor.lp.height + dp(8));
        clp.leftMargin = mx;
        clp.topMargin = my;
        backdrop.addView(card, clp);

        WindowManager.LayoutParams mlp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        wm.addView(backdrop, mlp);
        quickMenuRoot = backdrop;
    }

    private void addMenuChip(LinearLayout row, String label, boolean primary, View.OnClickListener l) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(11), dp(7), dp(11), dp(7));
        if (primary) {
            btn.setTextColor(Color.WHITE);
            btn.setTypeface(Typeface.DEFAULT_BOLD);
            btn.setBackground(roundRect(COLOR_ACCENT, COLOR_ACCENT, 0, 10));
        } else {
            btn.setTextColor(COLOR_INDIGO);
            btn.setBackground(roundRect(COLOR_SOFT_BG, COLOR_BORDER, dp(1), 10));
        }
        btn.setOnClickListener(l);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.setMargins(dp(3), 0, dp(3), 0);
        row.addView(btn, p);
    }

    private void dismissQuickMenu() {
        if (quickMenuRoot != null) {
            try { wm.removeView(quickMenuRoot); } catch (Exception ignored) {}
            quickMenuRoot = null;
        }
    }

    // ================= 原地悬浮「记一笔」弹窗（不用切出当前 App） =================
    private void showQuickLedgerDialog() {
        dismissQuickLedger();
        FrameLayout mask = new FrameLayout(this);
        mask.setBackgroundColor(Color.parseColor("#66141B38"));
        mask.setOnClickListener(v -> dismissQuickLedger());

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(18), dp(18), dp(16));
        card.setBackground(roundRect(Color.WHITE, COLOR_BORDER, dp(1), 18));
        card.setElevation(dp(10));
        card.setOnClickListener(v -> {});

        double todayTotal = Ledger.totalOn(store.list(), System.currentTimeMillis(), false);
        TextView title = new TextView(this);
        title.setText("随手记一笔");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(COLOR_INDIGO);
        card.addView(title);

        TextView sub = new TextView(this);
        sub.setText("今天已花 ¥" + Ledger.money(todayTotal) + " · 写成「奶茶 18」就行");
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        sub.setTextColor(Color.parseColor("#6B7494"));
        sub.setPadding(0, dp(4), 0, dp(12));
        card.addView(sub);

        final EditText input = new EditText(this);
        input.setHint("奶茶 18 / 午饭 35");
        input.setSingleLine(true);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        input.setTextColor(COLOR_INDIGO);
        input.setHintTextColor(Color.parseColor("#9AA3BD"));
        input.setPadding(dp(12), dp(10), dp(12), dp(10));
        input.setBackground(roundRect(COLOR_SOFT_BG, COLOR_BORDER, dp(1), 12));
        input.setImeOptions(EditorInfo.IME_ACTION_DONE);
        card.addView(input, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 快捷预设标签
        LinearLayout presets = new LinearLayout(this);
        presets.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams pp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pp.topMargin = dp(10);
        for (final String sample : new String[]{"奶茶 18", "咖啡 15", "午饭 30", "打车 20"}) {
            TextView tag = new TextView(this);
            tag.setText(sample);
            tag.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
            tag.setTextColor(COLOR_ACCENT);
            tag.setPadding(dp(9), dp(5), dp(9), dp(5));
            tag.setBackground(roundRect(COLOR_SOFT_BG, COLOR_BORDER, dp(1), 10));
            tag.setOnClickListener(v -> {
                input.setText(sample);
                input.setSelection(sample.length());
            });
            LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tp.rightMargin = dp(6);
            presets.addView(tag, tp);
        }
        card.addView(presets, pp);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.END);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = dp(16);

        TextView cancel = new TextView(this);
        cancel.setText("取消");
        cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        cancel.setTextColor(Color.parseColor("#6B7494"));
        cancel.setPadding(dp(16), dp(9), dp(16), dp(9));
        cancel.setBackground(roundRect(COLOR_SOFT_BG, COLOR_BORDER, dp(1), 10));
        cancel.setOnClickListener(v -> dismissQuickLedger());
        btnRow.addView(cancel);

        TextView save = new TextView(this);
        save.setText("记下");
        save.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        save.setTypeface(Typeface.DEFAULT_BOLD);
        save.setTextColor(Color.WHITE);
        save.setPadding(dp(20), dp(9), dp(20), dp(9));
        save.setBackground(roundRect(COLOR_ACCENT, COLOR_ACCENT, 0, 10));
        LinearLayout.LayoutParams spBtn = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        spBtn.leftMargin = dp(10);
        Runnable submit = () -> {
            Ledger.Parsed parsed = Ledger.parse(input.getText().toString());
            if (!parsed.ok) {
                Toast.makeText(this, "没找到金额，写成「奶茶 18」这样就行", Toast.LENGTH_SHORT).show();
                return;
            }
            store.add(parsed);
            double today = Ledger.totalOn(store.list(), System.currentTimeMillis(), false);
            String c = Ledger.comment(parsed.item, parsed.category, parsed.amount, today, Prefs.nick(sp));
            dismissQuickLedger();
            doLedger(c);
        };
        save.setOnClickListener(v -> submit.run());
        input.setOnEditorActionListener((tv, actionId, ev) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) { submit.run(); return true; }
            return false;
        });
        btnRow.addView(save, spBtn);
        card.addView(btnRow, bp);

        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(dp(312), ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.gravity = Gravity.CENTER;
        mask.addView(card, clp);

        WindowManager.LayoutParams dlp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_DIM_BEHIND,
                PixelFormat.TRANSLUCENT);
        dlp.dimAmount = 0.28f;
        dlp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
        wm.addView(mask, dlp);
        quickLedgerRoot = mask;

        input.requestFocus();
        handler.postDelayed(() -> {
            try {
                InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
                if (imm != null) imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
            } catch (Exception ignored) {}
        }, 120);
    }

    private void dismissQuickLedger() {
        if (quickLedgerRoot != null) {
            try { wm.removeView(quickLedgerRoot); } catch (Exception ignored) {}
            quickLedgerRoot = null;
        }
    }

    // ================= 手机端下班全屏蓝雾拦屏 =================
    private void showOvertimeOverlay() {
        dismissQuickMenu();
        dismissQuickLedger();
        if (overtimeRoot != null) return;
        overtimeTapCount = 0;

        FrameLayout root = new FrameLayout(this);
        // 深海蓝柔雾全屏拦屏遮罩
        root.setBackgroundColor(Color.parseColor("#D9162044"));

        LinearLayout centerBox = new LinearLayout(this);
        centerBox.setOrientation(LinearLayout.VERTICAL);
        centerBox.setGravity(Gravity.CENTER_HORIZONTAL);

        overtimeBubble = new TextView(this);
        overtimeBubble.setText(Lines.fill(Lines.OVERTIME, Prefs.nick(sp)));
        overtimeBubble.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        overtimeBubble.setTypeface(Typeface.DEFAULT_BOLD);
        overtimeBubble.setTextColor(COLOR_INDIGO);
        overtimeBubble.setGravity(Gravity.CENTER);
        overtimeBubble.setPadding(dp(18), dp(12), dp(18), dp(12));
        overtimeBubble.setBackground(roundRect(Color.WHITE, COLOR_ACCENT, dp(2), 18));
        overtimeBubble.setMaxWidth(dp(300));
        centerBox.addView(overtimeBubble);

        overtimePet = new PetView(this);
        int petH = dp(240);
        int petW = Math.round(petH * Prefs.CANVAS_W / (float) Prefs.CANVAS_H);
        LinearLayout.LayoutParams petLp = new LinearLayout.LayoutParams(petW, petH);
        petLp.topMargin = dp(12);
        centerBox.addView(overtimePet, petLp);
        overtimePet.play("overtime_block", false, true, false);
        overtimePet.start();

        TextView tip = new TextView(this);
        tip.setText("下班时间到啦，别盯着手机了\n轻点大小姐或把她拖开即可放行");
        tip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tip.setTextColor(Color.parseColor("#CBD5F6"));
        tip.setGravity(Gravity.CENTER);
        tip.setLineSpacing(dp(3), 1f);
        LinearLayout.LayoutParams tipLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tipLp.topMargin = dp(14);
        centerBox.addView(tip, tipLp);

        FrameLayout.LayoutParams boxLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        boxLp.gravity = Gravity.CENTER;
        root.addView(centerBox, boxLp);

        // 用户硬点空白遮罩 → 傲娇抱怨 + 每 3 次重播语音
        root.setOnClickListener(v -> {
            String complain = Lines.fill(Lines.OVERTIME_COMPLAIN[overtimeTapCount % Lines.OVERTIME_COMPLAIN.length], Prefs.nick(sp));
            overtimeTapCount++;
            overtimeBubble.setText(complain);
            if (overtimeTapCount % 3 == 0) playAudio("overtime");
        });

        // 点大小姐本人或把她拖开 → 放行
        final float[] dragDown = new float[2];
        overtimePet.setOnTouchListener((v, ev) -> {
            switch (ev.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    dragDown[0] = ev.getRawX();
                    dragDown[1] = ev.getRawY();
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = ev.getRawX() - dragDown[0];
                    float dy = ev.getRawY() - dragDown[1];
                    v.setTranslationX(dx);
                    v.setTranslationY(dy);
                    if (Math.hypot(dx, dy) > dp(52)) {
                        dismissOvertimeOverlay(true);
                    }
                    return true;
                }
                case MotionEvent.ACTION_UP:
                    float dx = ev.getRawX() - dragDown[0];
                    float dy = ev.getRawY() - dragDown[1];
                    if (Math.hypot(dx, dy) < touchSlop * 2) {
                        dismissOvertimeOverlay(true);
                    } else {
                        v.animate().translationX(0).translationY(0).setDuration(160).start();
                    }
                    return true;
            }
            return false;
        });

        WindowManager.LayoutParams olp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT);
        wm.addView(root, olp);
        overtimeRoot = root;
        playAudio("overtime");
        notifyAlert(2001, "千问大小姐", Lines.fill(Lines.OVERTIME, Prefs.nick(sp)));

        // 10 分钟安全保险，绝不死锁
        overtimeSafetyTask = () -> dismissOvertimeOverlay(false);
        handler.postDelayed(overtimeSafetyTask, 10 * 60 * 1000L);
    }

    private void dismissOvertimeOverlay(boolean withLine) {
        if (overtimeSafetyTask != null) {
            handler.removeCallbacks(overtimeSafetyTask);
            overtimeSafetyTask = null;
        }
        if (overtimeRoot == null) return;
        if (withLine && overtimeBubble != null) {
            overtimeBubble.setText(Lines.OVERTIME_RELEASE);
            overtimeRoot.setOnClickListener(null);
            if (overtimePet != null) overtimePet.setOnTouchListener(null);
            final FrameLayout closing = overtimeRoot;
            final PetView closingPet = overtimePet;
            overtimeRoot = null;
            overtimePet = null;
            overtimeBubble = null;
            handler.postDelayed(() -> {
                try { if (closingPet != null) closingPet.release(); wm.removeView(closing); } catch (Exception ignored) {}
            }, 700);
        } else {
            try { if (overtimePet != null) overtimePet.release(); wm.removeView(overtimeRoot); } catch (Exception ignored) {}
            overtimeRoot = null;
            overtimePet = null;
            overtimeBubble = null;
        }
    }

    // ================= 动作与日常循环 =================
    private void playOnce(PetNode node, String clip, String audio, long extraHoldMs) {
        if (node == null) return;
        if (!node.view.hasClip(clip)) { backToIdle(node); return; }
        markInteract(node);
        node.view.play(clip, false, true, false);
        long dur = node.view.clipMs(clip) + extraHoldMs;
        node.busyUntil = System.currentTimeMillis() + dur;
        if (audio != null) playAudio(audio);
        handler.postDelayed(() -> {
            if (System.currentTimeMillis() >= node.busyUntil - 50) backToIdle(node);
        }, dur);
    }

    private void backToIdle(PetNode node) {
        if (node == null || node.dragging) return;
        boolean loopClip = "idle_fan".equals(node.idleMode) || "idle_holdtea".equals(node.idleMode);
        if (loopClip && node.view.hasClip(node.idleMode)) node.view.play(node.idleMode, true, false, false);
        else node.view.play("idle", true, false, false);
    }

    private final Runnable idleTick = new Runnable() {
        @Override public void run() {
            long now = System.currentTimeMillis();
            if (!hidden) {
                for (PetNode n : nodes) {
                    if (!n.dragging && n.body.grounded && now >= n.busyUntil && now - n.lastInteract >= 18000 && now >= n.idleNext) {
                        if ("idle_holdtea".equals(n.idleMode) && n.view.hasClip("idle_sip") && rnd.nextFloat() < (now < teaUntil ? 0.7f : 0.5f)) {
                            n.view.play("idle_sip", false, true, false);
                            n.busyUntil = now + n.view.clipMs("idle_sip");
                            n.idleNext = now + n.view.clipMs("idle_sip") + 8000 + rnd.nextInt(8000);
                        } else {
                            int h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
                            int[] w = now < teaUntil ? new int[]{10, 15, 75} : (h >= 14 && h < 17) ? new int[]{30, 25, 45} : new int[]{40, 35, 25};
                            String[] modes = {"idle", "idle_fan", "idle_holdtea"};
                            int r = rnd.nextInt(w[0] + w[1] + w[2]);
                            n.idleMode = r < w[0] ? modes[0] : r < w[0] + w[1] ? modes[1] : modes[2];
                            backToIdle(n);
                            n.idleNext = now + 22000 + rnd.nextInt(18000);
                        }
                    }
                }
            }
            handler.postDelayed(this, 1000);
        }
    };

    private void scheduleMilktea() {
        if (milkteaTimer != null) handler.removeCallbacks(milkteaTimer);
        milkteaTimer = () -> { doMilktea(); scheduleMilktea(); };
        handler.postDelayed(milkteaTimer, Prefs.milkteaMinutes(sp) * 60000L);
    }

    private void doMilktea() {
        if (hidden) setHidden(false);
        PetNode main = primaryNode();
        if (main == null) return;
        teaUntil = System.currentTimeMillis() + 20 * 60000L;
        playOnce(main, "idle_to_milktea", "milktea", 3000);
        sayAt(main, Lines.fill(Lines.MILKTEA, Prefs.nick(sp)), main.view.clipMs("idle_to_milktea") + 3000);
    }

    private void doLedger(String comment) {
        if (hidden) setHidden(false);
        PetNode main = primaryNode();
        if (main == null) return;
        playOnce(main, "bookkeeping", "bookkeeping", 2600);
        if (comment != null) sayAt(main, comment, 6500);
    }

    private void checkRain() {
        final String city = Prefs.city(sp);
        new Thread(() -> {
            boolean rainy = false;
            try {
                URL u = new URL("https://wttr.in/" + URLEncoder.encode(city, "UTF-8") + "?format=j1");
                HttpURLConnection c = (HttpURLConnection) u.openConnection();
                c.setConnectTimeout(12000);
                c.setReadTimeout(12000);
                c.setRequestProperty("User-Agent", "curl/8");
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject j = new JSONObject(sb.toString());
                JSONArray days = j.getJSONArray("weather");
                JSONObject tomorrow = days.getJSONObject(1);
                JSONArray hourly = tomorrow.getJSONArray("hourly");
                int maxChance = 0;
                double precip = 0;
                for (int i = 0; i < hourly.length(); i++) {
                    JSONObject hr = hourly.getJSONObject(i);
                    maxChance = Math.max(maxChance, hr.optInt("chanceofrain", 0));
                    precip = Math.max(precip, hr.optDouble("precipMM", 0));
                }
                rainy = maxChance >= 50 || precip >= 0.5;
            } catch (Exception ignored) {}
            final boolean fRainy = rainy;
            handler.post(() -> {
                if (!fRainy) return;
                if (hidden) setHidden(false);
                PetNode main = primaryNode();
                if (main == null) return;
                playOnce(main, "umbrella", "umbrella", 3000);
                String line = Lines.fill(Lines.UMBRELLA, Prefs.nick(sp));
                sayAt(main, line, 7000);
                notifyAlert(2002, "千问大小姐", line);
            });
        }).start();
    }

    private final Runnable clockTick = new Runnable() {
        @Override public void run() {
            Calendar c = Calendar.getInstance();
            String today = c.get(Calendar.YEAR) + "-" + c.get(Calendar.DAY_OF_YEAR);
            String hhmm = String.format(java.util.Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
            if (hhmm.equals(Prefs.offWork(sp)) && !today.equals(lastOffFire)) {
                lastOffFire = today;
                showOvertimeOverlay();
            }
            if (Prefs.rainOn(sp) && hhmm.equals(Prefs.rainTime(sp)) && !today.equals(lastRainFire)) {
                lastRainFire = today;
                checkRain();
            }
            handler.postDelayed(this, 30000);
        }
    };

    // ================= 声音与气泡 =================
    private void playAudio(String name) {
        int id = getResources().getIdentifier(name, "raw", getPackageName());
        if (id == 0) return;
        try {
            if (player != null) { player.release(); player = null; }
            player = MediaPlayer.create(this, id);
            if (player == null) return;
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            float v = Prefs.volume(sp) / 100f;
            player.setVolume(v, v);
            player.setOnCompletionListener(mp -> { try { mp.release(); } catch (Exception ignored) {} if (player == mp) player = null; });
            player.start();
        } catch (Exception e) { Log.w(TAG, "audio " + name + ": " + e.getMessage()); }
    }

    private void sayAt(PetNode anchor, String text, long ms) {
        if (bubble == null || hidden || text == null || anchor == null) return;
        bubbleAnchor = anchor;
        bubble.setText(text);
        try {
            if (!bubbleShown) { wm.addView(bubble, blp); bubbleShown = true; }
        } catch (Exception e) { return; }
        bubble.post(this::placeBubble);
        handler.removeCallbacks(hideBubble);
        handler.postDelayed(hideBubble, ms);
    }

    private void placeBubble() {
        if (!bubbleShown || bubbleAnchor == null) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int bw = bubble.getWidth() > 0 ? bubble.getWidth() : Math.round(dm.widthPixels * 0.55f);
        int bh = bubble.getHeight() > 0 ? bubble.getHeight() : dp(42);
        blp.x = Math.max(dp(8), Math.min(bubbleAnchor.lp.x + bubbleAnchor.lp.width / 2 - bw / 2, dm.widthPixels - bw - dp(8)));
        blp.y = Math.max(statusBarHeight() + dp(4), bubbleAnchor.lp.y - bh + bubbleAnchor.lp.height / 14);
        try { wm.updateViewLayout(bubble, blp); } catch (Exception ignored) {}
    }

    private void hideBubbleNow() {
        if (bubble != null && bubbleShown) {
            try { wm.removeView(bubble); } catch (Exception ignored) {}
            bubbleShown = false;
        }
    }

    // ================= 通知 =================
    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel("qwenpet", "大小姐常驻", NotificationManager.IMPORTANCE_LOW));
        nm.createNotificationChannel(new NotificationChannel("qwenpet_alert", "大小姐提醒", NotificationManager.IMPORTANCE_DEFAULT));
    }

    private void startForegroundCompat() {
        ensureChannels();
        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, "qwenpet") : new Notification.Builder(this);
        int pf = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        nb.setContentTitle("千问大小姐在桌面上陪着你")
                .setContentText("长按或双击她呼出快捷条，点这里打开账本与设置")
                .setSmallIcon(R.drawable.ic_pet_notify)
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), pf))
                .addAction(R.drawable.ic_pet_notify, "记一笔", PendingIntent.getService(this, 1,
                        new Intent(this, PetService.class).setAction(ACTION_QUICK_LEDGER), pf))
                .addAction(R.drawable.ic_pet_notify, "收起", PendingIntent.getService(this, 2,
                        new Intent(this, PetService.class).setAction(ACTION_STOP), pf));
        startForeground(1001, nb.build());
    }

    private void notifyAlert(int id, String title, String text) {
        try {
            ensureChannels();
            Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, "qwenpet_alert") : new Notification.Builder(this);
            nb.setContentTitle(title).setContentText(text).setSmallIcon(R.drawable.ic_pet_notify).setAutoCancel(true)
                    .setContentIntent(PendingIntent.getActivity(this, 3, new Intent(this, MainActivity.class),
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, nb.build());
        } catch (Exception ignored) {}
    }
}
