# Gyro

Gyro offers a 3D marble maze and the Race Lab circuit editor and arcade racer in a desktop browser. The native Gyro Controller app lets you steer by tilting an iPhone and uses Core Haptics for maze impacts, reset, completion, and race contact and off-track cues. The browser and phone pair through a local or hosted WebSocket relay. Race Lab attempts direct WebRTC by default and falls back to WebSocket.

## Play on the Mac

Use Node.js 22.12+, 24, or 26 with npm. The browser needs WebGL 2. The first dependency install requires internet access. Play and pairing run locally afterward.

```sh
cd game
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Start at the lower-left marker and roll into the green exit ring. The timer starts on the first steering input. Hold a directional key to tilt and release it to ease the board back toward neutral. The marble keeps rolling while it loses momentum.

| Keys | Action |
| --- | --- |
| W / ↑ | Tilt away from you |
| S / ↓ | Tilt toward you |
| A / ← | Tilt left |
| D / → | Tilt right |
| R | Reset the maze |

Set **Maximum tilt** to adjust the board angle from 6° to 22°. Directional keys take priority while held. After reaching the exit, select **Play again** or press **R**. The keyboard works with or without a controller.

To build and serve the production bundle with its pairing relay:

```sh
npm run build
npm run preview
```

Stop the dev server before starting preview on the default ports.

## Race Lab

Open [Race Lab](http://127.0.0.1:5173/race) from the same web server. The starter circuit is a shortened, flat study of Monza's GP layout. It follows the named corner sequence, with dimensions adapted for the browser race. [Real circuit reference](https://www.formula1.com/en/information/italy-autodromo-nazionale-monza.FiJN1jnQlRLeHqOxIt13m)

- **Circuit** lets you move control points, set track width, and add or remove points. The first point is the start and finish line. Layouts autosave locally and can be moved between browsers as JSON.
- **Export Blender mesh** saves the road surface as a Z-up Wavefront OBJ in metres. Import it in Blender with **File → Import → Wavefront (.obj)**. Use JSON for layouts you want to reopen in the planner.
- **Garage** offers a formula car and a GT car with different handling. Import a self-contained GLB to replace the player model for the current page session. Models face positive Z by default. Adjust the model rotation if needed.
- **Start race** runs a one- to three-lap arcade race against three computer drivers. Use **W** to accelerate, **A/D** to steer, and **S** or **Space** to brake. Hold brake at a stop to reverse and drive back onto the road yourself if you leave it. The **Sound** button controls engine revs, off-road tire noise, and crashes on the desktop. The arrow keys also work.
- **Controller** opens the pairing QR on the desktop. Select **Race** in Gyro Controller, scan the QR, then start a race in the browser. Hold the phone in landscape, tap **Calibrate**, and lower the left or right edge to steer. Steering works with the screen upright or facing up. Use the right thumb for **Accelerate** and the left thumb for **Brake / Reverse**. A tap applies light braking. Holding increases braking force and makes the phone pulses stronger and closer together while slowing. Keep holding at a stop to reverse. Car contact gives a sharp pulse, and leaving the track gives a brief rumble. Both use the controller’s **Haptics** and **Intensity** settings.

The phone's **Maze** and **Race** tabs select which desktop page it controls. You can leave both pages open and switch between them without rescanning. Switching briefly reconnects the phone to the selected game. Losing the connection or changing tabs releases the race inputs.

## Install Gyro Controller on an iPhone

Use Xcode with the iOS SDK and an iPhone running iOS 17 or later.

1. Open `ios/GyroController.xcodeproj` and select the **GyroController** scheme.
2. Connect or select your iPhone in Xcode. Enable Developer Mode on the phone if prompted.
3. In **Signing & Capabilities**, choose your development team and enable automatic signing. If the bundle ID is unavailable to your team, set a unique development bundle ID locally.
4. Choose the iPhone as the run destination and press **⌘R**.
5. Connect the Mac and iPhone to the same Wi-Fi network. Open the game on the Mac and **Gyro Controller** on the iPhone.
6. Select **Scan QR code**, grant camera access, and scan the code in the browser. For manual pairing, copy the full WebSocket address and 12-character session code from the game. Allow local network access when iOS prompts.
7. Hold the phone in landscape in a comfortable neutral position when pairing. Gyro calibrates on first connection. Tap **Calibrate** whenever you change your grip. The screen stays awake while the controller is connected and Gyro is in the foreground. Lower the edge in the direction you want the marble to move. Use **Settings** to adjust the dead zone, send rate, and haptics.

Use **Test haptics** on the connection screen or in controller settings to test a pulse locally. A phone without supported haptic hardware displays an unavailable state. The simulator can exercise app logic and connectivity and displays that same state.

## LAN configuration

The relay listens on IPv4 port `8787`. The game and pairing endpoint are served on Mac loopback port `5173` at the canonical origin shown above. The pairing QR uses a detected private LAN IPv4 address, with `en0` preferred. If the address shown belongs to the wrong interface, set the Mac's actual Wi-Fi IPv4 address:

```sh
GYRO_LAN_HOST=192.168.1.20 npm run dev
```

Replace the example IP with the address under **System Settings → Wi-Fi → Details → TCP/IP**. `GYRO_WEB_PORT` and `GYRO_RELAY_PORT` override the respective ports. The process prints the new game and relay addresses. The QR is disabled when no LAN address can be selected. Keyboard play remains available.

If pairing fails, check **Settings → Privacy & Security → Local Network** on the iPhone, the Mac firewall, and whether the Wi-Fi network isolates clients. Keep the relay on a trusted private LAN and leave the port unforwarded. The pairing code scopes the session and traffic uses plaintext WebSockets. The iOS app uses the local-network ATS allowance. [Apple local networking documentation](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)

## Wire protocol v1

The native [Android controller](android/README.md) uses this same protocol for Maze and Race Lab.

Application frames are UTF-8 JSON objects sent as WebSocket text to `/socket`. The Race WebRTC transport uses the same JSON input frames on its DataChannel. Every frame carries `version` (integer `1`), `type` (string), and `payload` (object). `controller.input` also requires a top-level `sequence`. The relay accepts ordinary messages up to 2 KiB and WebRTC signaling up to 16 KiB. It validates required fields, rejects malformed or role-forbidden messages, and clamps finite out-of-range numbers. Unknown fields are ignored.

The QR text is a separate JSON object with exactly the connection data the controller needs:

```json
{"version":1,"address":"ws://192.168.1.20:8787/socket","sessionId":"a1b2c3d4e5f6"}
```

The loopback-only `GET /api/pairing` returns those fields plus `gameAddress` (loopback relay URL) and `qr` (PNG data URI). When no LAN address is available, `address` and `qr` are null.

| Type | Sender → receiver | Payload |
| --- | --- | --- |
| `session.join` | Game or controller → relay | `role` is `game` or `controller`. `sessionId` is 12 lowercase hexadecimal characters. Optional `game` is `maze` (default) or `race`. First frame after opening. Hosted browsers also include the `gameToken` from the pairing API. Race peers advertise experimental signaling support with optional `rtc: true`. |
| `session.ready` | Relay → joining client | `peerConnected` is a boolean. Confirms the assigned role. Optional `rtc: true` means both paired Race peers advertised support. |
| `session.peer` | Relay → paired client | `peerConnected` is a boolean. Sent when the other peer joins or leaves. Optional `rtc: true` has the same meaning as in `session.ready`. |
| `session.ping` | Relay → joined clients | Empty object. Application heartbeat for timeout detection. |
| `session.error` | Relay → rejected client | `code` is `invalid_session`, `role_busy`, `invalid_message`, or `forbidden`. Followed by a policy close (1008). |
| `controller.input` | Controller → game | `pitch` and `roll` are finite numbers clamped to `[-1,1]`. Positive pitch is forward. Positive roll is right. Optional boolean `throttle` and `brake` fields represent held race pedals and default to released when absent. `sequence` is a nonnegative safe integer that increases per socket. |
| `game.command` | Controller → game | `action` is `reset`. |
| `game.state` | Game → controller | `status` is `ready`, `playing`, or `completed`. `elapsedTime` is seconds clamped to `[0,86400]`. The relay sends cached state when a controller joins. |
| `haptic.play` | Game → controller | `effect` is `collision`, `off_track`, `brake`, `exit`, or `reset`. Finite `intensity` and `sharpness` are clamped to `[0,1]`. |
| `rtc.signal` | Paired Race peers via relay | `id` identifies the negotiation. Browser sends `kind: "offer"`, iOS sends `kind: "answer"`, and either peer can send `kind: "stop"`. Offers and answers carry data-only `sdp` with gathered ICE candidates. Offers can include `iceServers`. |
| `rtc.probe` | Browser → controller → browser | `sequence` is a nonnegative safe integer. The browser sends `echo: false` and the controller returns `echo: true` on the same transport for RTT measurement. |

```json
{"version":1,"type":"controller.input","sequence":123,"payload":{"pitch":0.25,"roll":-0.42}}
{"version":1,"type":"haptic.play","payload":{"effect":"collision","intensity":0.65,"sharpness":0.5}}
{"version":1,"type":"game.state","payload":{"status":"playing","elapsedTime":12.4}}
{"version":1,"type":"game.command","payload":{"action":"reset"}}
```

A client has five seconds to join. The relay accepts one loopback browser per game mode and one controller per session. It sends controller input and commands only to the selected mode and returns only that game’s state and haptics. Duplicate browser slots or a second controller receive `role_busy`. The relay heartbeats every five seconds using WebSocket ping/pong and a `session.ping` frame, and terminates missing pong responses. Both clients time out after 16 seconds without relay messages and reconnect with exponential backoff from 400 ms to a maximum of eight seconds. After 10 minutes with no clients connected, the relay rotates the code and clears session state. Restarting the relay also creates a new code. Pair again if the app reports an expired code.

The iPhone samples motion at approximately 60 Hz and sends the latest normalized snapshot at 45 Hz for Maze and 60 Hz for Race by default. Maze sending is adjustable from 15–60 Hz. Race offers 60, 100, and 120 Hz sensor requests and a separate send limit. The phone reports measured sensor Hz and the 95th percentile sample gap from delivered motion timestamps. A single cadence serves both Race transports, repeats the current pedal state, and sends pedal changes promptly. The phone keeps one WebSocket motion write in flight and skips a motion tick if the DataChannel has a backlog. The relay drops duplicate or older sequences and drops motion if the receiving socket has a write backlog. The browser retains only the latest input. Race roll tapers during the last 40 ms before the existing 130 ms timeout. Maze input expires after 300 ms. A controller loss neutralizes both modes immediately. Both Race transports share the sequence across a switch. Game status changes publish immediately, with timer updates capped at roughly 5 Hz. Haptics are event-driven and impacts are throttled at both ends.

See the [WebRTC prototype guide](docs/webrtc-controller.md) for pairing, the WebSocket override, ICE configuration, and measured RTT.

## Deploy on Railway

Deploy `game/` as one Node service. The public URL serves the Maze at `/`, Race Lab at `/race`, and controller traffic at `/socket`. The game runs on the desktop browser. Install the native controller separately on the phone. Online pairing requires Android controller 0.1.2 or later. The current iOS controller already accepts secure WebSocket addresses.

1. On Railway, create a service from this repository and set its root directory to `/game`.
2. Set the build command to `npm run build`, the start command to `npm start`, and the healthcheck path to `/health`. Keep one replica. The production server listens on Railway's `PORT`.
3. In **Settings → Networking**, generate a public domain. The server reads `RAILWAY_PUBLIC_DOMAIN` and advertises its `wss://` address automatically. For a custom domain, set `GYRO_PUBLIC_ORIGIN` to the exact HTTPS origin the browser opens.
4. Open the public URL on the desktop, go to the game you want to play, and scan its **Controller** QR from the matching tab on your phone. The devices can use different networks.

