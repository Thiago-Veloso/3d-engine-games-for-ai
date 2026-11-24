// Console capture for browsers without a log API over automation (Safari WebDriver): with ?capture=1, console errors,
// warnings and logs and uncaught errors are also kept in window.__motorLogs (last 300) for the CLI to read.
if (new URLSearchParams(location.search).get('capture') === '1') {
  const logs = (window.__motorLogs = []);
  const push = (line) => { logs.push(line); if (logs.length > 300) logs.shift(); };
  const fmt = (a) => { try { return typeof a === 'string' ? a : a instanceof Error ? a.stack || a.message : JSON.stringify(a); } catch { return String(a); } };
  for (const type of ['error', 'warn', 'log', 'info']) {
    const orig = console[type].bind(console);
    console[type] = (...a) => { push(`[${type}] ` + a.map(fmt).join(' ')); orig(...a); };
  }
  addEventListener('error', (e) => push('[exception] ' + (e.error?.stack || e.message)));
  addEventListener('unhandledrejection', (e) => push('[exception] ' + (e.reason?.stack || e.reason)));
}
