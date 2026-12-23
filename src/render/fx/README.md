# FX layer (`src/render/fx/`)

The particle effects and the hot-dog rain that play over the game: how the layer is built and how to drive it.

| File | What |
|---|---|
| `index.js` | `createFX({ world, onEvent })`: the public API, the particle pool, and every effect |
| `particles.js` | The one `ShaderMaterial` (`fx_particles`) and its two meshes (`fx_solid`, `fx_soft`) |
| `atlas.js` | A canvas texture atlas (8×8 cells of 128 px). R is the tint mask, G the white highlight, B the dark tone. Text is drawn in Luckiest Guy. |
| `raindogs.js` | Hot-dog rain: two `InstancedMesh`es, one per team, with cheap fall/bounce/squash physics |
| `lab.js` | The `?fxlab` panel. It also exposes `window.fxLab` for scripts. |
| `tools/e2e/fx.mjs` | Budget and robustness E2E |

## Budget (measured on the M3 Max in headless Chrome, `tools/e2e/fx.mjs`)
- **Programs: +2** (A/B test against `?nofx`):
  - `fx_particles`: both particle meshes share it. They are both `transparent`, because three keys programs on "opaque".
  - The instanced variant of `pieces_std` for the raindogs. Their coat primitive is merged into the std material.
  - Raindog shadows add no program. The dogs carry white `instanceColor` just like the board blocks, so they reuse the same depth program.
  - Firing any effect compiles nothing. The meshes are in the scene from `createFX()`, and they stay visible but empty for about 12 frames after load, so they compile during loading.
- **Draws:** 4 at peak (solid, soft, mustard dogs, ketchup dogs). 0 when idle: empty meshes are `visible=false`, and the particle meshes cull against a per-frame bounding sphere, so off-screen grill smoke costs nothing.
- **CPU:** `update()` takes about 0.05 ms with 665 particles and 60 raindogs. Pools are fixed and use typed arrays, with no allocations per frame. When full, the particle ring (1024) and the raindog pool (128) recycle the oldest entry.

## Integration
```js
const fx = createFX({ world, onEvent: (name, info) => controller.onFx?.(name, info) }); // done
world.fx = fx;                                                                         // done (World.frame calls fx.update)
// boot(), right after `await world.load(...)` (and before any renderer.compile):
fx.init();            // builds the raindog meshes + finds the grill. Optional: update() lazily inits too.
fx.setQuality(tier);  // 'lite' | 'regular' | 'footlong' (0.5 / 1 / 1.25 particle counts), on the graphics setting
fx.setReduced(on);    // done in applySettings()
```

| Moment | Call |
|---|---|
| The bite (attacker lands on victim) | `fx.capture({ at: world.squarePos(to), attackerColor, victimType, victimColor })` |
| King enters check / check resolved | `fx.checkStart(kingActor)` / `fx.checkStop()`. Calling it again with the same king does nothing. |
| A pawn graduates | `fx.promote(actor)` |
| Checkmate / draw | `fx.win(winnerColor)` (about 3.5 s; it squirts both bottles itself) / `fx.draw()` |
| A piece idle for 60 s | `const h = fx.doze(actor)`, then later `h.stop()` |
| Any input | `fx.wakeAll()` |
| Bottle prop click | `fx.squirt('mustard' \| 'ketchup', toVec3?)`. Returns a Promise that resolves when the stream has landed. |
| Easter egg (BECKY, neon ×3) | `fx.rain({ count: 48, duration: 6 })`. Returns a Promise that resolves when the last dog is gone. |
| Roller-grill click | `fx.smoke(2)` (a burst; the ambient level stays as it was) |
| Idle gesture (`actor.onIdleFx(name, socket)`, already forwarded in `world.js`) | `fx.gesture(name, actor, socket)`. See the next table. |
| Title / game ambient | `fx.smoke(1)` is the default. `fx.smoke(0)` turns it off. |
| New game, title, undo | `fx.clear()` (everything goes instantly except the ambient smoke) |

Every method is a safe no-op before `world.load()` and with `?nokitchen`. Without a kitchen, squirts start 6 above the board edge on the team's side and smoke is off.

### Idle gestures: `fx.gesture(name, actor, socket)`
Each gesture is small and cheap: ≤ 9 particles at `footlong` and no new programs. It is placed at `actor.socketWorld(socket)`, and the socket defaults are shown below.

| `name` | Socket | Look |
|---|---|---|
| `'squirt'` | `top` | The rook's squeeze: a few tiny team-colour droplets spurt up and out of the nozzle |
| `'sizzle'` | `hand_R` | The bishop's spatula chop: a few sparks plus a wisp of steam |
| `'kiss'` | `mouth` | The queen's capture: one small lipstick-red heart (atlas `CELL.HEART`) floats up in front of the face and fades, with a couple of sparkles |
| `'bonk'` | `hand_R` | The king's scepter: a gold ring plus 3 tiny stars |
| anything else | | No-op (also a no-op without an actor) |

### Events to sound cues
| `onEvent` | Info | Cue |
|---|---|---|
| `'rain:bounce'` | `{ speed }` (0–9.5), throttled to 12/s. The info object is reused, so copy it if you keep it. | `land`, intensity `min(1, speed / 9.5)` |
| `'squirt:start'` | `{ team }`, when any stream starts, including the 3 that `win()` fires | `squirt` |
| `'squirt:splat'` | `{ team }`, when a stream first hits the board | `land` (soft) |
| `'confetti:pop'` | `{ kind: 'cannon' \| 'firework' }`, about 5 per `win()` | `confetti` |

Cues the integrator plays when it makes the call: `capture` with `fx.capture`, `rain` with `fx.rain`, and `snore` with `fx.doze` (repeat every ~2.4 s while dozing if you like). Play `squirt` from `'squirt:start'`, not at the call sites. The info objects for `squirt:start` and `rain:bounce` are reused.

### Debug
- `fx.stats()` returns `{ particles, smoke, raindogs, draws, solid, soft, ms, peakMs }`. `particles` excludes the ambient grill smoke, which is reported in `smoke`.
- `fx.timeScale` sets slow motion; the lab's slow-mo button uses 0.25.
- `fx.resetPeak()` resets `peakMs`.
- `?nofx` swaps in an inert FX with the same API (for A/B budget checks).
- `?fxlab` shows the panel. It has buttons for every effect, the four gestures, stress, reduced, quality and slow-mo, plus `window.fxLab.freeze()` and `fxLab.gesture(name, pieceType, socket)` for scripts.
- `tools/e2e/fx.mjs` mutes the live idle hook (`fx.gesture`) while it runs, so its particle counts are deterministic.

## Notes for the pipeline
- The shaders end with `tonemapping_fragment` + `colorspace_fragment` and output linear colour.
- Only sparkles, promote/firework glows and the gold ring go above 1.0 (tints of 1.9–2.2), so those bloom. Everything else stays at or below 1.0.
- Soft particles (text pops, puffs, sparkles, Zs, hearts, splats) don't write depth, so depth of field blurs them by whatever lies behind them. Over the board, from the game camera, that's fine. But anything seen against the far kitchen (fireworks high up, or gesture puffs in a close-up) gets the far-background blur and mostly vanishes. A fix belongs in the pipeline: composite the soft-FX layer after DOF, or let FX write their own depth into the CoC.
- While dogs are falling, FX sets `renderer.shadowMap.needsUpdate = true` every frame, because the shadow map's `autoUpdate` is off.
