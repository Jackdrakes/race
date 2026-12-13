package com.gyro.controller;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.zxing.client.android.Intents;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

import org.json.JSONException;

import java.util.Locale;

public final class ControllerActivity extends Activity implements SensorEventListener, Relay.Observer {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final MotionFilter motion = new MotionFilter();
    private Relay relay;
    private SensorManager sensors;
    private Sensor sensor;
    private Pairing pairing;

    private LinearLayout pedalRow, fields, pairingActions;
    private EditText address, code;
    private TextView connectionText, motionText, gameText;
    private Button mazeButton, raceButton, rateButton, accelerateButton, brakeButton;

    private boolean race, highRate, connected, foreground, throttle, brake;
    private long lastSensorNanos, lastUiNanos, rateStartNanos;
    private int rateSamples;
    private double measuredHz;
    private MotionFilter.Tilt tilt = MotionFilter.Tilt.NEUTRAL;
    private final Runnable keepalive = new Runnable() {
        @Override public void run() {
            if (!foreground) return;
            relay.keepalive(freshTilt(), throttle, brake, sendHz());
            main.postDelayed(this, 50);
        }
    };

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        relay = new Relay(this);
        sensors = getSystemService(SensorManager.class);
        sensor = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
        if (sensor == null) sensor = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        buildView();
    }

    private void buildView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24), dp(14), dp(24), dp(14));
        scroll.addView(content);
        setContentView(scroll);
        if (Build.VERSION.SDK_INT >= 30) {
            scroll.setOnApplyWindowInsetsListener((view, insets) -> {
                var safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                scroll.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }

        TextView title = label("Gyro Controller", 24);
        content.addView(title);
        LinearLayout modes = row(content);
        mazeButton = button(modes, "Maze", () -> selectMode(false));
        raceButton = button(modes, "Race", () -> selectMode(true));
        connectionText = label("Disconnected", 16);
        content.addView(connectionText);

        fields = row(content);
        address = new EditText(this);
        address.setSingleLine();
        address.setHint("WebSocket address");
        fields.addView(address, new LinearLayout.LayoutParams(0, dp(48), 2));
        code = new EditText(this);
        code.setSingleLine();
        code.setHint("Session code");
        fields.addView(code, new LinearLayout.LayoutParams(0, dp(48), 1));

        pairingActions = row(content);
        button(pairingActions, "Scan QR", this::scanQr);
        button(pairingActions, "Connect", this::manualPair);
        LinearLayout actions = row(content);
        button(actions, "Disconnect", () -> {
            pairing = null;
            releasePedals();
            relay.disconnect();
        });

        button(actions, "Calibrate", () -> {
            motion.calibrate();
            tilt = MotionFilter.Tilt.NEUTRAL;
            sendInput(true);
        });
        button(actions, "Restart", () -> relay.resetGame());
        rateButton = button(actions, "60 Hz", () -> {
            highRate = !highRate;
            refreshMode();
            startSensors();
        });

        gameText = label("Waiting for a race or maze", 15);
        motionText = label("Hold the phone in your playing position and tap Calibrate.", 14);
        content.addView(gameText);
        content.addView(motionText);
        pedalRow = row(content);
        brakeButton = pedal(pedalRow, "Brake / Reverse", false);
        accelerateButton = pedal(pedalRow, "Accelerate", true);
        refreshMode();
        connection("Disconnected", false);
    }

    private void selectMode(boolean nextRace) {
        if (race == nextRace) return;
        releasePedals();
        race = nextRace;
        refreshMode();
        startSensors();
        if (pairing != null) relay.connect(pairing, mode());
    }

    private void refreshMode() {
        mazeButton.setSelected(!race);
        raceButton.setSelected(race);
        mazeButton.setEnabled(race);
        raceButton.setEnabled(!race);
        pedalRow.setVisibility(race ? LinearLayout.VISIBLE : LinearLayout.GONE);
        rateButton.setVisibility(race ? Button.VISIBLE : Button.GONE);
        rateButton.setText(highRate ? "120 Hz" : "60 Hz");
    }

    private void manualPair() {
        try {
            pair(Pairing.parse(address.getText().toString(), code.getText().toString()));
        } catch (IllegalArgumentException error) {
            connectionText.setText(error.getMessage());
        }
    }

    private void pair(Pairing next) {
        releasePedals();
        pairing = next;
        address.setText(next.address());
        code.setText(next.sessionId());
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
        relay.connect(pairing, mode());
    }

    private void scanQr() {
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            connectionText.setText("Camera unavailable. Enter the LAN address and session code.");
            return;
        }
        new IntentIntegrator(this)
            .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt("Scan the Race Lab or Maze pairing code")
            .setBeepEnabled(false)
            .addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false)
            .initiateScan();
    }

    @Override public void onActivityResult(int requestCode, int resultCode, Intent data) {
        IntentResult result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (result == null) {
            super.onActivityResult(requestCode, resultCode, data);
        } else if (result.getContents() != null) {
            pairFromQr(result.getContents());
        } else if (result.getOriginalIntent() != null
                && result.getOriginalIntent().getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false)) {
            connectionText.setText("Camera permission is off. Allow it in Settings or enter the pairing details.");
        }
    }

    private void pairFromQr(String contents) {
        try {
            pair(Pairing.fromQr(contents));
        } catch (JSONException | IllegalArgumentException error) {
            connectionText.setText("Scan a Gyro pairing QR code from the desktop.");
        }
    }

    @Override public void onResume() {
        super.onResume();
        foreground = true;
        relay.setActive(true);
        startSensors();
        main.post(keepalive);
    }

    @Override public void onPause() {
        releasePedals();
        foreground = false;
        relay.setActive(false);
        sensors.unregisterListener(this);
        main.removeCallbacks(keepalive);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        super.onPause();
    }

    @Override public void onDestroy() {
        relay.dispose();
        super.onDestroy();
    }

    private void startSensors() {
        sensors.unregisterListener(this);
        motion.reset();
        lastSensorNanos = rateStartNanos = 0;
        rateSamples = 0;
        measuredHz = 0;
        tilt = MotionFilter.Tilt.NEUTRAL;
        if (foreground && (sensor == null || !sensors.registerListener(this, sensor, 1_000_000 / requestedHz()))) {
            motionText.setText("Motion sensor unavailable.");
        }
    }

    @Override public void onSensorChanged(SensorEvent event) {
        long timestamp = event.timestamp;
        if (timestamp <= lastSensorNanos) return;
        double seconds = lastSensorNanos == 0 ? 1.0 / requestedHz() : (timestamp - lastSensorNanos) / 1e9;
        lastSensorNanos = timestamp;
        int rotation = getWindowManager().getDefaultDisplay().getRotation();
        tilt = motion.sample(event.values[0], event.values[1], event.values[2], rotation, race, seconds);
        sendInput(false);
        if (rateStartNanos == 0) rateStartNanos = timestamp;
        else rateSamples++;
        long window = timestamp - rateStartNanos;
        if (window >= 1_000_000_000L) {
            measuredHz = rateSamples * 1e9 / window;
            rateSamples = 0;
            rateStartNanos = timestamp;
        }
        if (timestamp - lastUiNanos >= 80_000_000L) {
            lastUiNanos = timestamp;
            motionText.setText(String.format(Locale.US, "Steering %+.0f%%   ·   Sensor %.0f Hz", tilt.roll() * 100, measuredHz));
        }
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    private void pedalChanged(boolean accelerator, boolean pressed) {
        if (accelerator) throttle = pressed && connected;
        else brake = pressed && connected;
        accelerateButton.setActivated(throttle);
        brakeButton.setActivated(brake);
        sendInput(true);
    }

    private void releasePedals() {
        throttle = brake = false;
        accelerateButton.setActivated(false);
        brakeButton.setActivated(false);
        sendInput(true);
    }

    private void sendInput(boolean immediate) {
        relay.input(freshTilt(), throttle, brake, sendHz(), immediate);
    }

    private MotionFilter.Tilt freshTilt() {
        long age = SystemClock.elapsedRealtimeNanos() - lastSensorNanos;
        return lastSensorNanos != 0 && age < 100_000_000L ? tilt : MotionFilter.Tilt.NEUTRAL;
    }

    private int sendHz() {
        return race ? requestedHz() : 45;
    }

    private int requestedHz() {
        return race && highRate ? 120 : 60;
    }

    private String mode() {
        return race ? "race" : "maze";
    }

    @Override public void connection(String message, boolean nextConnected) {
        boolean newPeer = nextConnected && !connected;
        connected = nextConnected;
        connectionText.setText(message);
        fields.setVisibility(connected ? LinearLayout.GONE : LinearLayout.VISIBLE);
        pairingActions.setVisibility(connected ? LinearLayout.GONE : LinearLayout.VISIBLE);
        accelerateButton.setEnabled(connected);
        brakeButton.setEnabled(connected);
        if (newPeer) {
            motion.calibrate();
            tilt = MotionFilter.Tilt.NEUTRAL;
        }
        if (!connected) {
            releasePedals();
            gameText.setText("Waiting for a race or maze");
        }
        if (foreground && connected) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override public void state(String status, double elapsed) {
        gameText.setText(String.format(Locale.US, "%s  ·  %.1f s", status, elapsed));
    }

    @Override public void haptic(String effect, double intensity) {
        Vibrator vibrator = getSystemService(Vibrator.class);
        if (vibrator == null || !vibrator.hasVibrator() || !Double.isFinite(intensity) || intensity <= 0) return;
        int duration = switch (effect) {
            case "collision" -> 45;
            case "brake" -> 22;
            case "off_track" -> 70;
            case "exit" -> 110;
            case "reset" -> 35;
            default -> 0;
        };
        if (duration == 0) return;
        int amplitude = vibrator.hasAmplitudeControl()
            ? Math.max(1, Math.min(255, (int) Math.round(intensity * 255))) : VibrationEffect.DEFAULT_AMPLITUDE;
        vibrator.vibrate(VibrationEffect.createOneShot(duration, amplitude));
    }

    private LinearLayout row(LinearLayout root) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        root.addView(row);
        return row;
    }

    private TextView label(String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextColor(Color.rgb(226, 235, 224));
        view.setTextSize(size);
        view.setPadding(dp(4), dp(4), dp(4), dp(4));
        return view;
    }

    private Button button(LinearLayout parent, String title, Runnable action) {
        Button button = new Button(this);
        button.setText(title);
        button.setAllCaps(false);
        button.setOnClickListener(view -> action.run());
        parent.addView(button, new LinearLayout.LayoutParams(0, dp(45), 1));
        return button;
    }

    private Button pedal(LinearLayout parent, String title, boolean accelerator) {
        Button button = button(parent, title, () -> {});
        button.setMinHeight(dp(80));
        button.getLayoutParams().height = dp(80);
        button.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                view.getParent().requestDisallowInterceptTouchEvent(true);
                pedalChanged(accelerator, true);
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                pedalChanged(accelerator, false);
                view.performClick();
            }
            return true;
        });
        return button;
    }

    private int dp(int points) {
        return Math.round(points * getResources().getDisplayMetrics().density);
    }
}
