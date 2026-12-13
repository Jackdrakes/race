package com.gyro.controller;

import android.view.Surface;

final class MotionFilter {
    record Tilt(double pitch, double roll) {
        static final Tilt NEUTRAL = new Tilt(0, 0);
    }

    private double neutralPitch, neutralRoll, lastPitch, lastRoll, pitch, roll;
    private boolean hasSample;
    private int rotation = -1;

    void reset() {
        hasSample = false;
        pitch = roll = 0;
    }

    void calibrate() {
        neutralPitch = lastPitch;
        neutralRoll = lastRoll;
        pitch = roll = 0;
    }

    Tilt sample(double x, double y, double z, int screenRotation, boolean race, double seconds) {
        // ROTATION_90 puts the phone's natural top on the left. Negate sensor acceleration to get physical down.
        double right = switch (screenRotation) {
            case Surface.ROTATION_90 -> y;
            case Surface.ROTATION_180 -> x;
            case Surface.ROTATION_270 -> -y;
            default -> -x;
        };
        double top = switch (screenRotation) {
            case Surface.ROTATION_90 -> -x;
            case Surface.ROTATION_180 -> y;
            case Surface.ROTATION_270 -> x;
            default -> -y;
        };
        lastPitch = Math.toDegrees(Math.atan2(top, Math.hypot(right, z)));
        lastRoll = Math.toDegrees(Math.atan2(right, Math.hypot(top, z)));
        if (!hasSample || screenRotation != rotation) {
            hasSample = true;
            rotation = screenRotation;
            calibrate();
        }
        double dt = Math.max(0, Math.min(0.1, seconds));
        double targetRoll = lastRoll - neutralRoll;
        double rollRate = race ? Math.min(110, 37 + Math.abs(targetRoll - roll) * 5) : 18;
        pitch += (lastPitch - neutralPitch - pitch) * (1 - Math.exp(-18 * dt));
        roll += (targetRoll - roll) * (1 - Math.exp(-rollRate * dt));
        return new Tilt(normalize(pitch, 25), normalize(roll, race ? 24 : 25));
    }

    private static double normalize(double degrees, double fullTilt) {
        double deadZone = 0.08;
        double magnitude = Math.max(0, Math.min(1, (Math.abs(degrees) / fullTilt - deadZone) / (1 - deadZone)));
        return Math.copySign(magnitude, degrees);
    }
}
