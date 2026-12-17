# Race Lab track implementation and Blender plan

## Current Race Lab page

Race Lab at `/race` opens with a flat, shortened Monza GP study. The built-in layout is approximately 1.74 km long and 17 m wide, with 35 control points. Point 1 marks the start and finish. The Circuit panel shows a top-down Canvas map, simulated lap distance, track width, and named corners. In edit mode, you can drag, add, or remove control points, change the width, and rename the circuit. Layouts autosave in the browser and can be imported or exported as JSON. [Race Lab page](../game/src/racing/RacingPage.tsx) · [Circuit map](../game/src/racing/CircuitMap.tsx)

Three.js builds a closed Catmull–Rom spline from the control points. Race Lab samples it to generate asphalt, shoulders, edge lines, curbs, the start grid, and surrounding scenery. The race uses the same samples to place cars, guide rivals, and measure progress through ordered checkpoints. It detects off-track driving by distance from the centerline and reduces traction while letting the driver steer back onto the road. Track elevation and separate surface types are planned. [Track geometry](../game/src/racing/track.ts) · [Race scene and simulation](../game/src/racing/race.ts)

**Export Blender mesh** downloads the full road surface as a Z-up Wavefront OBJ in metres. On the stock layout, **Export opening section** downloads the road from the start line through Roggia, with open ends. The Garage also accepts a local, self-contained GLB for the player car. [Road exporter](../game/src/racing/track.ts) · [Car model importer](../game/src/racing/garage.ts)

## Playable Blender section

The stock race downloads one Blender-authored GLB before the countdown. It covers the first 806 m, from the start/finish line through Rettifilo, Curva Grande, and the Roggia exit. The Curva Grande and Roggia collection extends the first section at centerline sample 208 and reuses its asphalt, curbs, gravel, and braking-board materials. The generated road continues at sample 310. Both chicanes have 150 m, 100 m, and 50 m boards measured from their turn-in on the shortened layout. The driving model applies the existing off-track grip to both paved and gravel run-off. Edited tracks use generated geometry for their full length. [Editable Blender source](../game/assets/monza-opening.blend) · [Runtime GLB](../game/assets/monza-opening.glb)

Race Lab keeps the loaded model for restarts and repeat races on the same page. Production builds include the GLB under a content-hashed URL so browsers can cache it across visits. If loading fails, **Start race** retries and **Start with generated track** lets the race proceed using generated visuals. [Asset loading plan](features-1.md#4-load-deployed-assets-before-the-race)

The braking boards use oversized dark lettering. Race Lab repeats the approaching board number at the top of the chase view and reads its number and position from the same GLB. Keep the `brakingDistanceMeters` custom property on each board and enable **Custom Properties** when exporting so the cue stays aligned with the trackside board.

The chase camera smooths heading changes, looks a little into the upcoming turn while the car follows the road, and gradually widens its view from 65° to 71° at speed. The scene uses fixed warm sunlight, cool sky fill, and subtle distance haze.

To update the model, open the existing Blender source and keep metre scale and the root origin. The planner's OBJ uses `Y = 420 − game Z` for its Z-up export. Move a newly imported reference by −420 m along Blender Y to align it with the source scene. The textures are packed into the Blender file and embedded in the GLB. Export the section as a glTF Binary file with **+Y Up**, then run the alignment test to check both road edges at every sample.

## Next pass

1. Add nearby barriers and pit-side scenery where they help drivers judge braking and turn-in.
2. Test the joins again after changing the visuals. Profile frame timing with keyboard and a paired phone before modeling the next section.

The opening section is ready when a driver can accelerate down the straight, brake into Rettifilo, carry speed through Curva Grande, and brake into Roggia. Check that the visible edges match the off-track boundary, that the joins are seamless, and that the countdown waits for the section on both fresh and cached loads. Verify steering and frame timing with the phone and keyboard before modeling the next section.
