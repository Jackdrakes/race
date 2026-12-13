package com.gyro.controller;

import org.json.JSONException;
import org.json.JSONObject;

import java.net.URI;
import java.util.Locale;

record Pairing(String address, String sessionId) {
    static Pairing fromQr(String contents) throws JSONException {
        JSONObject payload = new JSONObject(contents);
        if (payload.optInt("version") != 1) throw new IllegalArgumentException("Unsupported Gyro QR code");
        return parse(payload.getString("address"), payload.getString("sessionId"));
    }

    static Pairing parse(String address, String sessionId) {
        String endpoint = address.trim();
        if (!endpoint.contains("://")) endpoint = "ws://" + endpoint;
        URI uri = URI.create(endpoint);
        boolean secure = "wss".equals(uri.getScheme());
        int port = uri.getPort();
        boolean validPort = secure ? port == -1 || (port >= 1 && port <= 65535) : port >= 1024 && port <= 65535;
        boolean validHost = secure ? uri.getHost() != null : "ws".equals(uri.getScheme()) && privateIPv4(uri.getHost());
        if (!validHost || !validPort || uri.getUserInfo() != null
                || uri.getQuery() != null || uri.getFragment() != null
                || !(uri.getRawPath().isEmpty() || "/socket".equals(uri.getRawPath()))) {
            throw new IllegalArgumentException("Enter the WebSocket address shown in Race Lab or Maze");
        }

        String code = sessionId.trim().toLowerCase(Locale.ROOT);
        if (!code.matches("[a-f0-9]{12}")) throw new IllegalArgumentException("Enter the 12-character session code");
        return new Pairing(uri.getScheme() + "://" + uri.getHost() + (port == -1 ? "" : ":" + port) + "/socket", code);
    }

    private static boolean privateIPv4(String host) {
        if (host == null || !host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return false;
        String[] octets = host.split("\\.");
        for (String octet : octets) {
            if (Integer.parseInt(octet) > 255 || (octet.length() > 1 && octet.startsWith("0"))) return false;
        }
        int first = Integer.parseInt(octets[0]);
        int second = Integer.parseInt(octets[1]);
        return first == 10 || (first == 172 && second >= 16 && second <= 31) || (first == 192 && second == 168);
    }
}
