package com.gyro.controller;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONException;
import org.json.JSONObject;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

final class Relay {
    interface Observer {
        void connection(String message, boolean connected);
        void state(String status, double elapsed);
        void haptic(String effect, double intensity);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final OkHttpClient client = new OkHttpClient();
    private final Observer observer;
    private Pairing pairing;
    private WebSocket socket;
    private String game = "maze";
    private boolean active, connected;
    private int retries;
    private long sequence, lastReceived, lastSentNanos;
    private final Runnable retry = this::open;
    private final Runnable watchdog = this::checkHeartbeat;

    Relay(Observer observer) {
        this.observer = observer;
    }

    void connect(Pairing next, String mode) {
        pairing = next;
        game = mode;
        retries = 0;
        open();
    }

    void disconnect() {
        pairing = null;
        close();
        observer.connection("Disconnected", false);
    }

    void setActive(boolean foreground) {
        active = foreground;
        if (!foreground) close();
        else if (pairing != null) open();
    }

    void dispose() {
        disconnect();
        client.dispatcher().executorService().shutdown();
        client.connectionPool().evictAll();
    }

    void input(MotionFilter.Tilt tilt, boolean throttle, boolean brake, int hz, boolean immediate) {
        if (!connected || socket == null || socket.queueSize() > 0) return;
        long now = SystemClock.elapsedRealtimeNanos();
        if (!immediate && now - lastSentNanos < 950_000_000L / hz) return;
        JSONObject payload = json("pitch", tilt.pitch(), "roll", tilt.roll());
        if ("race".equals(game)) {
            put(payload, "throttle", throttle);
            put(payload, "brake", brake);
        }
        JSONObject envelope = message("controller.input", payload);
        put(envelope, "sequence", sequence++);
        if (socket.send(envelope.toString())) lastSentNanos = now;
    }

    void keepalive(MotionFilter.Tilt tilt, boolean throttle, boolean brake, int hz) {
        if (SystemClock.elapsedRealtimeNanos() - lastSentNanos >= 45_000_000L) {
            input(tilt, throttle, brake, hz, false);
        }
    }

    void resetGame() {
        if (connected && socket != null) {
            socket.send(message("game.command", json("action", "reset")).toString());
        }
    }

    private void open() {
        close();
        if (!active || pairing == null) return;
        observer.connection(retries == 0 ? "Connecting…" : "Reconnecting…", false);
        String sessionId = pairing.sessionId();
        String selectedGame = game;
        lastReceived = SystemClock.elapsedRealtime();
        socket = client.newWebSocket(new Request.Builder().url(pairing.address()).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket peer, Response response) {
                main.post(() -> {
                    if (socket != peer) return;
                    peer.send(message("session.join", json(
                        "role", "controller", "sessionId", sessionId, "game", selectedGame)).toString());
                });
            }

            @Override public void onMessage(WebSocket peer, String text) {
                main.post(() -> {
                    if (socket == peer) receive(text);
                });
            }

            @Override public void onFailure(WebSocket peer, Throwable error, Response response) {
                main.post(() -> lost(peer, "Connection interrupted. Retrying…"));
            }

            @Override public void onClosing(WebSocket peer, int code, String reason) {
                main.post(() -> lost(peer, "Connection closed. Retrying…"));
            }
        });
        main.postDelayed(watchdog, 1000);
    }

    private void checkHeartbeat() {
        if (socket == null) return;
        if (SystemClock.elapsedRealtime() - lastReceived > 16_000) lost(socket, "Connection timed out. Retrying…");
        else main.postDelayed(watchdog, 1000);
    }

    private void receive(String text) {
        try {
            JSONObject envelope = new JSONObject(text);
            if (envelope.optInt("version") != 1) return;
            JSONObject payload = envelope.getJSONObject("payload");
            lastReceived = SystemClock.elapsedRealtime();
            switch (envelope.optString("type")) {
                case "session.ready", "session.peer" -> {
                    connected = payload.getBoolean("peerConnected");
                    retries = 0;
                    observer.connection(connected ? "Connected" : "Waiting for game", connected);
                }
                case "session.error" -> {
                    String code = payload.getString("code");
                    if ("role_busy".equals(code)) {
                        lost(socket, "Another controller is paired. Retrying…");
                    } else {
                        pairing = null;
                        close();
                        observer.connection("invalid_session".equals(code)
                            ? "Pairing expired. Scan the current QR code." : "The relay rejected the connection.", false);
                    }
                }
                case "game.state" -> {
                    if (connected) observer.state(payload.getString("status"), payload.getDouble("elapsedTime"));
                }
                case "haptic.play" -> {
                    if (connected) observer.haptic(payload.getString("effect"), payload.getDouble("intensity"));
                }
            }
        } catch (JSONException ignored) {
            // Ignore an invalid relay frame without replacing live input.
        }
    }

    private void lost(WebSocket peer, String status) {
        if (peer != socket) return;
        close();
        observer.connection(status, false);
        if (active && pairing != null) {
            main.postDelayed(retry, Math.min(8000, 400L << Math.min(retries++, 5)));
        }
    }

    private void close() {
        main.removeCallbacks(retry);
        main.removeCallbacks(watchdog);
        WebSocket previous = socket;
        socket = null;
        connected = false;
        sequence = 0;
        lastSentNanos = 0;
        if (previous != null) previous.cancel();
    }

    private static JSONObject message(String type, JSONObject payload) {
        return json("version", 1, "type", type, "payload", payload);
    }

    private static JSONObject json(Object... keyValues) {
        JSONObject object = new JSONObject();
        for (int index = 0; index < keyValues.length; index += 2) {
            put(object, (String) keyValues[index], keyValues[index + 1]);
        }
        return object;
    }

    private static void put(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (JSONException error) {
            throw new IllegalArgumentException("Invalid Gyro message", error);
        }
    }
}
