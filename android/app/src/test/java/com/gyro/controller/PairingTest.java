package com.gyro.controller;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class PairingTest {
    @Test public void normalizesQrAndManualInput() throws Exception {
        Pairing expected = new Pairing("ws://192.168.1.20:8787/socket", "abcdef123456");
        assertEquals(expected, Pairing.parse("192.168.1.20:8787", " ABCDEF123456 "));
        assertEquals(expected, Pairing.fromQr("""
                {"version":1,"address":"ws://192.168.1.20:8787/socket","sessionId":"abcdef123456"}
                """));
    }

    @Test public void rejectsUnexpectedEndpointsAndInvalidCodes() {
        for (String invalid : new String[]{"8.8.8.8:8787", "localhost:8787", "ws://192.168.1.20:8787/path",
                "ws://user@192.168.1.20:8787/socket", "http://192.168.1.20:8787",
                "ws://192.168.1.20:8787/socket?extra=1"}) {
            assertThrows(IllegalArgumentException.class, () -> Pairing.parse(invalid, "abcdef123456"));
        }
        assertThrows(IllegalArgumentException.class, () -> Pairing.parse("10.0.0.1:8787", "invalid"));
    }

    @Test public void acceptsSecureHostedQrAndKeepsPublicCleartextDisabled() throws Exception {
        String host = "race-example.up.railway.app";
        String code = "abcdef123456";
        Pairing expected = new Pairing("wss://" + host + "/socket", code);
        assertEquals(expected, Pairing.parse("wss://" + host, code));
        assertEquals(expected, Pairing.fromQr(
            "{\"version\":1,\"address\":\"wss://" + host + "/socket\",\"sessionId\":\"" + code + "\"}"));
        assertThrows(IllegalArgumentException.class, () -> Pairing.parse("ws://" + host + ":8787", code));
        assertThrows(IllegalArgumentException.class, () -> Pairing.parse("wss://" + host + "/other", code));
    }
}
