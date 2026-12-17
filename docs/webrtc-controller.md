# Race Lab WebRTC prototype

Race Lab attempts direct WebRTC by default and falls back to WebSocket. This lets the browser and native iOS controller send frequent Race input over a direct DataChannel while keeping the relay for pairing, signaling, game state, reset, and haptics. The same WebSocket relay can carry input over a local Wi-Fi network or over Railway.

## Transport and input

The browser offers one `controller-input` DataChannel with `ordered: false` and `maxRetransmits: 0`. The iOS app installs the incoming channel. Each side gathers ICE candidates before sending its SDP through the paired session. The browser shows `WebRTC connecting`, then `WebRTC (host/host)` once it receives valid direct input and identifies the selected ICE pair. A pair containing `relay` uses TURN. `srflx` and `prflx` identify mapped addresses and cannot establish whether the traffic stayed on the LAN.

Input keeps the existing versioned JSON snapshot with normalized pitch, roll, accelerator, and brake. Both paths share a sequence counter so a late frame cannot replace newer input. A serial Core Motion queue records the newest Race reading. One native cadence reads, filters, and sends the latest snapshot on either transport. The cadence uses absolute deadlines and skips missed ticks instead of replaying them. Pedal edges can still request an immediate send. If the DataChannel is busy or a WebSocket write is in progress, motion waits for the next tick without accumulating a queue. WebSocket stays active during negotiation and resumes carrying input if setup exceeds 12 seconds, the channel fails, or direct input stalls. The browser holds the last Race roll during a short gap, tapers it over the final 40 ms of the watchdog window, and neutralizes all controls at the existing 130 ms expiry. A disconnect neutralizes immediately. An open DataChannel has at least 750 ms to resume delivering input before switching paths. Add `&controllerWatchdogMs=250` to trial a different neutralization threshold. The supported override range is 100–500 ms.

The phone’s motion sampling, steering filter, send limit, network path, 120 Hz physics loop, and browser rendering each affect when steering appears on screen. Core Motion requests may differ from delivered samples. Race exposes both measured sensor frequency and the 95th percentile sample gap. Browser FPS and physics stepping appear in the Controller panel during a race.

## Setup

