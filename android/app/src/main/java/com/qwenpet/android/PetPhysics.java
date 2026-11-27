package com.qwenpet.android;

/** 多桌宠物理：重力、拖拽、抛掷、屏幕边缘反弹、互相碰撞弹开。坐标为屏幕像素。 */
public class PetPhysics {
    public static final float GRAVITY = 4200f;      // px/s^2
    public static final float WALL_RESTITUTION = 0.62f;
    public static final float PET_RESTITUTION = 0.85f;
    public static final float GROUND_FRICTION = 0.86f;
    public static final float MAX_SPEED = 4200f;

    public static class Pet {
        public final int id;
        public float x, y;          // 左上角
        public float vx, vy;
        public int w, h;
        public boolean dragging;
        public boolean grounded;

        public Pet(int id, float x, float y, int w, int h) {
            this.id = id; this.x = x; this.y = y; this.w = w; this.h = h;
        }
        public float cx() { return x + w / 2f; }
        public float cy() { return y + h * 0.55f; }
        public float radius() { return Math.min(w, h) * 0.42f; }
    }

    public static class CollisionEvent {
        public final int a, b;
        public final float strength;
        CollisionEvent(int a, int b, float s) { this.a = a; this.b = b; this.strength = s; }
    }

    public static class BounceEvent {
        public final int id;
        public final String side;
        BounceEvent(int id, String side) { this.id = id; this.side = side; }
    }

    public static class StepResult {
        public final java.util.List<CollisionEvent> collisions = new java.util.ArrayList<>();
        public final java.util.List<BounceEvent> bounces = new java.util.ArrayList<>();
    }

    private static void clampSpeed(Pet p) {
        float s = (float) Math.hypot(p.vx, p.vy);
        if (s > MAX_SPEED) { p.vx = p.vx / s * MAX_SPEED; p.vy = p.vy / s * MAX_SPEED; }
    }

    /** area: 可用屏幕区域（左上与宽高）。原地修改 pets。 */
    public static StepResult step(java.util.List<Pet> pets, float ax, float ay, float aw, float ah, float dt) {
        StepResult res = new StepResult();
        float right = ax + aw, bottom = ay + ah;
        for (Pet p : pets) {
            if (p.dragging) { p.vx = 0; p.vy = 0; continue; }
            p.vy += GRAVITY * dt;
            p.vx *= 0.995f; p.vy *= 0.995f;
            clampSpeed(p);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.x < ax) { p.x = ax; if (p.vx < 0) { p.vx = -p.vx * WALL_RESTITUTION; res.bounces.add(new BounceEvent(p.id, "left")); } }
            if (p.x + p.w > right) { p.x = right - p.w; if (p.vx > 0) { p.vx = -p.vx * WALL_RESTITUTION; res.bounces.add(new BounceEvent(p.id, "right")); } }
            if (p.y < ay) { p.y = ay; if (p.vy < 0) { p.vy = -p.vy * WALL_RESTITUTION; res.bounces.add(new BounceEvent(p.id, "top")); } }
            boolean wasAir = !p.grounded;
            if (p.y + p.h > bottom) {
                p.y = bottom - p.h;
                if (p.vy > 0) {
                    if (p.vy > 120) res.bounces.add(new BounceEvent(p.id, "bottom"));
                    p.vy = -p.vy * WALL_RESTITUTION;
                    if (Math.abs(p.vy) < 90) p.vy = 0;
                }
                p.vx *= GROUND_FRICTION;
                if (Math.abs(p.vx) < 20) p.vx = 0;
                p.grounded = true;
                if (wasAir && p.vy == 0) { /* landed */ }
            } else if (p.y + p.h < bottom - 4) {
                p.grounded = false;
            }
        }
        for (int i = 0; i < pets.size(); i++) {
            for (int j = i + 1; j < pets.size(); j++) {
                Pet a = pets.get(i), b = pets.get(j);
                float dx = b.cx() - a.cx(), dy = b.cy() - a.cy();
                float dist = (float) Math.hypot(dx, dy);
                float minDist = a.radius() + b.radius();
                if (dist >= minDist || minDist == 0) continue;
                if (dist < 0.0001f) { dx = 1; dy = 0; dist = 1; }
                float nx = dx / dist, ny = dy / dist;
                float overlap = minDist - dist;
                if (a.dragging && !b.dragging) { b.x += nx * overlap; b.y += ny * overlap; }
                else if (b.dragging && !a.dragging) { a.x -= nx * overlap; a.y -= ny * overlap; }
                else if (!a.dragging && !b.dragging) {
                    a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
                    b.x += nx * overlap / 2; b.y += ny * overlap / 2;
                }
                float rvx = b.vx - a.vx, rvy = b.vy - a.vy;
                float vn = rvx * nx + rvy * ny;
                if (vn > 0) continue;
                float imp = -(1 + PET_RESTITUTION) * vn / 2f;
                if (!a.dragging) { a.vx -= imp * nx; a.vy -= imp * ny; }
                if (!b.dragging) { b.vx += imp * nx; b.vy += imp * ny; }
                res.collisions.add(new CollisionEvent(a.id, b.id, Math.abs(vn)));
            }
        }
        return res;
    }
}
