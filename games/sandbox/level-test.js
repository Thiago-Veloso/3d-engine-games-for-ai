export async function addLevelTest(scene) {
  const q = new URLSearchParams(location.search);
  if (q.get('levels') !== '1') return null;
  const names = ['levels/pillars', 'levels/garden'];
  let k = 0, current = await scene.load(names[0]), busy = false;
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:50%;bottom:24px;width:240px;margin-left:-120px;height:6px;background:#0006;border-radius:3px;display:none';
  const fill = document.createElement('div');
  fill.style.cssText = 'height:100%;width:0;background:#e8e0d0;border-radius:3px';
  bar.append(fill); document.body.append(bar);
  const next = async () => {
    if (busy) return; busy = true; k = (k + 1) % names.length;
    bar.style.display = 'block';
    const lv = scene.level(names[k], { activate: false, params: { seed: 1 + k * 5 }, onProgress: (p) => { fill.style.width = Math.round(p * 100) + '%'; } });
    current = await scene.switchLevel(current, lv);
    bar.style.display = 'none'; busy = false;
  };
  addEventListener('keydown', (e) => { if (e.code === 'KeyL') next(); });
  scene.engine.levelTest = { next, get current() { return current; } };
  return { next };
}
