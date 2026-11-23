// Claude Code hook (UserPromptSubmit / PostToolUse): measures the real context usage of the session from its transcript
// and tells the Director when it is time to save memory and hand off. Silent below the first threshold.
import fs from 'node:fs';

const WARN = Number(process.env.MOTOR_CONTEXT_WARN || 50);
const SAVE = Number(process.env.MOTOR_CONTEXT_SAVE || 60);
const STOP = Number(process.env.MOTOR_CONTEXT_STOP || 70);

export async function contextHook() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  let hook;
  try { hook = JSON.parse(input); } catch { return; }
  const usage = measure(hook.transcript_path);
  if (!usage) return;
  const pct = Math.round((usage.tokens / usage.window) * 100);
  let msg = null;
  if (pct >= STOP) msg = `CONTEXT ${pct}% (${usage.tokens} of ${usage.window} tokens). STOP delegating. Follow the hand-off protocol in AGENTS.md now: update the game memory (state.md, decisions.md), then ask the user to start a new session or compact.`;
  else if (pct >= SAVE) msg = `CONTEXT ${pct}% (${usage.tokens} of ${usage.window} tokens). Finish the delegation in progress, do not start new ones, save memory (state.md, decisions.md) and tell the user it is time for a new session.`;
  else if (pct >= WARN) msg = `Context ${pct}% used. Plan to reach a checkpoint soon; keep agent reports short.`;
  if (!msg) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: hook.hook_event_name || 'UserPromptSubmit', additionalContext: msg } }));
}

/** Reads the last assistant message usage from a Claude Code transcript (JSONL). */
export function measure(file) {
  if (!file || !fs.existsSync(file)) return null;
  const size = fs.statSync(file).size, fd = fs.openSync(file, 'r');
  const len = Math.min(size, 2_000_000), buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
  const lines = buf.toString('utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes('"usage"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.isSidechain) continue;
    const u = e.message?.usage;
    if (!u) continue;
    const tokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
    const model = String(e.message?.model || '');
    const window = Number(process.env.MOTOR_CONTEXT_WINDOW) || (model.includes('[1m]') || tokens > 200_000 ? 1_000_000 : 200_000);
    return { tokens, window, model };
  }
  return null;
}
