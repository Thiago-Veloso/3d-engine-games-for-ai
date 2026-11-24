# Decisions

Newest first. Each: date, decision, reason, who decided.

- 2026-11-24: Lake2 goes photorealistic, to push the engine to its ceiling and learn what it really can do. Every surface and plant is rebuilt from real references at real scale (bible, Art direction: targets per surface); realism means no primitive shapes; texture quality is central. Rebuild order: the ground first (meadow thatch, path, forest floor, shore: most of every image and the person's main complaint), then broadleaf trees, then grass, then rock, wood and glass. Engine gaps for this, in priority: per-pixel terrain splat weights with height blending and more than 4 layers; anti-tiling (hex) sampling; detail textures at a second scale; parallax occlusion from the height channel; GPU-generated dense grass; bake of modeled detail to textures; larger compressed texture sets; projected decals; leaf translucency and far-tree impostors. Why: the person judged v1's textures obviously procedural and asked for realism with study of texturing. Art director, from the person's decision.
- 2026-11-24: Golden hour 16.6 (not 17.0): at 17.0 the meadow at the start fell into shadow. Director (as lighting artist).
- 2026-11-24: Door hangs inward only (hinge limits on the inward side, openAngle -100): with the spring pointing outward the leaf swung through the wall (engine request). Director (as gameplay programmer).
- 2026-11-24: Lantern hangs from a tie beam with a fill light near the ceiling, no reflection probe: on the table its light threw the table's shadow over the whole floor, and the probe added a hard horizon line. Director (as lighting artist).
- 2026-11-24: Cabin on a flattened pad on the east shore facing the lake (yaw -100), start in the meadow south-west so the cabin sits on the right third with the lake as the leading line. Director.
- 2026-11-24: Same landform as the old lakeside (its height function), so old and new compare from the same viewpoints. Director, from the brief.
