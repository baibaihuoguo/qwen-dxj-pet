package com.qwenpet.android;

import java.util.Random;

/** 千问大小姐的台词。不使用「主人」等称呼，{nick} 一律替换成「你」。纯 Java，可单测。 */
public final class Lines {
    private Lines() {}

    static final String[] CLICK = {
            "哼，本小姐才没有在等你呢。",
            "今天也要好好工作哦，别偷懒。",
            "真是的……突然戳本小姐，会不好意思的啦。",
            "手别乱戳，帽子会歪的！",
            "看什么看，本小姐好看也不许一直看。",
            "有事就说，本小姐很忙的……才怪。"
    };
    static final String[] THROW = {
            "呀！你干嘛！",
            "不许把本小姐扔来扔去！",
            "哼，头都晕了……"
    };
    static final String[] COLLIDE = {
            "哎呀！别撞本小姐！",
            "喂！走路看路呀！",
            "哼，挤什么挤，屏幕这么大！"
    };
    static final String[] OVERTIME_COMPLAIN = {
            "哼，点也没用！今天必须下班！",
            "还点？本小姐都挡在这了还想卷？",
            "不行不行！再不休息本小姐要生气了！",
            "别挣扎了，工作明天再做啦！",
            "哼！再硬点我就一直挡着不走！",
            "好啦好啦……真拿你没办法，点我一下或把我拖开才放行哦。"
    };
    static final String OVERTIME_RELEASE = "哼，就这一次哦。";
    static final String MILKTEA = "辛苦啦，喝点奶茶吧。";
    static final String OVERTIME = "不许加班了！";
    static final String UMBRELLA = "明天有雨，记得带伞哦。";
    static final String HELLO = "哼，你可算来了。点我说话，长按或双击可以叫出快捷菜单哦。";

    private static final Random RND = new Random();

    static String fill(String tpl, String nick) {
        return tpl.replace("{nick}", "你");
    }

    static String pick(String[] list, String nick) {
        return fill(list[RND.nextInt(list.length)], nick);
    }
}
