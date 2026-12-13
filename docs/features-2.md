# Race Lab multiplayer plan

Start with two people racing on the same Wi-Fi. Each racer has their own browser view and can pair an iPhone or use the keyboard. Once a two-player race is stable, test up to four players before raising the room limit.

## 1. Create a room and pair each racer

- Add **Host race** and **Join race** to Race Lab. The host selects the circuit and lap count. Other players join from a browser using an invite link or room code.
- Give each player a distinct driver slot and a private controller QR code. That QR pairs an iPhone to one car. A driver can join the room and play with the keyboard while their controller is disconnected.
- Show a lobby with driver names, connected status, and readiness. Enable **Start race** for the host once joined drivers have loaded the race and marked themselves ready.
- Keep the existing local single-player flow. For multiplayer testing, make the host explicitly start a LAN room so other devices can join without broadly exposing the current local relay.

## 2. Run one shared race on the host

- Extract reusable race simulation logic from the Three.js renderer and run it on the room host. Keep one authoritative copy of car movement, collisions, lap checkpoints, penalties, and results.
- Start with the current Monza layout and built-in cars. The host publishes the exact track, car profile versions, grid positions, and countdown time to every player. Use the [asset loading plan](features-1.md#4-load-deployed-assets-before-the-race) to make sure every browser is ready before the synchronized countdown.
- Route keyboard and iPhone steering and pedal inputs to the owning driver slot. Validate the room, driver, controller token, and input sequence on the host. Drop stale inputs and release pedals on disconnect.
- Keep the simulation at a fixed step and profile the existing 120 Hz target with two, then four racers. Start with state snapshots at 20–30 Hz and interpolate remote cars in each browser. Keep the phone sampling rate independent of snapshot frequency. If local steering feels delayed, predict the local car in the browser and correct it toward the host state.

## 3. Handle race events and connection loss

- Send player-specific impact haptics from the host so the same collision does not fire twice on one phone. Use shared race state for positions and lap times.
- If a controller drops, its car coasts with released controls and the player can use the keyboard. Let a disconnected browser reclaim its slot with a reconnect token. After a short grace period, retire that car from the result.
- Let the host end a room explicitly. If the host disappears, return everyone to the lobby with a clear message. Revisit host migration after the first playable LAN version.

## 4. Verify the first multiplayer milestone

- Two separate devices join one room, see the same countdown, and complete a full race with matching finish order and lap times.
- Pair two iPhones and verify that each phone steers, accelerates, and brakes only its own car. Test with one keyboard player as well.
- Exercise contact, off-track reentry, controller loss, browser reconnect, and delayed or dropped messages. Measure frame time, snapshot jitter, and steering response before expanding to four racers.

Online matchmaking and internet hosting are a later phase. Design the room protocol so a deployed server can host it later, and validate the LAN mode before deciding how to expose it publicly.
