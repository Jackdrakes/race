package com.gyro.controller;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class MotionFilterTest {
    @Test public void uprightRaceTurnsTowardTheLoweredEdgeInBothLandscapeGrips() {
        for (int rotation : new int[]{1, 3}) {
            MotionFilter filter = new MotionFilter();
            int sign = rotation == 1 ? 1 : -1;
            assertEquals(0, filter.sample(sign, 0, 0, rotation, true, 1.0 / 60).roll(), 0.001);
            assertTrue(filter.sample(sign * .966, sign * .259, 0, rotation, true, .1).roll() > .5);
            assertTrue(filter.sample(sign * .966, -sign * .259, 0, rotation, true, .1).roll() < -.5);
        }
    }

    @Test public void flatMazeTiltsTowardTheLoweredTopAndRightEdges() {
        for (int rotation : new int[]{1, 3}) {
            MotionFilter filter = new MotionFilter();
            int sign = rotation == 1 ? 1 : -1;
            filter.sample(0, 0, 1, rotation, false, .1);
            MotionFilter.Tilt moved = filter.sample(-sign * .25, sign * .25, .935, rotation, false, .1);
            assertTrue(moved.pitch() > .4);
            assertTrue(moved.roll() > .4);
            filter.calibrate();
            assertEquals(0, filter.sample(-sign * .25, sign * .25, .935, rotation, false, .1).roll(), .001);
        }
    }

    @Test public void switchingScreenOrientationRecalibrates() {
        MotionFilter filter = new MotionFilter();
        filter.sample(0, 0, 1, 1, true, .1);
        filter.sample(0, -.3, .954, 1, true, .1);
        assertEquals(0, filter.sample(0, .3, .954, 3, true, .1).roll(), .001);
    }
}
