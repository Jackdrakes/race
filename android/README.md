# Gyro Controller for Android

The native Android controller uses the same local WebSocket relay as the iPhone app. It supports the Marble Maze and Race Lab, QR or manual pairing, landscape tilt, calibration, and vibration feedback. Race adds accelerator and brake/reverse pedals. The screen stays awake while the app is connected in the foreground.

## Build and run

1. Open this folder in Android Studio. The project uses JDK 17 and Android SDK Platform 35. It supports phones running Android 8.0 or later.
2. Select a connected Android phone and run the **app** configuration. Use a physical phone to check tilt and haptics.
3. Run the desktop game from `game/` with `npm ci` and `npm run dev`. Connect the Mac and phone to the same Wi-Fi.
4. Open Marble Maze or Race Lab on the Mac. Select the corresponding tab on the phone, tap **Scan QR**, and allow camera access when prompted. If the camera is unavailable, enter the private LAN address and session code shown under **Controller**.
5. Hold the phone in your playing grip and tap **Calibrate**. Lower a screen edge to steer. In Race, hold **Accelerate** on the right or **Brake / Reverse** on the left.

The Race tab requests 60 Hz by default. Tap **60 Hz** to request 120 Hz and check the displayed **Sensor** rate for what the handset delivers. The app uses the gravity sensor when available and falls back to the accelerometer.

From this directory, run `./gradlew assembleDebug testDebugUnitTest` to build the debug APK and run the local tests. The APK is at `app/build/outputs/apk/debug/app-debug.apk`.

The relay accepts one controller per session. Disconnect the iPhone before pairing the Android phone to the same session. The app accepts cleartext WebSocket pairing only to private IPv4 addresses on trusted Wi-Fi. Version 0.1.2 also accepts secure `wss://` pairing codes from the hosted game, which lets the phone and Mac use different networks.

The debug APK builds and all five local tests pass. On an Android 15 emulator, the QR camera opens after permission is granted and returns to the controller after cancellation or permission denial. Scanning a pairing code, steering, pedals, and vibration still need a physical Android phone check.
