const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const RESTRICTED = new Set(['return', 'throw', 'break', 'continue', 'yield']);
const isIdStart = (c) => /[A-Za-z_$\u0080-￿]/.test(c);
const isId = (c) => /[A-Za-z0-9_$\u0080-￿]/.test(c);

export function tokenize(src, file = '') {
  const out = [], braces = [];
  let i = 0, nl = false;
  const n = src.length;
  const fail = (msg) => { const line = src.slice(0, i).split('\n').length; throw new Error(`${file}:${line}: ${msg}`); };
  const regexOk = () => {
    const p = out[out.length - 1];
    if (!p) return true;
    if (p.t === 'id') return REGEX_AFTER_WORD.has(p.v);
    if (p.t === 'tpl') return !p.close;
    if (p.t === 'p') return !(p.v === ')' || p.v === ']' || p.v === '}' || p.v === '++' || p.v === '--');
    return false;
  };
  const template = (start, head) => {
    let j = i;
    while (j < n) {
      const c = src[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '`') { out.push({ t: 'tpl', v: src.slice(start, j + 1), nl, open: head, close: true }); i = j + 1; return; }
      if (c === '$' && src[j + 1] === '{') { out.push({ t: 'tpl', v: src.slice(start, j + 2), nl, open: head, close: false }); braces.push('tpl'); i = j + 2; return; }
      j++;
    }
    fail('unterminated template');
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n' || c === '\r' || c === ' ' || c === ' ') { nl = true; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '﻿' || c === ' ') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) fail('unterminated comment'); if (src.slice(i, e).includes('\n')) nl = true; i = e + 2; continue; }
    const start = i;
    if (isIdStart(c) || c === '#' || (c === '\\' && src[i + 1] === 'u')) {
      i++; while (i < n && (isId(src[i]) || src[i] === '\\')) i++;
      out.push({ t: 'id', v: src.slice(start, i), nl });
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1]))) {
      if (c === '0' && /[xXoObB]/.test(src[i + 1])) { i += 2; while (i < n && /[0-9a-fA-F_n]/.test(src[i])) i++; }
      else {
        while (i < n && /[0-9_]/.test(src[i])) i++;
        if (src[i] === '.') { i++; while (i < n && /[0-9_]/.test(src[i])) i++; }
        if (/[eE]/.test(src[i]) && /[0-9+-]/.test(src[i + 1])) { i += 2; while (i < n && /[0-9_]/.test(src[i])) i++; }
        if (src[i] === 'n') i++;
      }
      out.push({ t: 'num', v: src.slice(start, i), nl });
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c) { if (src[i] === '\\') i++; else if (src[i] === '\n') fail('unterminated string'); i++; }
      i++;
      out.push({ t: 'str', v: src.slice(start, i), nl });
    } else if (c === '`') {
      i++; template(start, true);
    } else if (c === '}' && braces[braces.length - 1] === 'tpl') {
      braces.pop(); i++; template(start, false);
    } else if (c === '/' && regexOk()) {
      i++; let cls = false;
      while (i < n) {
        const d = src[i];
        if (d === '\\') { i += 2; continue; }
        if (d === '\n') fail('unterminated regex');
        if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break;
        i++;
      }
      i++; while (i < n && isId(src[i])) i++;
      out.push({ t: 're', v: src.slice(start, i), nl });
    } else {
      let v = c;
      for (const p of PUNCT) if (src.startsWith(p, i)) { v = p; break; }
      if (v === '?.' && /[0-9]/.test(src[i + 2])) v = '?';
      i += v.length;
      if (v === '{' || v === '${') braces.push('{');
      else if (v === '}') braces.pop();
      out.push({ t: 'p', v, nl });
    }
    nl = false;
  }
  return out;
}

const ENDISH = (t) => t.t === 'id' || t.t === 'num' || t.t === 'str' || t.t === 're' || (t.t === 'tpl' && t.close) || (t.t === 'p' && (t.v === ')' || t.v === ']' || t.v === '}' || t.v === '++' || t.v === '--'));
const STARTISH = (t) => t.t === 'id' || t.t === 'num' || t.t === 'str' || t.t === 're' || (t.t === 'tpl' && t.open) || (t.t === 'p' && (t.v === '{' || t.v === '++' || t.v === '--' || t.v === '!' || t.v === '~'));
const wordEnd = (s) => isId(s[s.length - 1]);
const wordStart = (s) => isId(s[0]) || s[0] === '#' || s[0] === '\\';

export function joinTokens(tokens, { minify = true } = {}) {
  let out = '', prev = null;
  for (const t of tokens) {
    const v = t.v;
    if (prev) {
      const pv = prev.v;
      if (!minify) out += t.nl ? '\n' : ' ';
      else if (t.nl && (RESTRICTED.has(pv) && prev.t === 'id' || (ENDISH(prev) && STARTISH(t)))) out += '\n';
      else if ((wordEnd(pv) && wordStart(v)) || (prev.t === 'num' && v[0] === '.') ||
        ((pv.endsWith('+') || pv.endsWith('-')) && v[0] === pv[pv.length - 1]) ||
        (pv.endsWith('/') && (v[0] === '/' || v[0] === '*')) || (pv === '<' && v[0] === '!') || (pv.endsWith('-') && v[0] === '>')) out += ' ';
    }
    out += v; prev = t;
    if (t.t === 'tpl' && !t.close) prev = { t: 'p', v: '{' };
  }
  return out;
}

export function minify(src, file) { return joinTokens(tokenize(src, file)); }
