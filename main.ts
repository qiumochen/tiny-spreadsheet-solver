import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const E = (e) => ({ e });
const isErr = (v) => v != null && typeof v === 'object' && 'e' in v;
const isRef = (v) => v != null && typeof v === 'object' && 'r' in v;

const colIdx = (ch) => ch.charCodeAt(0) - 65;
const cellKey = (c, r) => String.fromCharCode(65 + c) + r;

const toNum = (v) => {
  if (isErr(v)) return v;
  if (v == null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const s = v.trim();
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)(%?)$/.exec(s);
    if (!m) return E('#VALUE!');
    let n = Number(m[1]);
    if (m[2]) n /= 100;
    if (!Number.isFinite(n)) return E('#NUM!');
    return n || 0;
  }
  return E('#VALUE!');
};

const toText = (v) => {
  if (isErr(v)) return v;
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return v === 0 ? '0' : String(Number(v.toPrecision(15)));
  return E('#VALUE!');
};

const toBool = (v) => {
  if (isErr(v)) return v;
  if (v == null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const u = v.toUpperCase();
    if (u === 'TRUE') return true;
    if (u === 'FALSE') return false;
  }
  return E('#VALUE!');
};

const toInt = (v) => {
  const n = toNum(v);
  return isErr(n) ? n : Math.trunc(n) || 0;
};

const typeRank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);

const cmpVals = (a, b) => {
  if (a == null && b == null) return 0;
  if (a == null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
  else if (b == null) b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return a < b ? -1 : a > b ? 1 : 0;
  if (ra === 1) {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    return la < lb ? -1 : la > lb ? 1 : 0;
  }
  return (a ? 1 : 0) - (b ? 1 : 0);
};

const tokenize = (src) => {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch <= ' ') { i++; continue; }
    if (ch === '"') {
      let s = '';
      i++;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') { s += '"'; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      toks.push(['S', s]);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=') {
      toks.push(['O', two]);
      i += 2;
      continue;
    }
    if ('=<>+-*/^%&(),:'.includes(ch)) {
      toks.push([ch === '(' || ch === ')' || ch === ',' || ch === ':' ? ch : 'O', ch]);
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      while (j < src.length && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) j++;
      if ((src[j] === 'e' || src[j] === 'E') && /[\d+-]/.test(src[j + 1] ?? '')) {
        j++;
        if (src[j] === '+' || src[j] === '-') j++;
        while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
      }
      toks.push(['N', Number(src.slice(i, j)) || 0]);
      i = j;
      continue;
    }
    let j = i;
    while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
    toks.push(['I', src.slice(i, j)]);
    i = j;
  }
  return toks;
};

const parseRef = (tok) => {
  const m = /^\$?([A-Za-z])\$?([1-9]\d{0,2})$/.exec(tok);
  if (!m) return null;
  const r = Number(m[2]);
  if (r < 1 || r > 999) return null;
  return [colIdx(m[1].toUpperCase()), r];
};

