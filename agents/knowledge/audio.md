# Audio craft

How to make sounds that pass for real ones with the engine's DSP (`docs/scene.md`, Sound) and how to judge them without ears (`docs/tools.md`, Judging sound). The engine ships no sounds; this page is knowledge, not presets.

## Why procedural sound sounds fake, and the cure

- **Too few, too perfect components.** Four sine modes at clean ratios is a synthesizer, not a chair. Real objects have dozens to hundreds of modes, irregular in frequency, each with its own decay. Build bodies from a few strong structural modes (`modes.bar` for rails and planks, `modes.plate` for panels and tabletops, `modes.membrane` for drum skins and taut fabric) plus a dense `modes.cloud` for the joints and the rest of the assembly.
- **Every frequency decays alike.** In real materials high modes die much faster than low ones. Use a damping law: `lossFactor(eta)` with the material's loss factor. Orders of magnitude: steel and bells 0.0001 to 0.001 (rings for seconds), glass and ceramic about 0.001 to 0.005, stone and concrete 0.005 to 0.02, solid wood 0.01 to 0.03, assembled furniture with joints 0.04 to 0.08, plastics 0.02 to 0.1, rubber and flesh over 0.1.
- **Clicks instead of contacts.** A contact lasts: steel on stone 0.05 to 0.2 ms, hard wood on wood 0.3 to 1 ms, a shoe heel on wood 1 to 3 ms, a body or a soft bag 3 to 10 ms. `contact(seconds)` sets it; the longer it is, the duller the hit, as in reality.
- **Every take identical.** Vary per take what varies in reality: contact speed and duration, strike position (`modes.strike`), small mode shifts (`modes.vary`), bounce restitution, the number and timing of secondary hits. Check with `motor audio --variants 4` that the takes' numbers differ.
- **Small objects with big bass.** A chair, a cup, a key radiate low frequencies poorly; the floor and the room carry the body of the sound. `modes.radiate(list, corner)` with the corner near where the object's size stops being small for the wavelength (a chair about 500 to 800 Hz, a cup 2 to 3 kHz).
- **One event where reality has several.** Things land in parts: a falling chair hits with the top of the back, then the seat edge 10 to 30 ms later, then bounces (`bounces` gives physical timing), and loose joints rattle. A footstep is heel then toe 60 to 120 ms apart, plus the scuff.
- **Sterile silence around it.** A dry sound with nothing after it is a sound in an anechoic chamber; a room (reverb, early reflections) is half of what makes it believable.
- **Dull noise.** Real textures reach 10 to 16 kHz; noise filtered to stop at 4 kHz sounds like a muffled synthesizer. Look at the `air` and `high` energy and the top of the spectrogram.
- **Loops that repeat.** Make textures from events and slowly varying parameters, long enough (10 to 30 s), and with `shapedNoise` (periodic by construction) or `loopify`. A loop rendered twice (`--repeat 2`) must not show the same pattern twice in the sheet at a glance.

## References (what real recordings look like)

- **Knock on a wooden door or chair:** strong low modes 100 to 400 Hz decaying in 0.1 to 0.3 s, a dense cluster 400 to 2000 Hz gone in 20 to 60 ms, a short broadband crack at the contact. Centroid about 500 to 1500 Hz.
- **Wooden chair falling on a wooden floor:** a faint creak as it tips, then the main impact (crest 20 to 25 dB measured over the active part), a second part landing 10 to 30 ms later, one or two bounces 100 to 250 ms apart and 10 to 20 dB quieter, small rattles, a floor thud 50 to 120 Hz. Whole event under a second; in a room the tail lasts the room's reverb time.
- **Footsteps:** on wood, heel and toe thuds 80 to 300 Hz with plank creak; on gravel, a burst of hundreds of small stone collisions over 100 to 200 ms, broadband 1 to 10 kHz, no tonal modes; on stone, short and bright with little body.
- **Wind in trees:** broadband rustle (leaves: many tiny grains, 1 to 8 kHz) whose loudness and brightness follow gusts over seconds, a low rumble under 200 Hz, and, around thin branches, faint whistles (aeolian tones at about 0.2 x wind speed / branch diameter).
- **Rain on a roof:** thousands of drops per second, each a short click with the roof's modes (metal rings, tiles are hard and short, wood is dull), on a bed of fine broadband noise; denser drops and gutter drips in clusters.

## Spaces and the mix

- **Every place has its air.** Reverb times (RT60, mid frequencies): a furnished bedroom or study 0.3 to 0.5 s, a bare tiled bathroom 1 to 1.5 s, a wooden cabin 0.4 to 0.7 s, a stone church 2 to 5 s, a cave 1.5 to 4 s, a forest no tail but scattered reflections, an open field almost nothing but the ground. Lows ring longer than highs in most rooms (soft furnishings, air). Make the room with dsp.ir.room from its real size and surfaces (absorption: concrete and tile 0.01 to 0.03, wood panels 0.1 to 0.3 at low frequency, carpet 0.1 low to 0.6 high, curtains 0.1 low to 0.5 high, people and sofas high).
- **Reverb on a return bus,** fed by sends, so one convolution serves every sound in the room; the dry level and the send set distance (closer: more dry; farther: more room).
- **Buses by role** (sfx, footsteps, ambience, music, voice, ui), each with its loudness; ducking for what must be heard (voice over music, a gunshot over ambience); snapshots for states (indoors, underwater, pause menu, deafness), faded, never cut.
- **Loudness targets** for a game mix: the whole at about -16 to -18 LUFS integrated with peaks under -1 dBTP; ambience beds 10 to 20 dB under the important events; one-shots of one family within 2 dB of each other in transient LUFS. The master's compressor gathers, it should rarely reduce more than 3 to 4 dB; heavy limiting sounds flat.
- **Outdoors through a wall** is quieter and dark: a lowpass around 1.5 to 3 kHz on the outside ambience bus.

## Judging

Read the numbers and the sheet of every sound against a reference like those above, and name what is wrong: too few modes (sparse horizontal lines), wrong decay (all lines the same length), a spike that dominates (crest far above the reference), no air, takes that look the same, a loop seam. Levels between sounds compare in LUFS: one-shots by `transientMax`, loops and scenes by `integrated`. Between events a sound must be silent (`floorDb` near -120) unless the recipe means a bed.
