// The evening's goal, which gives a session its shape: take the rod, catch three fish, catch an Arctic char (only in the
// deep water), then lay the catch out on the cabin table, where the fish stay. Shown in the HUD's corner; a soft plucked
// note marks each step. addGoal(scene, { hud, prompt, table: { center, top, yaw } }) -> { onCatch(fish, caught), state }.
export const GOAL = { count: 3, title: 'An evening on the lake', reach: 1.7 };

export function addGoal(scene, { hud, prompt, table }) {
  const A = scene.audio, st = { hasRod: false, caught: [], char: false, delivered: false, done: false, shownOnTable: [] };
  let notes = [];                                                   // [time, note] plucks still to play
  let t = 0;
  const pluck = (note, delay = 0) => notes.push([t + delay, note]);
  const lines = () => {
    const n = Math.min(GOAL.count, st.caught.length), ready = n >= GOAL.count && st.char;
    return [
      { text: 'Take the rod by the cabin door', done: st.hasRod },
      { text: `Catch three fish (${n}/${GOAL.count})`, done: n >= GOAL.count },
      { text: 'Catch an Arctic char in the deep water', done: st.char },
      { text: st.delivered ? 'The catch is on the table' : ready ? 'Lay the catch on the cabin table' : 'Bring the catch home to the cabin', done: st.delivered },
    ];
  };
  const refresh = () => hud.goal(GOAL.title, lines());
  refresh();
  const ready = () => st.caught.length >= GOAL.count && st.char && !st.delivered;
  const atTable = () => { const c = scene.engine.camera.position; return Math.hypot(c[0] - table.center[0], c[2] - table.center[2]) < GOAL.reach; };
  scene.input.onAction('interact', async () => {
    if (!ready() || !atTable()) return;
    st.delivered = true; st.done = true;
    A.play('landed', { position: table.center, volume: 0.5 });
    pluck(0, 0.2); pluck(1, 0.55); pluck(2, 0.9); pluck(3, 1.5);
    hud.note('A good evening’s catch');
    refresh();
    // the fish laid side by side along the table, biggest first
    const list = st.caught.slice().sort((a, b) => b.length - a.length).slice(0, 6), a = (table.yaw * Math.PI) / 180;
    const along = [Math.sin(a), Math.cos(a)], across = [Math.cos(a), -Math.sin(a)];   // the table's short side (local Z), its long side (local X)
    for (let i = 0; i < list.length; i++) {
      const f = list[i], asset = await scene.asset('fish', { species: f.species, length: f.length, seed: 3 });
      const u = (i - (list.length - 1) / 2) * 0.17, v = (i % 2 ? 0.12 : -0.12);
      const p = [table.center[0] + across[0] * u + along[0] * v, table.top + 0.025, table.center[2] + across[1] * u + along[1] * v];
      st.shownOnTable.push(scene.add(asset, { position: p, rotation: [0, table.yaw + (i % 2 ? 4 : -6), 90], collider: false, name: 'fish on the table' }));
    }
  });
  scene.system((w, dt) => {
    t += dt;
    while (notes.length && notes[0][0] <= t) { const [, n] = notes.shift(); A.play('pluck', { volume: 0.35, params: { note: n } }); }
    if (ready() && atTable() && scene.engine.controller == null) prompt.want('lay out the catch', 'interact', 1);
  });
  return {
    state: st,
    onCatch(fish, caught) {
      if (!fish) { st.hasRod = true; pluck(0, 0.3); refresh(); return; }
      st.caught = caught.slice();
      const before = st.char;
      if (fish.rare) st.char = true;
      if (st.char && !before) pluck(2, 0.6);
      else if (st.caught.length === GOAL.count) pluck(1, 0.6);
      refresh();
    },
  };
}