const parseFormula = (src) => {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];

  const parseCmp = () => {
    let left = parseConcat();
    while (peek()?.[0] === 'O' && ['=', '<>', '<', '>', '<=', '>='].includes(peek()[1])) {
      const op = next()[1];
      left = ['B', op, left, parseConcat()];
    }
    return left;
  };
  const parseConcat = () => {
    let left = parseAdd();
    while (peek()?.[0] === 'O' && peek()[1] === '&') {
      next();
      left = ['B', '&', left, parseAdd()];
    }
    return left;
  };
  const parseAdd = () => {
    let left = parseMul();
    while (peek()?.[0] === 'O' && (peek()[1] === '+' || peek()[1] === '-')) {
      const op = next()[1];
      left = ['B', op, left, parseMul()];
    }
    return left;
  };
  const parseMul = () => {
    let left = parsePow();
    while (peek()?.[0] === 'O' && (peek()[1] === '*' || peek()[1] === '/')) {
      const op = next()[1];
      left = ['B', op, left, parsePow()];
    }
    return left;
  };
  const parsePow = () => {
    let left = parsePct();
    while (peek()?.[0] === 'O' && peek()[1] === '^') {
      next();
      left = ['B', '^', left, parsePct()];
    }
    return left;
  };
  const parsePct = () => {
    let node = parseSign();
    while (peek()?.[0] === 'O' && peek()[1] === '%') {
      next();
      node = ['U', '%', node];
    }
    return node;
  };
  const parseSign = () => {
    if (peek()?.[0] === 'O' && (peek()[1] === '+' || peek()[1] === '-')) {
      const op = next()[1];
      return ['U', op, parseSign()];
    }
    return parsePrimary();
  };
  const parsePrimary = () => {
    const t = next();
    if (!t) return ['L', E('#VALUE!')];
    if (t[0] === 'N' || t[0] === 'S') return ['L', t[1]];
    if (t[0] === '(') {
      const inner = parseCmp();
      if (peek()?.[0] === ')') next();
      return inner;
    }
    if (t[0] === 'I') {
      const name = t[1];
      if (peek()?.[0] === '(') {
        next();
        const args = [];
        if (peek()?.[0] !== ')') {
          args.push(parseCmp());
          while (peek()?.[0] === ',') {
            next();
            args.push(parseCmp());
          }
        }
        if (peek()?.[0] === ')') next();
        return ['C', name.toUpperCase(), args];
      }
      const u = name.toUpperCase();
      if (u === 'TRUE') return ['L', true];
      if (u === 'FALSE') return ['L', false];
      const r1 = parseRef(name);
      if (r1) {
        if (peek()?.[0] === ':') {
          next();
          const t2 = next();
          const r2 = t2?.[0] === 'I' ? parseRef(t2[1]) : null;
          if (!r2) return ['L', E('#REF!')];
          return ['R', Math.min(r1[0], r2[0]), Math.min(r1[1], r2[1]), Math.max(r1[0], r2[0]), Math.max(r1[1], r2[1])];
        }
        return ['R', r1[0], r1[1], r1[0], r1[1]];
      }
      return ['L', E('#NAME?')];
    }
    return ['L', E('#VALUE!')];
  };
  return parseCmp();
};

const collectRanges = (node, out) => {
  if (!Array.isArray(node)) return;
  if (node[0] === 'R') { out.push(node); return; }
  if (node[0] === 'U') collectRanges(node[2], out);
  else if (node[0] === 'B') { collectRanges(node[2], out); collectRanges(node[3], out); }
  else if (node[0] === 'C') for (const a of node[2]) collectRanges(a, out);
};

