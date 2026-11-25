import fs from 'node:fs';
import path from 'node:path';
import { tokenize, joinTokens } from './js.mjs';

const DECL = new Set(['function', 'class', 'const', 'let', 'var']);
const ENDISH = (t) => t.t === 'id' || t.t === 'num' || t.t === 'str' || t.t === 're' || (t.t === 'tpl' && t.close) || (t.t === 'p' && (t.v === ')' || t.v === ']' || t.v === '}'));
const STARTISH = (t) => (t.t === 'id' && !['else', 'catch', 'finally', 'while', 'in', 'of', 'instanceof'].includes(t.v)) || t.t === 'num' || t.t === 'str' || (t.t === 'tpl' && t.open) || (t.t === 'p' && (t.v === '++' || t.v === '--' || t.v === '!' || t.v === '~'));
const OPEN = new Set(['(', '[', '{']), CLOSE = new Set([')', ']', '}']);

function depths(tokens) {
  const d = new Int32Array(tokens.length + 1);
  let k = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t === 'p' && CLOSE.has(t.v)) k--;
    else if (t.t === 'tpl' && !t.open) k--;
    d[i] = k;
    if (t.t === 'p' && OPEN.has(t.v)) k++;
    else if (t.t === 'tpl' && !t.close) k++;
  }
  d[tokens.length] = k;
  return d;
}

function statementEnd(tokens, d, s) {
  const first = tokens[s], v = first.v;
  const fn = v === 'function' || (v === 'async' && tokens[s + 1]?.v === 'function'), cls = v === 'class';
  for (let i = s; i < tokens.length; i++) {
    const t = tokens[i];
    if (i > s && d[i] === 0) {
      if (t.t === 'p' && t.v === ';') return i + 1;
      if (t.nl && ENDISH(tokens[i - 1]) && STARTISH(t) && !(fn || cls)) return i;
    }
    if ((fn || cls) && t.t === 'p' && t.v === '}' && d[i] === 0) {
      let j = i + 1; if (tokens[j]?.t === 'p' && tokens[j].v === ';') j++;
      if (fn || cls) return j;
    }
  }
  return tokens.length;
}

function bindingNames(tokens, a, b) {
  const names = [];
  for (let i = a; i < b; i++) {
    const t = tokens[i];
    if (t.t !== 'id') continue;
    const prev = tokens[i - 1], next = tokens[i + 1];
    if (prev && (prev.v === '=' || prev.v === '.' || prev.v === '?.')) continue;
    if (next && [',', '}', ']', '='].includes(next.v)) names.push(t.v);
  }
  return names;
}

function declaredNames(tokens, d, s, e) {
  const t = tokens[s];
  if (t.v === 'async') return [tokens[s + 2]?.v === '*' ? tokens[s + 3].v : tokens[s + 2].v];
  if (t.v === 'function') return [tokens[s + 1]?.v === '*' ? tokens[s + 2].v : tokens[s + 1].v];
  if (t.v === 'class') return [tokens[s + 1].v];
  const names = [], base = d[s];
  let i = s + 1;
  while (i < e) {
    const start = i;
    if (tokens[i].t === 'p' && (tokens[i].v === '{' || tokens[i].v === '[')) {
      let j = i + 1; while (j < e && d[j] > base) j++;
      names.push(...bindingNames(tokens, i + 1, j));
      i = j + 1;
    } else { names.push(tokens[i].v); i++; }
    while (i < e && !(d[i] === base && tokens[i].t === 'p' && tokens[i].v === ',')) i++;
    i++;
    if (i <= start) break;
  }
  return names;
}