1. From `game/`, run `npm ci` and `npm run dev` on the desktop. On Windows, use a current Chrome or Edge and allow the relay port on trusted private Wi-Fi if the firewall prompts. The browser stays on loopback. The pairing QR gives the iPhone the desktop’s LAN address. `GYRO_LAN_HOST` overrides automatic address selection.
2. Build and run the `GyroController` scheme on the iPhone from the Mac using a signed build. Xcode resolves the pinned native WebRTC framework. On the iPhone, allow Local Network access and allow Camera if using the QR scanner. WebRTC carries only data.
3. Open [the prototype in Race Lab](http://127.0.0.1:5173/race?controllerTransport=webrtc&controllerBenchmark=1). On the phone, select **Race**, scan the QR code or enter the displayed address and session code, and calibrate in your playing grip. For the initial trial select **100 Hz** sampling and **60 Hz** send limit. Check the measured frequency on the phone.
4. For an input session using WebSocket only, add `controllerTransport=websocket` and pair again. Keep `controllerBenchmark=1` if you want the echo benchmark. The browser and relay need the prototype code for the in-game benchmark, even when testing WebSocket. Existing controllers without RTC capability can still play over WebSocket.

With a prototype build on a hosted server, use the same query on its HTTPS `/race` URL. Pairing and negotiation follow the hosted WSS connection. ICE selects the input path independently. When ICE selects local host candidates on the same LAN, steering traffic can take the same direct path used during local development. The existing Railway deployment can be measured with the script below.

### ICE settings

With no environment overrides, peers try host candidates. Both devices can be on the same Wi-Fi and still be isolated by the access point. For an existing ICE service, supply comma-separated `GYRO_STUN_URLS` and `GYRO_TURN_URLS` on the game server. Supply the coturn REST shared secret as `GYRO_TURN_SECRET` on the game server only. The pairing endpoint issues TURN credentials that expire after one hour. Reload the page for fresh credentials if beginning a new test after that window. Keep TURN testing on a controlled deployment. The pairing endpoint currently issues temporary credentials to any caller with access to it. [coturn configuration](https://github.com/coturn/coturn/blob/master/README.turnserver)

## Repeat the benchmark

1. Start a race and open **Controller**. Run the **WebSocket 60 Hz** and **WebRTC 60 Hz** probes, then repeat at 100 Hz with the phone’s send limit set to 100 Hz. Keep the phone in the foreground, repeat each run, and record measured sensor Hz, send limit, browser FPS, and the ICE pair. Use separate WebSocket-only and direct sessions to compare play feel. In the paired A/B session, the probe buttons change the echo path while live input stays on its current transport.
2. Test the same endpoints on an idle network and with controlled traffic or packet loss. On a controlled TURN test network, block the direct peer route and allow the TURN endpoint. Confirm the selected pair shows `relay`. Interrupt the direct route with signaling still available and verify that inputs resume over WebSocket. Disconnect and reconnect the controller and try backgrounding it with a pedal held. Steering and pedals should return to neutral before resuming from a current snapshot.
3. For motion-to-screen latency, film the phone and monitor together at 240 fps. Start with the car in the same position and speed, then repeat distinct left and right tilts from neutral. Count frames between the start of the tilt and the first visible steering response. Each frame is about 4.17 ms at 240 fps. Repeat at least 20 times per transport, with the same grip, camera view, and settings. Keep these measurements separate from RTT.

From `game/`, with the local Race Lab tab closed, run the relay-only benchmark against a local server and the existing Railway deployment.

```sh
node scripts/relay-rtt.mjs http://127.0.0.1:5173 https://race-production-90c4172e.up.railway.app
```

The in-game benchmark sends identical JSON echoes on either path and measures RTT on the browser’s monotonic clock. It reports locally skipped probes separately from missing replies. The `liveInput` fields show the P95 and longest gaps between fresh Race input snapshots on each route while the run is active. Use those gaps to check whether steering keeps receiving updates during a race. The relay-only script runs both roles on the same machine and uses existing game-state and input messages, so it also works on older deployments. Jitter is the mean absolute difference in RTT between adjacent received probes in sequence order. RTT includes both directions and echo processing. It does not measure motion-to-screen latency.

## Results from 17 December 2026

The browser comparison used Brave on the Mac and a native macOS fixture that exercised the iOS app’s Swift transport and the same WebRTC SDK with synthetic 60 Hz input. The selected pair was `host/host`. Pairing to first direct input took 0.50 s in the final run and about 1.09 s in the previous run. The race rendered at about 60 FPS. All 180 echoes in each run arrived, with zero reorder or stale-input events during the steady-state runs. Closing the channel and separately suppressing direct input at the receiver both triggered WebSocket fallback. After suppressing input, 24 of 24 WebSocket probes returned with the final watchdog settings.

| Browser ↔ native SDK | Probe Hz | Median RTT | Mean RTT | P95 RTT | P99 RTT | Jitter |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Local WebSocket | 60 | 1.20 ms | 1.26 ms | 1.70 ms | 2.00 ms | 0.22 ms |
| Direct WebRTC | 60 | 1.00 ms | 0.99 ms | 1.40 ms | 1.90 ms | 0.26 ms |
| Local WebSocket | 100 | 1.20 ms | 1.39 ms | 2.80 ms | 4.40 ms | 0.56 ms |
| Direct WebRTC | 100 | 0.90 ms | 1.01 ms | 2.10 ms | 3.00 ms | 0.47 ms |

The relay-only comparison ran from the same Mac. Railway is the existing hosted WebSocket service in Singapore. The script sent 180 probes per row with zero reordering. One 100 Hz Railway run missed six responses. A prior run returned all 180 at that rate. Missing responses cover the whole echo path and cannot identify which stage dropped them. The relay-only comparison and the browser/native test used different clients and payloads.

| Relay | Probe Hz | Received | Median RTT | Mean RTT | P95 RTT | P99 RTT | Jitter |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Local WebSocket | 60 | 180/180 | 0.50 ms | 0.55 ms | 0.90 ms | 1.40 ms | 0.13 ms |
| Railway WebSocket | 60 | 180/180 | 190.24 ms | 196.75 ms | 290.12 ms | 337.36 ms | 26.18 ms |
| Local WebSocket | 100 | 180/180 | 0.40 ms | 0.73 ms | 1.54 ms | 10.64 ms | 0.39 ms |
| Railway WebSocket | 100 | 174/180 | 181.46 ms | 182.81 ms | 259.94 ms | 284.20 ms | 17.32 ms |

### iPhone 16

The signed app paired with Brave over a direct `host/host` DataChannel. Negotiation to first input took 298 ms. In the first 60 Hz run, local WebSocket returned 180/180 echoes with a 42.5 ms median, 52.51 ms mean, 143.0 ms P95, 192.2 ms P99, and 22.64 ms jitter. There were two stale-input events and no reordered echoes. The WebRTC path switched back to WebSocket before its probe run completed, so this run yielded no steady-state direct RTT. This informed the separation between the input-neutralization threshold and the DataChannel failover timeout.

In the follow-up, the iPhone 16 established direct `host/host` WebRTC in 653 ms and kept it active throughout. Brave rendered at about 60 FPS. Each row summarizes three 180-probe trials, with the median of each trial's median and P95 RTTs. Probes used the designated route while live Race input stayed on WebRTC. The rates in this table describe probe frequency. Core Motion cadence and motion-to-screen latency were outside this measurement. No echoes arrived out of order.

| iPhone 16 ↔ Brave on Mac | Probe Hz | Received | Median RTT | P95 RTT | Trial medians |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local WebSocket | 60 | 540/540 | 11.1 ms | 105.4 ms | 9.4–13.2 ms |
| Direct WebRTC | 60 | 536/540 | 10.0 ms | 93.4 ms | 9.5–40.9 ms |
| Local WebSocket | 100 | 540/540 | 13.2 ms | 149.3 ms | 9.6–13.5 ms |
| Direct WebRTC | 100 | 523/540 | 13.3 ms | 140.4 ms | 12.5–63.5 ms |

In the earlier local trial, WebRTC's typical RTT was close to WebSocket's at both rates, with more variation across trials and 21 missing probe echoes. The hosted relay took considerably longer in the separate relay-only comparison. A hosted signaling session with a direct local data path is a candidate for a follow-up trial. Physical phone-to-screen latency, Windows interoperability, network congestion, TURN, and background/foreground recovery need separate validation.

### Local sender follow-up

After the buffer-drain change, the browser and native SDK fixture on one Mac again selected `host/host`. All 180 probes returned for both routes at each rate. While the browser probed WebRTC, the P95 gap between accepted steering snapshots was 22.5 ms at the 60 Hz probe setting and 21.7 ms at 100 Hz. These are arrival gaps with synthetic 60 Hz input. After suppressing direct input, the browser accepted 69 WebSocket steering snapshots and received 24 of 24 WebSocket echoes in the follow-up run. Repeat on the iPhone over Wi-Fi to establish the effect of the sender change under real network conditions.

### Steering cadence and sensitivity

The earlier physical iPhone runs showed more RTT variation on WebRTC. A separate local comparison showed P95 input gaps of 91.1 ms on WebRTC and 94.8 ms on WebSocket. Both paths had gaps over 140 ms. These observations leave the underlying cause of the longest physical gaps open. The code review confirmed that overlapping timers, callbacks, and duplicate-sample checks could miss send opportunities. It also found that motion processing used the same queue as UI delivery. The shared cadence replaces the sensor-triggered send, the RTC-specific retry timer, the buffer-drain wake-up, and the separate duplicate-sample send gate. Core Motion callback delivery and metering are off the UI thread, with filtering and transport ownership kept on the main actor at the selected send cadence. The browser curve shapes small turns around center, and the speed term models the car's handling. Both are instantaneous, so the change preserves them along with the existing adaptive sensor filter. [Optimization prompt](webrtc-steering-optimization-prompt.md)

Race controller settings use a unitless sensitivity slider from 10 to 20. The initial value of 15 matches the previous default response. A higher value produces more steering for the same tilt. Use 15 when comparing transport behavior and keep the motion rate, send limit, and dead zone fixed between runs.

To record accepted input arrivals during manual turns without sending benchmark probes, start the dev server with `GYRO_CONTROLLER_TRACE_FILE` set to a local file path. Open `/race?controllerTrace=1` for the direct path. Add `&controllerTransport=websocket` for WebSocket. Each line records the browser run, arrival time on the browser's monotonic clock, transport, sequence, and roll. Change paths in the same browser tab. Recording is opt-in and the trace endpoint listens only on loopback.

The updated native SDK fixture on one Mac received all 180 probe replies per transport at each rate. With 60 Hz synthetic input, the 60 Hz WebRTC probe window had a 19.9 ms P95 steering arrival gap and a 20.5 ms longest gap. Suppressing direct input still restored WebSocket. The browser accepted 84 WebSocket snapshots and got all 24 follow-up replies. The fixture exercises the new send cadence and fallback, and a physical rerun is needed to compare the earlier 140 ms or longer gaps.

### Local Wi-Fi stalls on the Mac

The follow-up iPhone trace showed that both routes delivered consecutive input frames in bursts after pauses. The pauses repeated about every 524 ms. Ordinary pings from the Mac to the local router also spiked, with Race Lab outside the ping path. On this Mac, changing AirDrop receiving from Everyone to No One let the connection settle. The pauses returned when Everyone was restored. Contacts Only also settled and was left selected for local testing. This points to AirDrop discovery on the Mac as the local trigger. Apple Wireless Direct Link shares the Wi-Fi interface and can switch channels for peer discovery. [AWDL channel-hopping research](https://tuprints.ulb.tu-darmstadt.de/server/api/core/bitstreams/ff8e8047-5d3c-4ae2-9f67-1781b467e723/content)

For a local comparison, keep the Mac's AirDrop receiving at Contacts Only during the run and allow the connection to settle after changing the setting. Check gateway pings alongside the Race Lab trace if the pauses return. When ICE selects a direct LAN route, hosted signaling still shares the same local radio conditions as development. The controller sensitivity remains 15 for comparisons.

In two 20-second samples after switching to Contacts Only, WebRTC and WebSocket both had a P95 arrival gap of 18.0 ms. The longest gaps were 29.6 ms and 37.9 ms respectively. The test sampled connected controllers held level. Re-enabling Everyone in the same WebRTC session had brought the P95 and longest gaps back to 89.2 ms and 107.4 ms in a 15-second sample. None of the 100 gateway pings exceeded 20.0 ms with Contacts Only, compared with a maximum of 137.1 ms after re-enabling Everyone.

## Code and verification

- `game/src/network/rtcInput.ts`, `gameConnection.ts`, and `latestInput.ts` own negotiation, connection lifecycle, and shared sequencing and freshness. `controllerBenchmark.ts`, `RacingPage.tsx`, and `game/scripts/relay-rtt.mjs` expose diagnostics and test both relay paths.
- `game/server/relay.ts` and `game/src/protocol/messages.ts` validate and route signaling only between capable peers in the same Race session. `game/server/ice.ts`, `dev.ts`, and `production.ts` supply optional ICE configuration.
- `RTCInput.swift`, `WebSocketService.swift`, and `WireProtocol.swift` reuse the existing native input and switching logic. `MotionService.swift`, `ControllerModel.swift`, and `ConnectionView.swift` expose sampling and send limits independently in Race.
- `ios/project.yml`, the Xcode project, and its SwiftPM lockfile pin the native WebRTC XCFramework to 158.0.0. The browser uses its built-in WebRTC API. [Native WebRTC SDK release](https://github.com/stasel/WebRTC/releases/tag/158.0.0)
- `game/tests/rtc.test.ts` and `game/tests/relay.test.ts` cover signaling validation, session routing, sequence deduplication, stale input, the DataChannel-to-WebSocket transition, and benchmark accounting. Run `npm test` and `npm run build` in `game/`, then run the `GyroController` scheme’s tests in Xcode with the local server running. The root README describes how to pass the relay URL to the iOS integration tests. The signed iPhone build installed and launched.
