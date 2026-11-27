package com.qwenpet.android;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.*;

/** 记账解析、合计、吐槽和设置时间规整的纯 Java 单测。 */
public class LedgerTest {

    @Test public void parseSimple() {
        Ledger.Parsed p = Ledger.parse("奶茶 18");
        assertTrue(p.ok);
        assertEquals("奶茶", p.item);
        assertEquals("饮品", p.category);
        assertEquals(18.0, p.amount, 1e-9);
    }

    @Test public void parseSentence() {
        Ledger.Parsed p = Ledger.parse("午饭花了35.5元");
        assertTrue(p.ok);
        assertEquals("午饭", p.item);
        assertEquals("餐饮", p.category);
        assertEquals(35.5, p.amount, 1e-9);
    }

    @Test public void parseFullWidthDigits() {
        Ledger.Parsed p = Ledger.parse("打车 ２５");
        assertTrue(p.ok);
        assertEquals(25.0, p.amount, 1e-9);
        assertEquals("交通", p.category);
    }

    @Test public void parseNoAmount() {
        assertFalse(Ledger.parse("奶茶").ok);
        assertFalse(Ledger.parse("").ok);
        assertFalse(Ledger.parse("奶茶 0").ok);
    }

    @Test public void totals() {
        long now = System.currentTimeMillis();
        List<Ledger.Entry> list = new ArrayList<>();
        list.add(new Ledger.Entry("a", now, "奶茶", "饮品", 18));
        list.add(new Ledger.Entry("b", now, "午饭", "餐饮", 35.5));
        list.add(new Ledger.Entry("c", now - 40L * 24 * 3600 * 1000, "衣服", "购物", 300));
        assertEquals(53.5, Ledger.totalOn(list, now, false), 1e-9);
        assertEquals("53.5", Ledger.money(53.5));
        assertEquals("18", Ledger.money(18));
        assertEquals("c", Ledger.newestFirst(list).get(2).id);
    }

    @Test public void commentHasNickAndTotal() {
        String c = Ledger.comment("奶茶", "饮品", 18, 53.5, "你");
        assertTrue(c.contains("今天一共花了53.5元"));
        assertFalse(c.contains("{nick}"));
        String big = Ledger.comment("手机", "购物", 3000, 3000, "白总");
        assertTrue(big.contains("你冷静一点"));
        assertFalse(big.contains("白总"));
    }

    @Test public void lines() {
        assertEquals("辛苦啦，喝点奶茶吧。", Lines.fill(Lines.MILKTEA, ""));
        assertEquals("不许加班了！", Lines.fill(Lines.OVERTIME, "白总"));
        assertEquals("明天有雨，记得带伞哦。", Lines.fill(Lines.UMBRELLA, null));
    }

    @Test public void timeNormalize() {
        assertEquals("09:05", Prefs.validTime("9:5", "18:00"));
        assertEquals("18:30", Prefs.validTime("18：30", "18:00"));
        assertEquals("18:00", Prefs.validTime("25:00", "18:00"));
        assertEquals("17:30", Prefs.validTime("abc", "17:30"));
    }
}