function pureInit(tokens, d, s, e) {
  const base = d[s];
  for (let i = s + 1; i < e; i++) {
    const t = tokens[i];
    if (t.t === 'id' && t.v === 'new') return false;
    if (t.t === 'p' && t.v === '(' ) {
      let j = i + 1; while (j < e && d[j] > d[i]) j++;
      const after = tokens[j + 1];
      if (after?.t === 'p' && after.v === '=>') { if (tokens[j + 2]?.v === '{') { let k = j + 3; while (k < e && d[k] > d[j + 2]) k++; i = k; } continue; }
      return false;
    }
    if (t.t === 'p' && t.v === '{' && tokens[i - 1]?.t === 'p' && tokens[i - 1].v === ')') { let k = i + 1; while (k < e && d[k] > d[i]) k++; i = k; continue; }
    if (t.t === 'id' && t.v === 'function') { let k = i + 1; while (k < e && !(tokens[k].v === '{' && d[k] === d[i])) k++; let m = k + 1; while (m < e && d[m] > d[k]) m++; i = m; continue; }
  }
  return true;
}

function refs(tokens, a, b) {
  const out = new Set();
  for (let i = a; i < b; i++) {
    const t = tokens[i];
    if (t.t !== 'id') continue;
    const p = tokens[i - 1];
    if (p && p.t === 'p' && (p.v === '.' || p.v === '?.')) continue;
    out.add(t.v);
  }
  return out;
}

