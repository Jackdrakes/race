# Race Lab feature plan

Measure the controls, build one polished track section and one finished car, then expand to the full circuit. The first section should be playable so we can find performance problems before modeling the entire track.

## 1. Prototype 120 Hz on the iPhone 16

Race Lab already runs physics at 120 steps per second. The controller defaults to 60 Hz, with an experimental 120 Hz setting in the Race tab. The number is a request to Core Motion and a cap for Race input sends. Request 120 Hz from Core Motion and use the delivered timestamps to measure how many fresh samples the iPhone actually provides. Apple caps the rate to what the hardware supports. [Apple Core Motion documentation](https://developer.apple.com/documentation/coremotion/cmmotionmanager/devicemotionupdateinterval)

- Add **60 Hz** and **120 Hz** Race settings and compare them on the same Mac and Wi-Fi. Show the measured rate in a diagnostics view.
- Send fresh motion samples as they arrive, keep only the latest steering input, and preserve immediate pedal presses and releases. If 120 Hz introduces jitter, heat, or dropped updates, use the fastest stable rate.
- Measure the time from a quick left-to-right tilt to visible steering, including the slowest 5% of turns. Track the controller sample rate, physics step rate, and browser frame rate separately. Browser frames generally follow the display refresh rate. [MDN on browser frame timing](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)

**Prototype status.** The Race tab now shows measured sensor Hz and the 95th percentile gap between samples under **Settings**. During a race, the desktop **Controller** panel shows browser frame rate and measured physics steps per second. For the hardware comparison, keep the phone grip, desktop display settings, and Wi-Fi unchanged. Compare steady laps at both settings and use a high-frame-rate recording to check tilt-to-screen response. The physical A/B run and end-to-end latency figures are pending.

## 2. Build the track, starting with one section

Use the start/finish straight through the Rettifilo chicane as the first test section. It combines acceleration, heavy braking, rapid steering changes, curbs, and run-off. Keep the current shortened Monza layout available while building toward the full circuit. [Monza circuit reference](https://www.formula1.com/en/information/italy-autodromo-nazionale-monza.FiJN1jnQlRLeHqOxIt13m)

- Keep the editable centerline as the source for road width, elevation, grid positions, checkpoints, and the AI racing line. Use reference geometry with clear reuse rights for the full layout.
- Use Three.js for the editable road preview and Blender for asphalt, curbs, barriers, pit buildings, and grandstands. Export visuals as GLB and use simpler geometry for collision. [Blender glTF export guide](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html)
- Give asphalt, curbs, grass, and gravel distinct grip, sound, and haptic responses. Test that a driver can leave the road and drive back under their own power.

## 3. Make cars independently swappable

Build one finished Formula car, then add a GT car once the import workflow works.

- Give each car a body, four separate wheels, front-wheel steering, brake lights where appropriate, and a consistent scale and origin.
- Keep acceleration, braking, grip, steering, and engine sound in a separate car profile. The Garage should let the player swap a visual model without rebuilding the circuit or changing the handling profile.

## 4. Load deployed assets before the race

The deployed web server will host the exported Blender models, textures, and any audio or collision files used by the race. The browser will fetch those assets automatically over HTTP.

1. When the player selects a track and car, load the assets for that race, including the opponent cars and track scenery. Show **Loading race** with progress while the browser downloads and prepares the files.
2. Start the countdown once the required models and textures are ready to render and the collision data is ready for physics. If a required asset fails to load, keep the race on the loading screen and offer a retry.
3. Use versioned asset URLs and HTTP caching so repeat races can reuse downloaded files. A new asset version gets a new URL. Other tracks and cars load when the player selects them.
4. Run the race in real time using the loaded assets. The browser renders the models locally, and the controller sends steering and pedal inputs live through the relay.

Verify the flow on a first visit, a repeat visit with cached files, and a failed download followed by a retry. Confirm the countdown starts only after the selected race is ready.

## 5. Expand after the test section drives well

Finish the full Monza layout, add the remaining scenery, and tune the AI through every sector. Before calling it ready, complete a full race using the iPhone 16 and Mac, check that the heavier assets keep frame times stable, and compare steering at 60 Hz against the fastest stable measured rate.

## First milestone

Drive one finished Formula car through the Rettifilo chicane and compare steering responsiveness side by side on the physical iPhone 16. Use that result to choose the controller rate before expanding the circuit.
