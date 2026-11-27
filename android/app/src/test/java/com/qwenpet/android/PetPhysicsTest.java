package com.qwenpet.android;

import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;

public class PetPhysicsTest {

    private PetPhysics.Pet pet(int id, float x, float y) {
        return new PetPhysics.Pet(id, x, y, 300, 300);
    }

    @Test
    public void gravityFalls() {
        List<PetPhysics.Pet> ps = new ArrayList<>();
        ps.add(pet(1, 100, 0));
        PetPhysics.step(ps, 0, 0, 1080, 2200, 0.05f);
        assertTrue(ps.get(0).vy > 0);
        assertTrue(ps.get(0).y > 0);
    }

    @Test
    public void staysInsideBottom() {
        List<PetPhysics.Pet> ps = new ArrayList<>();
        ps.add(pet(1, 100, 2000));
        ps.get(0).vy = 2000;
        for (int i = 0; i < 60; i++) PetPhysics.step(ps, 0, 0, 1080, 2200, 0.05f);
        assertTrue(ps.get(0).y + ps.get(0).h <= 2200.001f);
    }

    @Test
    public void wallBounce() {
        List<PetPhysics.Pet> ps = new ArrayList<>();
        ps.add(pet(1, 1000, 500));
        ps.get(0).vx = 4000;
        PetPhysics.StepResult r = PetPhysics.step(ps, 0, 0, 1080, 2200, 0.05f);
        assertTrue(ps.get(0).vx < 0);
        assertFalse(r.bounces.isEmpty());
    }

    @Test
    public void petsCollideAndSeparate() {
        List<PetPhysics.Pet> ps = new ArrayList<>();
        ps.add(pet(1, 100, 800)); ps.get(0).vx = 600;
        ps.add(pet(2, 380, 800)); ps.get(1).vx = -600;
        PetPhysics.StepResult r = PetPhysics.step(ps, 0, 0, 1080, 2200, 0.05f);
        assertFalse(r.collisions.isEmpty());
        assertTrue(ps.get(0).vx < 0 && ps.get(1).vx > 0);
        float d = (float) Math.hypot(ps.get(1).cx() - ps.get(0).cx(), ps.get(1).cy() - ps.get(0).cy());
        assertTrue(d >= ps.get(0).radius() + ps.get(1).radius() - 0.01f);
    }
}
