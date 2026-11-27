package com.qwenpet.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.EditorInfo;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 手机端主界面：纯白 + 深海靛蓝极简卡片风（与电脑版视觉统一，无任何测试项）。
 * 包含：桌宠状态控制、随手记账与账本、日常定时陪伴与偏好设置。
 */
public class MainActivity extends Activity {
    private static final int REQ_OVERLAY = 9001;
    private static final int REQ_NOTIFY = 9002;

    private static final int BG_PAGE = Color.parseColor("#F4F6FB");
    private static final int COLOR_INDIGO = Color.parseColor("#2B356A");
    private static final int COLOR_ACCENT = Color.parseColor("#4F5BD5");
    private static final int COLOR_MUTED = Color.parseColor("#6E7899");
    private static final int COLOR_BORDER = Color.parseColor("#E3E8F5");
    private static final int COLOR_SOFT = Color.parseColor("#EEF2FB");

    private SharedPreferences sp;
    private LedgerStore store;
    private LinearLayout ledgerList;
    private TextView todayVal;
    private TextView monthVal;
    private TextView statusBadge;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.parseColor("#2B356A"));
        }
        sp = Prefs.get(this);
        store = new LedgerStore(this);
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        }
        buildUi();
        if (Settings.canDrawOverlays(this) && !PetService.running && sp.getBoolean("autoStart", true)) {
            startPet(PetService.ACTION_START);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshLedger();
        refreshStatus();
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable roundBg(int color, int strokeColor, int strokePx, float rDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(rDp));
        if (strokePx > 0) d.setStroke(strokePx, strokeColor);
        return d;
    }

    private LinearLayout createCard(LinearLayout parent) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(16), dp(16), dp(16));
        card.setBackground(roundBg(Color.WHITE, COLOR_BORDER, dp(1), 16));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(14);
        parent.addView(card, lp);
        return card;
    }

    private TextView cardTitle(LinearLayout card, String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setTextColor(COLOR_INDIGO);
        t.setPadding(0, 0, 0, dp(10));
        card.addView(t);
        return t;
    }

    private TextView pillButton(LinearLayout row, String text, boolean primary, View.OnClickListener l) {
        TextView bt = new TextView(this);
        bt.setText(text);
        bt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        bt.setGravity(Gravity.CENTER);
        bt.setPadding(dp(12), dp(10), dp(12), dp(10));
        if (primary) {
            bt.setTextColor(Color.WHITE);
            bt.setTypeface(Typeface.DEFAULT_BOLD);
            bt.setBackground(roundBg(COLOR_ACCENT, COLOR_ACCENT, 0, 12));
        } else {
            bt.setTextColor(COLOR_INDIGO);
            bt.setBackground(roundBg(COLOR_SOFT, COLOR_BORDER, dp(1), 12));
        }
        bt.setOnClickListener(l);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        p.setMargins(dp(4), 0, dp(4), 0);
        row.addView(bt, p);
        return bt;
    }

    private EditText settingField(LinearLayout parent, String label, String value, int inputType) {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.bottomMargin = dp(10);

        TextView t = new TextView(this);
        t.setText(label);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTextColor(COLOR_INDIGO);
        r.addView(t, new LinearLayout.LayoutParams(dp(126), ViewGroup.LayoutParams.WRAP_CONTENT));

        EditText e = new EditText(this);
        e.setText(value);
        e.setInputType(inputType);
        e.setSingleLine(true);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        e.setTextColor(COLOR_INDIGO);
        e.setPadding(dp(11), dp(8), dp(11), dp(8));
        e.setBackground(roundBg(BG_PAGE, COLOR_BORDER, dp(1), 10));
        r.addView(e, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        parent.addView(r, rp);
        return e;
    }

    private Bitmap loadAvatar() {
        try (InputStream is = getAssets().open("daisj/images/idle.webp")) {
            return BitmapFactory.decodeStream(is);
        } catch (Exception ignored) {
            return null;
        }
    }

    private void buildUi() {
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG_PAGE);
        sv.setFillViewport(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(16), dp(16), dp(36));
        sv.addView(root);
        setContentView(sv);

        // ========== 1. 顶部深海靛蓝 Hero 卡片 ==========
        LinearLayout hero = new LinearLayout(this);
        hero.setOrientation(LinearLayout.VERTICAL);
        hero.setPadding(dp(18), dp(18), dp(18), dp(18));
        GradientDrawable heroBg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[]{Color.parseColor("#2B356A"), Color.parseColor("#4A56B8")});
        heroBg.setCornerRadius(dp(18));
        hero.setBackground(heroBg);
        root.addView(hero);

        LinearLayout heroTop = new LinearLayout(this);
        heroTop.setOrientation(LinearLayout.HORIZONTAL);
        heroTop.setGravity(Gravity.CENTER_VERTICAL);
        hero.addView(heroTop);

        ImageView avatar = new ImageView(this);
        avatar.setScaleType(ImageView.ScaleType.FIT_CENTER);
        avatar.setBackground(roundBg(Color.parseColor("#26FFFFFF"), Color.parseColor("#44FFFFFF"), dp(1), 16));
        avatar.setPadding(dp(4), dp(4), dp(4), dp(4));
        Bitmap bmp = loadAvatar();
        if (bmp != null) avatar.setImageBitmap(bmp);
        LinearLayout.LayoutParams avLp = new LinearLayout.LayoutParams(dp(64), dp(64));
        avLp.rightMargin = dp(14);
        heroTop.addView(avatar, avLp);

        LinearLayout heroInfo = new LinearLayout(this);
        heroInfo.setOrientation(LinearLayout.VERTICAL);
        heroTop.addView(heroInfo, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        LinearLayout titleRow = new LinearLayout(this);
        titleRow.setOrientation(LinearLayout.HORIZONTAL);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        heroInfo.addView(titleRow);

        TextView appTitle = new TextView(this);
        appTitle.setText("千问大小姐桌宠");
        appTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        appTitle.setTypeface(Typeface.DEFAULT_BOLD);
        appTitle.setTextColor(Color.WHITE);
        titleRow.addView(appTitle);

        statusBadge = new TextView(this);
        statusBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        statusBadge.setPadding(dp(8), dp(3), dp(8), dp(3));
        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        badgeLp.leftMargin = dp(8);
        titleRow.addView(statusBadge, badgeLp);

        TextView heroSub = new TextView(this);
        heroSub.setText("轻点说话小跳 · 长按或双击出快捷条 · 手指一甩满屏弹跳");
        heroSub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        heroSub.setTextColor(Color.parseColor("#D5DDF8"));
        heroSub.setPadding(0, dp(6), 0, 0);
        heroInfo.addView(heroSub);

        LinearLayout heroActions = new LinearLayout(this);
        heroActions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams haLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        haLp.topMargin = dp(16);
        hero.addView(heroActions, haLp);

        TextView btnStart = new TextView(this);
        btnStart.setText("请出大小姐");
        btnStart.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btnStart.setTypeface(Typeface.DEFAULT_BOLD);
        btnStart.setTextColor(COLOR_INDIGO);
        btnStart.setGravity(Gravity.CENTER);
        btnStart.setPadding(dp(12), dp(10), dp(12), dp(10));
        btnStart.setBackground(roundBg(Color.WHITE, Color.WHITE, 0, 12));
        btnStart.setOnClickListener(v -> {
            ensureOverlayThenStart();
            v.postDelayed(this::refreshStatus, 300);
        });
        LinearLayout.LayoutParams b1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f);
        b1.rightMargin = dp(8);
        heroActions.addView(btnStart, b1);

        TextView btnSpawn = new TextView(this);
        btnSpawn.setText("再来一只");
        btnSpawn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btnSpawn.setTextColor(Color.WHITE);
        btnSpawn.setGravity(Gravity.CENTER);
        btnSpawn.setPadding(dp(10), dp(10), dp(10), dp(10));
        btnSpawn.setBackground(roundBg(Color.parseColor("#33FFFFFF"), Color.parseColor("#55FFFFFF"), dp(1), 12));
        btnSpawn.setOnClickListener(v -> startPet(PetService.ACTION_SPAWN));
        LinearLayout.LayoutParams b2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        b2.rightMargin = dp(8);
        heroActions.addView(btnSpawn, b2);

        TextView btnStop = new TextView(this);
        btnStop.setText("收起");
        btnStop.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btnStop.setTextColor(Color.WHITE);
        btnStop.setGravity(Gravity.CENTER);
        btnStop.setPadding(dp(10), dp(10), dp(10), dp(10));
        btnStop.setBackground(roundBg(Color.parseColor("#24FFFFFF"), Color.parseColor("#44FFFFFF"), dp(1), 12));
        btnStop.setOnClickListener(v -> {
            startPet(PetService.ACTION_STOP);
            Toast.makeText(this, "大小姐先回去了", Toast.LENGTH_SHORT).show();
            v.postDelayed(this::refreshStatus, 300);
        });
        heroActions.addView(btnStop, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.8f));

        // ========== 2. 账本卡片 ==========
        LinearLayout ledgerCard = createCard(root);
        cardTitle(ledgerCard, "我的账本");

        LinearLayout statsRow = new LinearLayout(this);
        statsRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams srLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        srLp.bottomMargin = dp(12);
        ledgerCard.addView(statsRow, srLp);

        todayVal = addStatBox(statsRow, "今日支出", true);
        monthVal = addStatBox(statsRow, "本月累计", false);

        LinearLayout inputRow = new LinearLayout(this);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);
        ledgerCard.addView(inputRow, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        final EditText input = new EditText(this);
        input.setHint("写「奶茶 18」或「午饭花了35」");
        input.setSingleLine(true);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        input.setTextColor(COLOR_INDIGO);
        input.setHintTextColor(Color.parseColor("#9AA3BD"));
        input.setPadding(dp(12), dp(10), dp(12), dp(10));
        input.setBackground(roundBg(BG_PAGE, COLOR_BORDER, dp(1), 12));
        input.setImeOptions(EditorInfo.IME_ACTION_DONE);
        LinearLayout.LayoutParams inLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        inLp.rightMargin = dp(8);
        inputRow.addView(input, inLp);

        TextView addBtn = new TextView(this);
        addBtn.setText("记一笔");
        addBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        addBtn.setTypeface(Typeface.DEFAULT_BOLD);
        addBtn.setTextColor(Color.WHITE);
        addBtn.setPadding(dp(16), dp(10), dp(16), dp(10));
        addBtn.setBackground(roundBg(COLOR_ACCENT, COLOR_ACCENT, 0, 12));
        Runnable submitLedger = () -> {
            Ledger.Parsed p = Ledger.parse(input.getText().toString());
            if (!p.ok) {
                Toast.makeText(this, "没找到金额，写成「奶茶 18」这样就行", Toast.LENGTH_SHORT).show();
                return;
            }
            store.add(p);
            double today = Ledger.totalOn(store.list(), System.currentTimeMillis(), false);
            String c = Ledger.comment(p.item, p.category, p.amount, today, Prefs.nick(sp));
            input.setText("");
            refreshLedger();
            if (Settings.canDrawOverlays(this)) {
                Intent i = new Intent(this, PetService.class)
                        .setAction(PetService.ACTION_LEDGER)
                        .putExtra(PetService.EXTRA_TEXT, c);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i); else startService(i);
            } else {
                Toast.makeText(this, c, Toast.LENGTH_LONG).show();
            }
        };
        addBtn.setOnClickListener(v -> submitLedger.run());
        input.setOnEditorActionListener((tv, actionId, ev) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) { submitLedger.run(); return true; }
            return false;
        });
        inputRow.addView(addBtn);

        TextView ledgerHint = new TextView(this);
        ledgerHint.setText("数据仅保存在本机 · 长按或双击桌面大小姐也可随时记账");
        ledgerHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        ledgerHint.setTextColor(COLOR_MUTED);
        ledgerHint.setPadding(0, dp(8), 0, dp(8));
        ledgerCard.addView(ledgerHint);

        ledgerList = new LinearLayout(this);
        ledgerList.setOrientation(LinearLayout.VERTICAL);
        ledgerCard.addView(ledgerList);

        // ========== 3. 日常陪伴与偏好设置卡片（全部真实定时生效，无测试按钮） ==========
        LinearLayout cfgCard = createCard(root);
        cardTitle(cfgCard, "日常提醒与偏好");

        final EditText tea = settingField(cfgCard, "送奶茶间隔(分)", String.valueOf(Prefs.milkteaMinutes(sp)), InputType.TYPE_CLASS_NUMBER);
        final EditText off = settingField(cfgCard, "下班拦屏时间", Prefs.offWork(sp), InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_TIME);
        final EditText city = settingField(cfgCard, "天气城市", Prefs.city(sp), InputType.TYPE_CLASS_TEXT);
        final EditText rainT = settingField(cfgCard, "查明天天气", Prefs.rainTime(sp), InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_TIME);

        final CheckBox rainOn = new CheckBox(this);
        rainOn.setText("明天有雨时递伞提醒");
        rainOn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        rainOn.setTextColor(COLOR_INDIGO);
        rainOn.setChecked(Prefs.rainOn(sp));
        rainOn.setPadding(0, dp(2), 0, dp(10));
        cfgCard.addView(rainOn);

        final TextView sizeLabel = new TextView(this);
        sizeLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        sizeLabel.setTextColor(COLOR_INDIGO);
        sizeLabel.setText("大小：" + sp.getInt("scalePct", 100) + "%");
        cfgCard.addView(sizeLabel);

        final SeekBar size = new SeekBar(this);
        size.setMax(130);
        size.setProgress(sp.getInt("scalePct", 100) - 20);
        size.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int v, boolean u) {
                sizeLabel.setText("大小：" + (v + 20) + "%");
                sp.edit().putInt("scalePct", v + 20).apply();
                if (PetService.running) startPet(PetService.ACTION_RELOAD);
            }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) {}
        });
        cfgCard.addView(size);

        final TextView volLabel = new TextView(this);
        volLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        volLabel.setTextColor(COLOR_INDIGO);
        volLabel.setPadding(0, dp(10), 0, 0);
        volLabel.setText("音量：" + Prefs.volume(sp) + "%");
        cfgCard.addView(volLabel);

        final SeekBar vol = new SeekBar(this);
        vol.setMax(100);
        vol.setProgress(Prefs.volume(sp));
        vol.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int v, boolean u) {
                volLabel.setText("音量：" + v + "%");
                sp.edit().putInt("volume", v).apply();
            }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) {}
        });
        cfgCard.addView(vol);

        LinearLayout saveRow = new LinearLayout(this);
        saveRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams svLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        svLp.topMargin = dp(14);
        cfgCard.addView(saveRow, svLp);

        pillButton(saveRow, "保存设置", true, v -> {
            int teaMin;
            try { teaMin = Integer.parseInt(tea.getText().toString().trim()); } catch (NumberFormatException e) { teaMin = 60; }
            sp.edit()
                    .putInt("milkteaMin", Math.max(1, Math.min(1440, teaMin)))
                    .putString("offWork", Prefs.validTime(off.getText().toString(), "18:00"))
                    .putString("city", city.getText().toString().trim())
                    .putString("rainTime", Prefs.validTime(rainT.getText().toString(), "17:30"))
                    .putBoolean("rainOn", rainOn.isChecked())
                    .apply();
            off.setText(Prefs.offWork(sp));
            rainT.setText(Prefs.rainTime(sp));
            if (PetService.running) startPet(PetService.ACTION_RELOAD);
            Toast.makeText(this, "设置已保存", Toast.LENGTH_SHORT).show();
        });

        TextView foot = new TextView(this);
        foot.setText("若系统省电策略清理了后台，重新打开本应用大小姐会自动回来。");
        foot.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        foot.setTextColor(COLOR_MUTED);
        foot.setGravity(Gravity.CENTER);
        foot.setPadding(dp(8), dp(14), dp(8), 0);
        root.addView(foot);

        refreshLedger();
        refreshStatus();
    }

    private TextView addStatBox(LinearLayout row, String label, boolean first) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        box.setBackground(roundBg(BG_PAGE, COLOR_BORDER, dp(1), 12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        if (first) lp.rightMargin = dp(8);
        row.addView(box, lp);

        TextView lb = new TextView(this);
        lb.setText(label);
        lb.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        lb.setTextColor(COLOR_MUTED);
        box.addView(lb);

        TextView val = new TextView(this);
        val.setText("¥0");
        val.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        val.setTypeface(Typeface.DEFAULT_BOLD);
        val.setTextColor(COLOR_INDIGO);
        val.setPadding(0, dp(2), 0, 0);
        box.addView(val);
        return val;
    }

    private void refreshStatus() {
        if (statusBadge == null) return;
        if (PetService.running) {
            statusBadge.setText("陪伴中");
            statusBadge.setTextColor(Color.parseColor("#E6FFFA"));
            statusBadge.setBackground(roundBg(Color.parseColor("#3322C55E"), Color.parseColor("#6622C55E"), dp(1), 10));
        } else {
            statusBadge.setText("未请出");
            statusBadge.setTextColor(Color.parseColor("#E2E8F0"));
            statusBadge.setBackground(roundBg(Color.parseColor("#26FFFFFF"), Color.parseColor("#44FFFFFF"), dp(1), 10));
        }
    }

    private void refreshLedger() {
        if (ledgerList == null) return;
        List<Ledger.Entry> all = store.list();
        long now = System.currentTimeMillis();
        todayVal.setText("¥" + Ledger.money(Ledger.totalOn(all, now, false)));
        monthVal.setText("¥" + Ledger.money(Ledger.totalOn(all, now, true)));

        ledgerList.removeAllViews();
        SimpleDateFormat f = new SimpleDateFormat("MM-dd HH:mm", Locale.CHINA);
        int shown = 0;
        for (final Ledger.Entry e : Ledger.newestFirst(all)) {
            if (shown++ >= 30) break;
            LinearLayout itemRow = new LinearLayout(this);
            itemRow.setOrientation(LinearLayout.HORIZONTAL);
            itemRow.setGravity(Gravity.CENTER_VERTICAL);
            itemRow.setPadding(dp(10), dp(10), dp(10), dp(10));
            itemRow.setBackground(roundBg(BG_PAGE, COLOR_BORDER, dp(1), 12));
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rp.bottomMargin = dp(8);

            TextView cat = new TextView(this);
            cat.setText(e.category);
            cat.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            cat.setTextColor(COLOR_ACCENT);
            cat.setPadding(dp(7), dp(3), dp(7), dp(3));
            cat.setBackground(roundBg(COLOR_SOFT, COLOR_BORDER, dp(1), 8));
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = dp(10);
            itemRow.addView(cat, cp);

            LinearLayout mid = new LinearLayout(this);
            mid.setOrientation(LinearLayout.VERTICAL);
            TextView name = new TextView(this);
            name.setText(e.item);
            name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            name.setTextColor(COLOR_INDIGO);
            name.setTypeface(Typeface.DEFAULT_BOLD);
            mid.addView(name);

            TextView ts = new TextView(this);
            ts.setText(f.format(new Date(e.ts)));
            ts.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
            ts.setTextColor(COLOR_MUTED);
            mid.addView(ts);
            itemRow.addView(mid, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

            TextView amt = new TextView(this);
            amt.setText("¥" + Ledger.money(e.amount));
            amt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            amt.setTypeface(Typeface.DEFAULT_BOLD);
            amt.setTextColor(COLOR_INDIGO);
            itemRow.addView(amt);

            itemRow.setOnLongClickListener(v -> {
                new AlertDialog.Builder(this)
                        .setMessage("删除这一笔？\n" + e.item + " ¥" + Ledger.money(e.amount))
                        .setPositiveButton("删除", (d, w) -> { store.remove(e.id); refreshLedger(); })
                        .setNegativeButton("取消", null)
                        .show();
                return true;
            });
            ledgerList.addView(itemRow, rp);
        }
        if (all.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText("还没有记录，长按或双击桌面大小姐就能随手记一笔。");
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setTextColor(COLOR_MUTED);
            empty.setPadding(dp(4), dp(6), dp(4), dp(6));
            ledgerList.addView(empty);
        }
    }

    private void ensureOverlayThenStart() {
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "请打开「显示在其他应用上层」，大小姐才能出现在桌面上", Toast.LENGTH_LONG).show();
            startActivityForResult(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())), REQ_OVERLAY);
            return;
        }
        startPet(PetService.ACTION_START);
    }

    private void startPet(String action) {
        if (!PetService.ACTION_STOP.equals(action) && !Settings.canDrawOverlays(this)) {
            ensureOverlayThenStart();
            return;
        }
        Intent i = new Intent(this, PetService.class).setAction(action);
        if (PetService.ACTION_STOP.equals(action)) {
            if (PetService.running) startService(i);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i); else startService(i);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_OVERLAY) {
            if (Settings.canDrawOverlays(this)) {
                startPet(PetService.ACTION_START);
                refreshStatus();
            } else {
                Toast.makeText(this, "没有悬浮窗权限，大小姐出不来。可以在系统设置里手动打开后再试。", Toast.LENGTH_LONG).show();
            }
        }
    }
}