const solveWorkbook = (text) => {
  const literals = new Map();
  const formulas = new Map();
  const formulaOrder = [];
  const formulaCoords = new Map();

  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const ref = line.slice(0, tab);
    const raw = line.slice(tab + 1);
    if (raw.startsWith('=')) {
      formulas.set(ref, parseFormula(raw.slice(1)));
      formulaOrder.push(ref);
      formulaCoords.set(ref, parseRef(ref));
    } else if (raw.startsWith("'")) {
      literals.set(ref, raw.slice(1));
    } else if (raw === 'TRUE') {
      literals.set(ref, true);
    } else if (raw === 'FALSE') {
      literals.set(ref, false);
    } else if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
      literals.set(ref, Number(raw) || 0);
    } else {
      literals.set(ref, raw);
    }
  }

  // Build reference graph among formula cells
  const edges = new Map();
  for (const ref of formulaOrder) {
    const ranges = [];
    collectRanges(formulas.get(ref), ranges);
    const deps = new Set();
    for (const [, c1, r1, c2, r2] of ranges) {
      for (const f of formulaOrder) {
        const [fc, fr] = formulaCoords.get(f);
        if (fc >= c1 && fc <= c2 && fr >= r1 && fr <= r2) deps.add(f);
      }
    }
    edges.set(ref, [...deps]);
  }

  // Mark every formula cell on a cycle as #CIRC!
  const memo = new Map();
  for (const start of formulaOrder) {
    const seen = new Set();
    const stack = [...edges.get(start)];
    let onCycle = false;
    while (stack.length) {
      const u = stack.pop();
      if (u === start) { onCycle = true; break; }
      if (seen.has(u)) continue;
      seen.add(u);
      for (const nxt of edges.get(u)) stack.push(nxt);
    }
    if (onCycle) memo.set(start, E('#CIRC!'));
  }

  const getCell = (ref) => {
    if (memo.has(ref)) return memo.get(ref);
    if (formulas.has(ref)) {
      const v = evalVal(formulas.get(ref));
      memo.set(ref, v);
      return v;
    }
    return literals.get(ref);
  };

  const rangeCells = ([c1, r1, c2, r2]) => {
    const vals = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        vals.push(getCell(cellKey(c, r)));
      }
    }
    return vals;
  };

  const evalRefOrVal = (node) => {
    if (node[0] === 'R') return { r: [node[1], node[2], node[3], node[4]] };
    return evalVal(node);
  };

  const evalVal = (node) => {
    const tag = node[0];
    if (tag === 'L') return node[1];
    if (tag === 'R') {
      if (node[1] !== node[3] || node[2] !== node[4]) return E('#VALUE!');
      return getCell(cellKey(node[1], node[2]));
    }
    if (tag === 'U') {
      const v = evalVal(node[2]);
      if (isErr(v)) return v;
      if (node[1] === '+') return v;
      const n = toNum(v);
      if (isErr(n)) return n;
      const res = node[1] === '-' ? -n : n / 100;
      return Number.isFinite(res) ? (res || 0) : E('#NUM!');
    }
    if (tag === 'B') {
      const op = node[1];
      const lv = evalVal(node[2]);
      if (isErr(lv)) return lv;
      const rv = evalVal(node[3]);
      if (isErr(rv)) return rv;
      if (op === '&') {
        const ls = toText(lv);
        if (isErr(ls)) return ls;
        const rs = toText(rv);
        if (isErr(rs)) return rs;
        return ls + rs;
      }
      if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
        const d = cmpVals(lv, rv);
        if (op === '=') return d === 0;
        if (op === '<>') return d !== 0;
        if (op === '<') return d < 0;
        if (op === '>') return d > 0;
        if (op === '<=') return d <= 0;
        return d >= 0;
      }
      const ln = toNum(lv);
      if (isErr(ln)) return ln;
      const rn = toNum(rv);
      if (isErr(rn)) return rn;
      let res;
      if (op === '+') res = ln + rn;
      else if (op === '-') res = ln - rn;
      else if (op === '*') res = ln * rn;
      else if (op === '/') {
        if (rn === 0) return E('#DIV/0!');
        res = ln / rn;
      } else if (op === '^') {
        if (ln === 0 && rn === 0) return E('#NUM!');
        if (ln === 0 && rn < 0) return E('#DIV/0!');
        res = Math.pow(ln, rn);
        if (Number.isNaN(res)) return E('#NUM!');
      }
      return Number.isFinite(res) ? (res || 0) : E('#NUM!');
    }
    if (tag === 'C') {
      const fn = node[1];
      const args = node[2];
      const nArgs = args.length;
      if (fn === 'IF') {
        if (nArgs < 2 || nArgs > 3) return E('#VALUE!');
        const c = toBool(evalVal(args[0]));
        if (isErr(c)) return c;
        if (c) return evalVal(args[1]);
        return nArgs === 3 ? evalVal(args[2]) : false;
      }
      if (fn === 'SUM' || fn === 'AVERAGE' || fn === 'MIN' || fn === 'MAX') {
        if (nArgs < 1) return E('#VALUE!');
        const nums = [];
        for (const a of args) {
          const x = evalRefOrVal(a);
          if (isRef(x)) {
            for (const cv of rangeCells(x.r)) {
              if (isErr(cv)) return cv;
              if (typeof cv === 'number') nums.push(cv);
            }
          } else {
            const n = toNum(x);
            if (isErr(n)) return n;
            nums.push(n);
          }
        }
        if (fn === 'SUM' || fn === 'AVERAGE') {
          if (fn === 'AVERAGE' && nums.length === 0) return E('#DIV/0!');
          let s = 0;
          for (const v of nums) {
            s += v;
            if (!Number.isFinite(s)) return E('#NUM!');
          }
          if (fn === 'AVERAGE') {
            const avg = s / nums.length;
            return Number.isFinite(avg) ? (avg || 0) : E('#NUM!');
          }
          return s || 0;
        }
        if (nums.length === 0) return 0;
        let best = nums[0];
        for (let i = 1; i < nums.length; i++) {
          if (fn === 'MIN' ? nums[i] < best : nums[i] > best) best = nums[i];
        }
        return best || 0;
      }
      if (fn === 'COUNT') {
        if (nArgs < 1) return E('#VALUE!');
        let cnt = 0;
        for (const a of args) {
          const x = evalRefOrVal(a);
          if (isRef(x)) {
            for (const cv of rangeCells(x.r)) {
              if (typeof cv === 'number') cnt++;
            }
          } else if (!isErr(x)) {
            if (typeof x === 'number' || typeof x === 'boolean') cnt++;
            else if (typeof x === 'string' && !isErr(toNum(x))) cnt++;
          }
        }
        return cnt;
      }
      if (fn === 'VLOOKUP') {
        if (nArgs < 3 || nArgs > 4) return E('#VALUE!');
        const key = evalVal(args[0]);
        if (isErr(key)) return key;
        if (key == null) return E('#N/A');
        const tbl = evalRefOrVal(args[1]);
        if (!isRef(tbl)) return E('#VALUE!');
        const col = toInt(evalVal(args[2]));
        if (isErr(col)) return col;
        const approx = nArgs === 4 ? toBool(evalVal(args[3])) : true;
        if (isErr(approx)) return approx;
        const [c1, r1, c2, r2] = tbl.r;
        const width = c2 - c1 + 1;
        if (col < 1) return E('#VALUE!');
        if (col > width) return E('#REF!');
        const firstCol = [];
        for (let r = r1; r <= r2; r++) firstCol.push(getCell(cellKey(c1, r)));
        const idx = doLookup(key, firstCol, approx ? 1 : 0);
        if (idx < 0) return E('#N/A');
        return getCell(cellKey(c1 + col - 1, r1 + idx));
      }
      if (fn === 'INDEX') {
        if (nArgs < 2 || nArgs > 3) return E('#VALUE!');
        const rng = evalRefOrVal(args[0]);
        if (!isRef(rng)) return E('#VALUE!');
        const [c1, r1, c2, r2] = rng.r;
        const h = r2 - r1 + 1;
        const w = c2 - c1 + 1;
        let row, col;
        if (nArgs === 2) {
          const k = toInt(evalVal(args[1]));
          if (isErr(k)) return k;
          if (h === 1 && w > 1) { row = 1; col = k; }
          else { row = k; col = 1; }
        } else {
          row = toInt(evalVal(args[1]));
          if (isErr(row)) return row;
          col = toInt(evalVal(args[2]));
          if (isErr(col)) return col;
        }
        if (row < 1 || col < 1) return E('#VALUE!');
        if (row > h || col > w) return E('#REF!');
        return getCell(cellKey(c1 + col - 1, r1 + row - 1));
      }
      if (fn === 'MATCH') {
        if (nArgs < 2 || nArgs > 3) return E('#VALUE!');
        const key = evalVal(args[0]);
        if (isErr(key)) return key;
        if (key == null) return E('#N/A');
        const rng = evalRefOrVal(args[1]);
        if (!isRef(rng)) return E('#VALUE!');
        const tp = nArgs === 3 ? toInt(evalVal(args[2])) : 1;
        if (isErr(tp)) return tp;
        const [c1, r1, c2, r2] = rng.r;
        if (r2 > r1 && c2 > c1) return E('#N/A');
        const idx = doLookup(key, rangeCells(rng.r), Math.sign(tp));
        return idx < 0 ? E('#N/A') : idx + 1;
      }
      if (fn === 'CONCAT') {
        if (nArgs < 1) return E('#VALUE!');
        let out = '';
        for (const a of args) {
          const x = evalRefOrVal(a);
          if (isRef(x)) {
            for (const cv of rangeCells(x.r)) {
              const s = toText(cv);
              if (isErr(s)) return s;
              out += s;
            }
          } else {
            const s = toText(x);
            if (isErr(s)) return s;
            out += s;
          }
        }
        return out;
      }
      if (fn === 'LEFT' || fn === 'RIGHT') {
        if (nArgs < 1 || nArgs > 2) return E('#VALUE!');
        const t = toText(evalVal(args[0]));
        if (isErr(t)) return t;
        const k = nArgs === 2 ? toInt(evalVal(args[1])) : 1;
        if (isErr(k)) return k;
        if (k < 0) return E('#VALUE!');
        return fn === 'LEFT' ? t.slice(0, k) : (k ? t.slice(-k) : '');
      }
      if (fn === 'LEN') {
        if (nArgs !== 1) return E('#VALUE!');
        const t = toText(evalVal(args[0]));
        return isErr(t) ? t : t.length;
      }
      if (fn === 'DATE') {
        if (nArgs !== 3) return E('#VALUE!');
        const y = toInt(evalVal(args[0]));
        if (isErr(y)) return y;
        const m = toInt(evalVal(args[1]));
        if (isErr(m)) return m;
        const d = toInt(evalVal(args[2]));
        if (isErr(d)) return d;
        if (y < 1900 || y > 9999) return E('#NUM!');
        const ser = Math.floor(Date.UTC(y, m - 1, d) / 864e5) + 25569;
        return ser < 61 || ser > 2958465 ? E('#NUM!') : ser;
      }
      if (fn === 'YEAR' || fn === 'MONTH' || fn === 'DAY') {
        if (nArgs !== 1) return E('#VALUE!');
        const n = toNum(evalVal(args[0]));
        if (isErr(n)) return n;
        const ser = Math.floor(n);
        if (ser < 61 || ser > 2958465) return E('#NUM!');
        const dt = new Date((ser - 25569) * 864e5);
        return fn === 'YEAR' ? dt.getUTCFullYear() : fn === 'MONTH' ? dt.getUTCMonth() + 1 : dt.getUTCDate();
      }
      return E('#NAME?');
    }
    return E('#VALUE!');
  };

  const doLookup = (key, cells, mode) => {
    const kt = typeof key;
    let best = -1;
    for (let i = 0; i < cells.length; i++) {
      const cv = cells[i];
      if (cv == null || isErr(cv) || typeof cv !== kt) continue;
      const d = cmpVals(cv, key);
      if (mode === 0) {
        if (d === 0) return i;
      } else if (mode > 0) {
        if (d <= 0) best = i;
        else break;
      } else {
        if (d >= 0) best = i;
        else break;
      }
    }
    return best;
  };

  const outLines = [];
  for (const ref of formulaOrder) {
    const v = getCell(ref);
    let fmt;
    if (isErr(v)) fmt = v.e;
    else if (v == null) fmt = '0';
    else if (typeof v === 'number') fmt = String(v || 0);
    else if (typeof v === 'boolean') fmt = v ? 'TRUE' : 'FALSE';
    else fmt = JSON.stringify(v);
    outLines.push(`${ref}\t${fmt}\n`);
  }
  return outLines.join('');
};

for (const id of readdirSync(IN).sort()) {
  const txt = readFileSync(join(IN, id, 'workbook.txt'), 'utf8');
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'values.txt'), solveWorkbook(txt));
}
