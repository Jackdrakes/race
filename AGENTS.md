# Gyro engineering guide

## 1. Project overview and purpose
Gyro pairs a desktop 3D marble maze with an iPhone motion controller and native haptics over local Wi-Fi.

## 2. Current scope
The marble maze has one handcrafted level, one controller, and a keyboard fallback. Race Lab adds a separate desktop circuit editor, garage, and arcade race with phone controls and a keyboard fallback. See the root README for excluded features and verification status.

## 3. Monorepo structure
`game/` contains the Vite client and Node relay. `ios/` contains the Xcode project, app, and XCTest target. `android/` contains the Android Studio project, app, and local tests. Keep one root Git repository.

## 4. Technology stack
Use TypeScript, React, Vite, Three.js, Rapier, and ws for the game. Use SwiftUI, Core Motion, AVFoundation, Core Haptics, and URLSessionWebSocketTask on iOS.

## 5. Application architecture
Separate React HUD, Three.js rendering, Rapier simulation, input, protocol, and relay. Keep iOS views, motion, transport, and haptics independent of maze geometry. Race Lab shares the web app and Three.js but owns its circuit geometry, car assets, and race simulation.

## 6. Game mechanics and physics
The maze layout is the source of truth for walls, start, and exit. Advance physics in fixed steps. Smooth input, apply gravity in board coordinates, and interpolate render transforms. Keep contact feedback and exit detection in simulation time.

## 7. iOS motion processing
Capture a quaternion neutral reference, derive local relative axes, smooth and normalize with dead zone and sensitivity, then transmit the latest sample at a configurable rate. Support both landscape orientations. Race uses a faster adaptive roll filter and a shorter full-lock tilt than Maze. Positive pitch and roll steer toward the lowered top and right screen edges, respectively.

## 8. Haptics
Use one reusable Core Haptics engine, transient collision pulses, distinct reset and completion patterns, and collision throttling. Expose hardware support and local testing. Race Lab sends a sharp cue on car contact and a short rumble when leaving the track. Sustained overlap and time spent off track do not repeat the cue. Race braking pulses increase with brake pressure. The brake pedal engages reverse after a short hold at a stop. Race audio is generated on the desktop.

## 9. WebSocket protocol
The root README is the protocol reference. Validate version, role, type, bounds, and sequence at the network boundary. Route traffic only inside the current session and the controller’s selected game. The two desktop modes have independent browser slots.

## 10. Local network pairing
Use the desktop pairing QR or enter its WebSocket address and session code. Keep both devices on the same trusted LAN. Calibrate on the first connection of a new pairing and keep the phone awake while the controller is connected in the foreground.

## 11. Development setup
Install a supported Node.js version and Xcode with an iOS simulator runtime. Run `npm ci` in `game/`. Select your own development signing team for device installs.

## 12. Build, run, and test
Run `npm run dev`, `npm run build`, and `npm test` in `game/`. Run the GyroController scheme from `ios/GyroController.xcodeproj`. See the README for xcodebuild commands.

## 13. Coding conventions
Use descriptive names, typed protocol boundaries, and units in public interfaces. Prefer existing modules and keep rendering, physics, and transport side effects separate.

## 14. Testing requirements
Verify maze connectivity, fixed-step movement, reset and completion, protocol validation, connection loss, and both builds. Validate Core Motion, camera pairing, and haptic feel on physical hardware.

## 15. Security
Use the development relay on a trusted LAN and keep the development web UI and pairing API on loopback. The hosted production server uses HTTPS/WSS, expiring sessions, and a separate browser token. Run one hosted replica while sessions live in memory. Keep the local-network ATS allowance and never store credentials in Git.

## 16. Performance
Render on animation frames, simulate at 120 Hz, request 60 Hz iOS motion by default, and offer a measured 120 Hz prototype for Race. Keep only the latest motion sample for sending. Cap catch-up steps and throttle haptics.

## 17. Current implementation status
The browser game, local relay, and native controller are implemented. The thirteen Node tests cover maze solvability, rolling physics, relay behavior, circuit validation and export, ordered race checkpoints, braking, reverse, and off-track traction. The nine iOS simulator tests cover pairing and payload validation, synthetic orientation math, and native WebSocket input, state, feedback events, reset, and peer loss. The production web bundle and unsigned iOS device and simulator builds have been verified.

## 18. Known limitations
The MVP supports one maze and one pair. A signed build was installed and launched on an iPhone 16. Physical confirmation of the corrected steering directions, live camera scanning, and Core Haptics playback is pending. The web production build emits a size advisory for the bundled Rapier WebAssembly payload.

## 19. Architectural decisions
Use board-relative gravity and stationary colliders for stable contact. Apply the same board transform to all rendered objects. Use a single local relay with explicit roles and an ephemeral pairing identifier.

## 20. Future roadmap
Verify the full hardware loop, tune tilt and haptic feel, and revisit LAN discovery once pairing is validated.

## 21. Definition of done
The supported builds and tests pass, the maze can be completed, the two clients exchange current game and controller data, and any pending hardware checks are recorded.

## 22. Instructions for future coding agents
- Read AGENTS.md before making changes.
- Inspect existing implementations before creating new components.
- Preserve the monorepo structure.
- Do not introduce breaking communication protocol changes without updating both applications.
- Keep protocol documentation synchronized with implementation.
- Never claim that an iOS hardware feature has been tested when only tested in a simulator.
- Do not introduce cloud infrastructure without explicit approval.
- Do not add unnecessary dependencies.
- Never commit secrets, signing credentials or machine-specific configuration.
- Test relevant components after making changes.
- Update documentation when architecture or behavior changes.
- Record significant technical decisions and known limitations.
- Keep the current implementation status accurate.
- Preserve backward compatibility where practical.
- Prioritize stable, playable functionality over unnecessary visual or architectural complexity.

### Workspace instructions
- When the user types `/graphify`, invoke the graphify skill before beginning the task.
- Use `notion-company1` for company tasks and `notion-personal` for personal tasks, learning, and personal documentation.
- Ask when the Notion destination is ambiguous. Require explicit permission before transferring information between workspaces.
