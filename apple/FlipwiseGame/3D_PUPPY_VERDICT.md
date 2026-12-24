# 3D puppy verdict

**Verdict:** Not now, and not procedurally. Scripted 3D would look like programmer art next to the 22 hand-finished clay renders, with their fur grooves, cheek blush and painted catchlights. The native app keeps the layered 2.5D clay and adds real depth: gyroscope and pointer parallax, layered shadows, squash-and-stretch petting and Liquid Glass controls.
**For Joseph:** A puppy you sculpt yourself would be a smart native upgrade. RealityKit runs a rigged `.usdz` well on every target, and the stage is built so a 3D layer can replace the 2.5D figure without changing the API.

## Why not build it here

- **Tooling.** This machine has no Blender, `bpy`, GPU or 3D Python stack, and no way to render a frame and judge it. Shipping a mesh I have never seen render is not high craft.
- **The bar is the art itself.** The renders in `src/game/art/clay/` have baked soft lighting, sculpted fur clumps, subsurface warmth and consistent eye catchlights across 3 coats × 3 expressions. Getting that look from code (metaballs or subdivided primitives with a matte PBR material) gives smooth, toy-like blobs. Without an artist's sculpt and texture pass it would be a visible downgrade.
- **Cohesion.** The room, accessories and puppies come from one clay art pass. A 3D puppy alone would clash with the painted rooms unless the room were rebuilt in 3D too.
- **Cost.** The 22 WebP files total about 400 KB. A rigged, textured puppy with three coats, expression blend shapes and six accessories is roughly 5–15 MB, and it adds RealityKit startup time to Today.

## What the native 2.5D stage does instead

- **Parallax.** CoreMotion tilts the puppy on iPhone and iPad (`rotation3DEffect`, at most ±7° yaw and ±4° pitch, pivoting at the paws). Pointer hover does the same on iPad and Mac. The room drifts the opposite way and accessories shift slightly against the body for depth.
- **Petting.** Pressing squashes the puppy, releasing springs it into a happy stretch, and stroking switches to the cozy pose with a soft haptic. A free biscuit arcs in on a keyframed path.
- **Breathing.** A slow breathing cycle pauses offscreen, in the background and with Reduce Motion.
- **Controls.** Liquid Glass (`glassEffect(.regular.interactive())`, `GlassEffectContainer`, `.glassProminent`) on iOS 26 and macOS 26, with `.ultraThinMaterial` on iOS 18 and macOS 15.

## If Joseph sculpts it: drop-in spec

| Item | Target |
| --- | --- |
| Format | One `Puppy.usdz` with a shared mesh and three coat material variants (`honey`, `mocha`, `pepper`) through USD variant sets |
| Budget | ≤ 25k triangles, 2K textures (base colour, roughness ≈ 0.75–0.85, normal map with fingerprint and tool marks), ≤ 8 MB |
| Rig | Root, spine ×2, head, jaw, ear L/R, tail ×3, front legs |
| Expressions | Blend shapes `happy` (eyes closed, tongue) and `cozy` (eyes softly closed), matching the 2.5D poses |
| Animations | `idle_breathe` (4 s loop), `wag` (0.6 s loop), `pet_squash`, `treat_catch` |
| Accessory sockets | Empty transforms named `socket_head`, `socket_neck` and `socket_face`. Accessories are separate `.usdz` files modelled at the socket origin. |
| Look | Matte clay with no specular hotspots. Soft area light from the window side, plus a baked contact shadow on the rug. |

Wiring it in means a `RealityView` layer in `PuppyHomeStageView` that replaces `ClayPuppyFigure` when `Puppy.usdz` is in the bundle. The current tilt, gesture and Reduce Motion state would drive the entity instead of the 2D transforms, and the 2.5D renders stay as the fallback.