Each browser page gets its own pairing session. The phone QR contains the relay address and session code. The pairing API returns a separate browser token that stays out of the QR. A browser keeps its session through a temporary reconnect. Reloading the page or restarting the Node service can require scanning a fresh QR. Sessions live in memory on the one replica, and each session connects one controller. Multiplayer races use a separate design.

To run the production server locally, run `npm ci`, `npm run build`, and `npm start` from `game/`, then open `http://127.0.0.1:8080/race`. Continue using `npm run dev` for the existing local Wi‑Fi pairing flow.

## Engineering and verification

The hand-authored maze is a connected tree with exactly one start-to-exit route. Three.js and Rapier use the same wall dimensions. The 120 Hz physics loop rotates gravity in board coordinates and interpolates the marble and board transforms for rendering. The maze controller calibrates using a relative quaternion. Race steering reads the change in Core Motion's gravity vector toward either screen edge, and Race Lab softens small steering inputs near center.

```sh
# From game/
npm test
npm run build

# From the repository root
xcodebuild -project ios/GyroController.xcodeproj -scheme GyroController \
  -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO

xcodebuild -project ios/GyroController.xcodeproj -scheme GyroController \
  -destination 'generic/platform=iOS' build CODE_SIGNING_ALLOWED=NO

# Replace the name with an installed simulator from xcrun simctl list devices available
xcodebuild -project ios/GyroController.xcodeproj -scheme GyroController \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' test
```

To exercise native WebSocket transport in XCTest, start `npm run dev` with the browser game closed and pass `TEST_RUNNER_GYRO_TEST_WEB_ORIGIN=http://127.0.0.1:5173` to the simulator test command. The test uses an in-process game peer and verifies controller input, reset, incoming game state and haptics, and peer loss. It skips when the environment variable is absent.

Verified with Node.js 26 and Xcode 27.2. The fourteen Node tests and ten iOS 27.2 simulator tests passed, including the native relay exchange and left and right steering with synthetic upright-phone readings in both landscape orientations. The web production build and unsigned device and simulator builds succeeded. Browser checks exercised keyboard play, simulated LAN input, haptic events, reset, stale input, reconnection, and the completion screen.

The marble maze supports one handcrafted level and one active controller pair. The production game includes Rapier's local WebAssembly payload and emits a Vite bundle-size advisory. The signed controller was installed and launched on an iPhone 16. Physical verification remains pending for camera QR and LAN permissions, the corrected steering directions in both landscape positions, and the feel of impact, reset, and completion haptics.
