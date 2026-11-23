// Task folders: games/<game>/tasks/<NNN-slug>/ created from agents/templates/task.
import fs from 'node:fs';
import path from 'node:path';

export function newTask(root, game, title) {
  const base = path.join(root, 'games', game, 'tasks');
  if (!fs.existsSync(path.join(root, 'games', game))) throw new Error(`game "${game}" does not exist`);
  fs.mkdirSync(base, { recursive: true });
  const n = fs.readdirSync(base).filter((d) => /^\d{3}-/.test(d)).length + 1;
  const slug = title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task';
  const dir = path.join(base, `${String(n).padStart(3, '0')}-${slug}`);
  const tpl = path.join(root, 'agents', 'templates', 'task');
  fs.mkdirSync(path.join(dir, 'deliverables'), { recursive: true });
  for (const f of fs.readdirSync(tpl)) {
    const text = fs.readFileSync(path.join(tpl, f), 'utf8').replaceAll('{{title}}', title).replaceAll('{{game}}', game).replaceAll('{{date}}', new Date().toISOString().slice(0, 10));
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}
