# `M1-3 (3D glass & camera-flip prototype)` Spike

Interactive validation prototype for **Dao of Go** testing:
- Glossy smoked glass board slab (`transmission` on high tier, specular clearcoat on mobile tier) + luminous grid & `hoshi` star points across `9×9`, `13×13`, and `19×19`.
- `InstancedMesh` biconvex `LatheGeometry` black & white clearcoat stones + baked procedural `<Environment>` studio reflections (zero per-stone `transmission`).
- Analytic board-plane raycasting, 4 camera presets (`Duel`, `Tactical`, `Topdown`, `Orbit`), **1-tap Top-Down Surface flip + Auto-Flip-Back**, portrait zoom (`1×` / `1.8×` / `2.6×`), directional nudge arrows (`← ↑ ↓ →`), and optional **2D Clarity** SVG fallback.

## Run Locally

```bash
cd spikes/m1-3-3d-glass
npm install
npm run dev
```
