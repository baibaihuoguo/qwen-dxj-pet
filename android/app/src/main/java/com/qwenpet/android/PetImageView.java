package com.qwenpet.android;

import android.content.Context;
import android.widget.ImageView;

/** 悬浮宠物视图：重写 performClick，使触摸监听产生的点击语义对无障碍服务可见。 */
public class PetImageView extends ImageView {
    public PetImageView(Context context) { super(context); }

    @Override
    public boolean performClick() { return super.performClick(); }
}
