package com.qwenpet.android;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** 账本存在手机本地（SharedPreferences 里的一段 JSON），不上传、不进安装包。 */
public final class LedgerStore {
    private static final String PREFS = "qwenpet_ledger";
    private static final String KEY = "entries";
    private final SharedPreferences sp;

    public LedgerStore(Context ctx) {
        sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public synchronized List<Ledger.Entry> list() {
        List<Ledger.Entry> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(sp.getString(KEY, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                out.add(new Ledger.Entry(o.getString("id"), o.getLong("ts"), o.getString("item"),
                        o.optString("category", "其他"), o.getDouble("amount")));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private void save(List<Ledger.Entry> list) {
        JSONArray arr = new JSONArray();
        try {
            for (Ledger.Entry e : list) {
                JSONObject o = new JSONObject();
                o.put("id", e.id); o.put("ts", e.ts); o.put("item", e.item);
                o.put("category", e.category); o.put("amount", e.amount);
                arr.put(o);
            }
        } catch (Exception ignored) {}
        sp.edit().putString(KEY, arr.toString()).apply();
    }

    public synchronized Ledger.Entry add(Ledger.Parsed p) {
        List<Ledger.Entry> list = list();
        Ledger.Entry e = new Ledger.Entry(UUID.randomUUID().toString(), System.currentTimeMillis(), p.item, p.category, p.amount);
        list.add(e);
        save(list);
        return e;
    }

    public synchronized boolean remove(String id) {
        List<Ledger.Entry> list = list();
        boolean removed = false;
        for (int i = list.size() - 1; i >= 0; i--) if (list.get(i).id.equals(id)) { list.remove(i); removed = true; }
        if (removed) save(list);
        return removed;
    }
}
