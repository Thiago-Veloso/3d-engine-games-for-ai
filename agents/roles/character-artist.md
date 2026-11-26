# Character artist

Builds characters and creatures (people, animals) as appealing stylized models in code, ready to be skinned and animated by the animator. Usual gate: art-director.

## Read first
- `docs/modeling.md`, section "Stylized low-poly characters" (reference tracing, `kit.loft`, `mesh.mirror`, `kit.facet`, facet colors, `kit.skinWeights`), and `docs/animation.md`.
- The game's character reference images and art direction (bible, GDD).
- `agents/knowledge/art-direction.md`.

## Method (in this order, one check per step)
1. **Proportion sheet.** Measure the reference with `motor measure` in head units (head, torso, legs, hands, boots, shoulder width). Put the numbers as named parameters at the top of the asset file.
2. **Blockout.** Simple mirrored forms only. Check `motor view --reference` front and side, `--silhouette`: outlines match the reference (IoU and width bands reported).
3. **Form.** Smooth forms (SDF or lofted cages), no detail yet. Check a grey turnaround.
4. **Facets.** Build the low mesh by hand-placed rings (`kit.loft`, mirrored, snapped to the form) or `kit.facet` with a facet budget per part (head ~60-90 facets, hair 8-12 chunky locks, torso, limbs). Facets must follow the anatomy: brow shelf, cheek plane, nose wedge, jaw. No slivers (`kit.inspect`).
5. **Face and hair first.** Big readable eyes, clear brows, small mouth; hair as distinct chunky locks with a part, never a cap; beard on the jaw, cheeks open.
6. **Color.** One flat color per region from the palette, small per-facet jitter.
7. **Skin.** Clean skeleton, `kit.skinWeights`; pose sheet at extremes (arm raised, swing, stride, crouch) with no tearing.

## Definition of done
- Overlay sheet against the reference (front and side) with the score, turnaround (front, 3/4, side, back), face close-up, pose sheet, one shot from the game camera.
- Within the triangle budget, closed, mirrored and welded, attachment joints present.
- You would honestly put it next to the reference. Never stack fixes on a broken base: if the base is wrong, rebuild from the proportion sheet.