function strValue(tok) { return JSON.parse(tok.v[0] === "'" ? '"' + tok.v.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"') + '"' : tok.v); }

export function parseModule(file, src) {
  const tokens = tokenize(src, file), d = depths(tokens);
  const m = { file, tokens, d, imports: [], exports: new Map(), stars: [], stmts: [], dyn: [], metaUrls: [] };
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.t === 'id' && t.v === 'import' && tokens[i + 1]?.v !== '(' && tokens[i + 1]?.v !== '.') {
      let j = i + 1;
      const imp = { names: [], ns: null, def: null, spec: null };
      if (tokens[j].t === 'str') { imp.spec = strValue(tokens[j]); j++; }
      else {
        if (tokens[j].t === 'id') { imp.def = tokens[j].v; j++; if (tokens[j].v === ',') j++; }
        if (tokens[j].v === '*') { imp.ns = tokens[j + 2].v; j += 3; }
        else if (tokens[j].v === '{') {
          j++;
          while (tokens[j].v !== '}') {
            const imported = tokens[j].t === 'str' ? strValue(tokens[j]) : tokens[j].v; let local = imported; j++;
            if (tokens[j].v === 'as') { local = tokens[j + 1].v; j += 2; }
            imp.names.push({ imported, local });
            if (tokens[j].v === ',') j++;
          }
          j++;
        }
        if (tokens[j].v !== 'from') throw new Error(`${file}: cannot read import`);
        imp.spec = strValue(tokens[j + 1]); j += 2;
      }
      if (tokens[j]?.v === ';') j++;
      m.imports.push(imp);
      m.stmts.push({ kind: 'import', s: i, e: j, imp });
      i = j; continue;
    }
    if (t.t === 'id' && t.v === 'export') {
      const n1 = tokens[i + 1];
      if (n1.v === 'default') {
        const s = i + 2, isDecl = DECL.has(tokens[s].v) || (tokens[s].v === 'async' && tokens[s + 1].v === 'function');
        if (isDecl && tokens[s].v !== 'const' && tokens[s + (tokens[s].v === 'async' ? 2 : 1)]?.t === 'id' && tokens[s + (tokens[s].v === 'async' ? 2 : 1)].v !== 'extends') {
          const e = statementEnd(tokens, d, s), names = declaredNames(tokens, d, s, e);
          m.exports.set('default', { local: names[0] });
          m.stmts.push({ kind: 'decl', s, e, names, strip: i, pure: true });
          i = e; continue;
        }
        const e = statementEnd(tokens, d, s);
        m.exports.set('default', { local: '$$default' });
        m.stmts.push({ kind: 'default', s, e, names: ['$$default'], strip: i });
        i = e; continue;
      }
      if (n1.v === '{' || n1.v === '*') {
        let j = i + 1;
        const list = [];
        let star = false, starAs = null;
        if (n1.v === '*') { star = true; j++; if (tokens[j].v === 'as') { starAs = tokens[j + 1].t === 'str' ? strValue(tokens[j + 1]) : tokens[j + 1].v; j += 2; } }
        else {
          j++;
          while (tokens[j].v !== '}') {
            const local = tokens[j].v; let name = local; j++;
            if (tokens[j].v === 'as') { name = tokens[j + 1].t === 'str' ? strValue(tokens[j + 1]) : tokens[j + 1].v; j += 2; }
            list.push({ local, name });
            if (tokens[j].v === ',') j++;
          }
          j++;
        }
        let from = null;
        if (tokens[j]?.v === 'from') { from = strValue(tokens[j + 1]); j += 2; }
        if (tokens[j]?.v === ';') j++;
        if (from) {
          const imp = { names: [], ns: null, def: null, spec: from, reexport: true };
          m.imports.push(imp);
          if (star && !starAs) m.stars.push(imp);
          else if (star) m.exports.set(starAs, { from: imp, ns: true });
          else for (const x of list) m.exports.set(x.name, { from: imp, name: x.local });
        } else for (const x of list) m.exports.set(x.name, { local: x.local });
        m.stmts.push({ kind: 'export-list', s: i, e: j });
        i = j; continue;
      }
      const s = i + 1, e = statementEnd(tokens, d, s), names = declaredNames(tokens, d, s, e);
      const mutable = tokens[s].v === 'let' || tokens[s].v === 'var';
      for (const n of names) m.exports.set(n, { local: n, mutable });
      m.stmts.push({ kind: 'decl', s, e, names, strip: i, pure: tokens[s].v === 'function' || tokens[s].v === 'async' || tokens[s].v === 'class' || pureInit(tokens, d, s, e) });
      i = e; continue;
    }
    if (d[i] === 0 && (DECL.has(t.v) || (t.v === 'async' && tokens[i + 1]?.v === 'function')) && t.t === 'id') {
      const e = statementEnd(tokens, d, i), names = declaredNames(tokens, d, i, e);
      m.stmts.push({ kind: 'decl', s: i, e, names, pure: t.v === 'function' || t.v === 'async' || t.v === 'class' || pureInit(tokens, d, i, e) });
      i = e; continue;
    }
    const e = Math.max(i + 1, statementEnd(tokens, d, i));
    m.stmts.push({ kind: 'stmt', s: i, e });
    i = e;
  }
  for (const st of m.stmts) st.refs = st.kind === 'import' || st.kind === 'export-list' ? new Set() : refs(tokens, st.s, st.e);
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t === 'id' && t.v === 'import' && tokens[k + 1]?.v === '(') {
      let j = k + 2; while (j < tokens.length && d[j] > d[k + 1]) j++;
      const lit = j === k + 3 && tokens[k + 2].t === 'str' ? strValue(tokens[k + 2]) : null;
      m.dyn.push({ at: k, close: j, spec: lit });
    }
    if (t.t === 'id' && t.v === 'import' && tokens[k + 1]?.v === '.' && tokens[k + 2]?.v === 'meta') {
      let call = -1;
      for (let j = k - 1; j > k - 24 && j > 1; j--) if (tokens[j].t === 'str' && tokens[j - 1].v === '(' && tokens[j - 2].v === 'URL') { call = j; break; }
      m.metaUrls.push({ at: k, lit: call >= 0 ? call : -1, spec: call >= 0 ? strValue(tokens[call]) : null });
    }
  }
  return m;
}

export function resolveSpec(spec, from) {
  if (spec.startsWith('/')) return path.posix.normalize(spec);
  if (spec.startsWith('./') || spec.startsWith('../')) return path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  throw new Error(`${from}: bare import "${spec}" (the engine has no dependencies)`);
}

export class Bundler {
  constructor(root, { alias = {}, strip = [], virtual = {} } = {}) {
    this.root = root; this.alias = alias; this.strip = new Set(strip); this.virtual = virtual; this.mods = new Map();
  }
  load(id) {
    id = this.alias[id] || id;
    if (this.mods.has(id)) return this.mods.get(id);
    const file = path.join(this.root, id);
    if (this.virtual[id] === undefined && !fs.existsSync(file)) throw new Error(`module ${id} not found`);
    const m = parseModule(id, this.virtual[id] ?? fs.readFileSync(file, 'utf8'));
    m.id = id;
    this.mods.set(id, m);
    for (const mu of m.metaUrls) if (mu.spec) mu.target = resolveSpec(mu.spec, id);
    for (const imp of m.imports) imp.target = this.load(resolveSpec(imp.spec, id)).id;
    for (const imp of m.imports) {
      const t = this.mods.get(imp.target), names = this.exportNames(imp.target);
      for (const x of [...imp.names.map((n) => n.imported), ...(imp.def ? ['default'] : [])]) if (!names.includes(x) && t.stars.length === 0) throw new Error(`${id}: ${imp.target} has no export "${x}"`);
    }
    for (const dy of m.dyn) if (dy.spec) {
      const target = this.alias[resolveSpec(dy.spec, id)] || resolveSpec(dy.spec, id);
      dy.target = this.strip.has(target) ? null : this.load(target).id;
      dy.stripped = this.strip.has(target);
    }
    return m;
  }
  graph(entries) {
    const seen = new Set(), order = [];
    const visit = (id) => {
      id = this.alias[id] || id;
      if (seen.has(id)) return; seen.add(id);
      const m = this.load(id);
      for (const imp of m.imports) visit(imp.target);
      for (const dy of m.dyn) if (dy.target) visit(dy.target);
      order.push(id);
    };
    for (const e of entries) visit(e);
    return order;
  }
  cycles(ids) {
    const idx = new Map(), low = new Map(), stack = [], on = new Set(), sccOf = new Map();
    let n = 0;
    const strong = (v) => {
      idx.set(v, n); low.set(v, n); n++; stack.push(v); on.add(v);
      for (const imp of this.mods.get(v).imports) {
        const w = imp.target;
        if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      }
      if (low.get(v) === idx.get(v)) {
        const comp = []; let w;
        do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
        for (const c of comp) sccOf.set(c, comp.length > 1 ? comp : null);
      }
    };
    for (const v of ids) if (!idx.has(v)) strong(v);
    return sccOf;
  }
  exportNames(id, seen = new Set()) {
    const m = this.mods.get(id);
    if (seen.has(id)) return [];
    seen.add(id);
    const names = new Set(m.exports.keys());
    for (const st of m.stars) for (const n of this.exportNames(st.target, seen)) if (n !== 'default') names.add(n);
    return [...names];
  }
  shake(ids, allUsed) {
    const used = new Map(ids.map((id) => [id, new Set()]));
    const live = new Map(ids.map((id) => [id, new Set()]));
    const all = new Set();
    const useAll = (id) => { if (!all.has(id)) { all.add(id); for (const n of this.exportNames(id)) markExport(id, n); } };
    const markExport = (id, name) => {
      const u = used.get(id); if (!u || u.has(name)) return false;
      u.add(name); changed = true; return true;
    };
    let changed = true;
    for (const id of allUsed) useAll(id);
    while (changed) {
      changed = false;
      for (const id of ids) {
        const m = this.mods.get(id), L = live.get(id), U = used.get(id);
        for (const name of U) {
          const ex = m.exports.get(name);
          if (ex?.local) { if (!L.has(ex.local)) { L.add(ex.local); changed = true; } }
          else if (ex?.from) { if (ex.ns) useAll(ex.from.target); else markExport(ex.from.target, ex.name); }
          else for (const st of m.stars) if (this.exportNames(st.target).includes(name)) markExport(st.target, name);
        }
        for (const st of m.stmts) {
          const keep = st.kind === 'stmt' || st.kind === 'default' && U.has('default') || (st.kind === 'decl' && (!st.pure || st.names.some((x) => L.has(x))));
          if (!keep) continue;
          if (st.kind === 'decl' && !st.pure) for (const x of st.names) if (!L.has(x)) { L.add(x); changed = true; }
          for (const r of st.refs) if (!L.has(r)) { L.add(r); changed = true; }
        }
        for (const imp of m.imports) {
          if (imp.reexport) continue;
          const tgt = imp.target;
          if (imp.def && L.has(imp.def)) markExport(tgt, 'default');
          for (const x of imp.names) if (L.has(x.local)) markExport(tgt, x.imported);
          if (imp.ns && L.has(imp.ns)) {
            const t = m.tokens, members = new Set();
            let whole = false;
            for (let k = 0; k < t.length; k++) if (t[k].t === 'id' && t[k].v === imp.ns && t[k - 1]?.v !== '.' && !(m.stmts.find((s) => s.kind === 'import' && k >= s.s && k < s.e))) {
              if (t[k + 1]?.v === '.' && t[k + 2]?.t === 'id') members.add(t[k + 2].v); else whole = true;
            }
            if (whole) useAll(tgt); else for (const x of members) markExport(tgt, x);
          }
        }
        for (const dy of m.dyn) if (dy.target) useAll(dy.target);
      }
    }
    this.used = used; this.live = live;
  }
  emit(ids, { entry, ids: numbering, urlFor, minify = true }) {
    const scc = this.cycles(ids);
    const chunks = [];
    for (const id of ids) {
      const m = this.mods.get(id), t = m.tokens, L = this.live.get(id), U = this.used.get(id);
      const drop = new Uint8Array(t.length), replace = new Map(), prefix = new Map();
      const getters = [], pre = [], members = new Map();
      for (const st of m.stmts) {
        const keep = st.kind === 'stmt' || (st.kind === 'default' && U.has('default')) || (st.kind === 'decl' && (!st.pure || st.names.some((x) => L.has(x))));
        if (st.kind === 'import' || st.kind === 'export-list' || !keep) { for (let k = st.strip ?? st.s; k < st.e; k++) drop[k] = 1; continue; }
        if (st.strip !== undefined) for (let k = st.strip; k < st.s; k++) drop[k] = 1;
        if (st.kind === 'default') prefix.set(st.s, 'const $$default=');
      }
      m.imports.forEach((imp, k) => {
        const v = `$$i${k}`, tid = numbering.get(imp.target);
        if (imp.reexport) { pre.push(`${v}=$$R(${tid})`); return; }
        const usedHere = (imp.def && L.has(imp.def)) || (imp.ns && L.has(imp.ns)) || imp.names.some((x) => L.has(x.local));
        const sideEffects = !imp.def && !imp.ns && !imp.names.length;
        if (!usedHere && !sideEffects && this.pure(imp.target)) return;
        pre.push(`${v}=$$R(${tid})`);
        const live = scc.get(id)?.includes(imp.target);
        const tm = this.mods.get(imp.target);
        const binds = [...(imp.def ? [{ imported: 'default', local: imp.def }] : []), ...imp.names].filter((x) => L.has(x.local));
        if (imp.ns && L.has(imp.ns)) pre.push(`${imp.ns}=${v}`);
        const direct = [];
        for (const x of binds) {
          if (live || tm.exports.get(x.imported)?.mutable) members.set(x.local, `${v}.${x.imported}`);
          else direct.push(x.imported === x.local ? x.local : `${x.imported}:${x.local}`);
        }
        if (direct.length) pre.push(`{${direct.join(',')}}=${v}`);
      });
      for (const name of this.exportNames(id)) {
        if (!U.has(name)) continue;
        const ex = m.exports.get(name);
        let get;
        if (ex?.local) get = members.get(ex.local) || ex.local;
        else if (ex?.from) { const k = m.imports.indexOf(ex.from); get = ex.ns ? `$$i${k}` : `$$i${k}.${ex.name}`; }
        else { const st = m.stars.find((s) => this.exportNames(s.target).includes(name)); get = `$$i${m.imports.indexOf(st)}.${name}`; }
        getters.push(`${JSON.stringify(name)}:{get:()=>${get},enumerable:true}`);
      }
      if (members.size) {
        const stack = [];
        for (let k = 0; k < t.length; k++) {
          const tok = t[k];
          if (tok.t === 'p' && OPEN.has(tok.v)) stack.push(tok.v); else if (tok.t === 'p' && CLOSE.has(tok.v)) stack.pop();
          if (drop[k] || tok.t !== 'id' || !members.has(tok.v)) continue;
          const p = t[k - 1], n = t[k + 1];
          if (p && (p.v === '.' || p.v === '?.')) continue;
          const inObj = stack[stack.length - 1] === '{' && p && (p.v === '{' || p.v === ',');
          if (inObj && n?.v === ':') continue;
          replace.set(k, inObj && (n?.v === ',' || n?.v === '}') ? `${tok.v}:${members.get(tok.v)}` : members.get(tok.v));
        }
      }
      for (const dy of m.dyn) {
        if (drop[dy.at]) continue;
        if (dy.spec) { replace.set(dy.at, dy.target ? `$$I(${numbering.get(dy.target)}` : `$$I(-1`); drop[dy.at + 1] = 1; drop[dy.at + 2] = 1; }
        else { replace.set(dy.at, '$$I('); drop[dy.at + 1] = 1; replace.set(dy.close, `,${JSON.stringify(id)})`); }
      }
      for (const mu of m.metaUrls) {
        if (mu.lit < 0 || drop[mu.at]) continue;
        const target = resolveSpec(mu.spec, id), out = urlFor(target);
        if (out) replace.set(mu.lit, JSON.stringify(out));
      }
      const out = [];
      for (let k = 0; k < t.length; k++) {
        if (prefix.has(k)) out.push(...tokenize(prefix.get(k)).map((x, i) => (i === 0 ? { ...x, nl: true } : x)));
        if (drop[k]) continue;
        if (replace.has(k)) out.push({ t: 'id', v: replace.get(k), nl: t[k].nl, raw: true });
        else out.push(t[k]);
      }
      const body = joinTokens(out.map((x) => (x.raw ? { ...x, t: /^[\w$]/.test(x.v) && /[\w$)]$/.test(x.v) ? 'id' : 'p' } : x)), { minify });
      const head = (getters.length ? `Object.defineProperties($$e,{${getters.join(',')}});` : '') + (pre.length ? `let ${pre.filter((x) => !x.startsWith('{')).join(',')};` : '') + pre.filter((x) => x.startsWith('{')).map((x) => `const ${x};`).join('');
      chunks.push(`$$D[${numbering.get(id)}]=($$e)=>{${head}\n${body}\n};`);
    }
    return chunks.join('\n');
  }
  pure(id, seen = new Set()) {
    if (seen.has(id)) return true;
    seen.add(id);
    const m = this.mods.get(id);
    return m.stmts.every((s) => s.kind !== 'stmt' && (s.kind !== 'decl' || s.pure)) && m.imports.every((i) => this.pure(i.target, seen));
  }
}

export const RUNTIME = (paths, lazy = {}) => `const $$G=globalThis.$$motor={D:{},M:{}},$$D=$$G.D,$$M=$$G.M,$$P=${JSON.stringify(paths)},$$L=${JSON.stringify(lazy)};
const $$R=$$G.R=(i)=>{let m=$$M[i];if(!m){m=$$M[i]=Object.create(null);Object.defineProperty(m,Symbol.toStringTag,{value:'Module'});$$D[i](m);}return m;};
const $$I=$$G.I=(s,b)=>{let i=s;if(typeof s!=='number'){let p=s;try{p=new URL(s,new URL(b||'/',location.origin)).pathname;}catch{}i=$$P[p];if(i===undefined)return import(s);}
if(i<0)return Promise.reject(new Error('this module is not part of the game build'));
if($$D[i])return Promise.resolve().then(()=>$$R(i));if($$L[i])return import(new URL($$L[i],import.meta.url).href).then(()=>$$R(i));return Promise.reject(new Error('module '+s+' is not in the build'));};
`;
