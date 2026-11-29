// 최단 보강 학습 경로 엔진 — ../engine.py 와 같은 규칙의 포팅(브라우저·Node 공용).
// 규칙을 바꾸면 두 파일을 같이 고친다: tests/test_parity.py 가 두 구현의 출력을 맞춰 본다.
(function (root) {
  "use strict";
  const BANDS = ["초1~2", "초3~4", "초5~6", "중1~3", "고1", "고2~3"];
  const BASES = ["원문", "제안", "구조", "단원"];
  const UNKNOWN_GAP = 50, MAX_CHECK_DEPTH = 8, MAX_STEPS = 200;
  const ASK = [[/있다\.$/, "있나요?"], [/이해한다\.$/, "이해하고 있나요?"], [/안다\.$/, "알고 있나요?"], [/기른다\.$/, "기르고 있나요?"], [/(갖는다|가진다)\.$/, "갖고 있나요?"]];

  class CycleError extends Error {
    constructor(cycle) { super("선수 그래프에 순환이 있다: " + cycle.join(" → ")); this.cycle = cycle; this.name = "CycleError"; }
  }
  const squash = (s) => s.normalize("NFC").replace(/\s/g, "").replace(/[·・∙•]/g, "⋅").toLowerCase();
  const ask = (t) => { const r = ASK.find(([re]) => re.test(t)); return r ? t.replace(r[0], r[1]) : t; };
  const num = (x) => (x == null ? null : Number.isInteger(x) ? x : Math.floor(x * 100 + 0.5) / 100);
  function checkScore(key, v) {
    if (typeof v !== "number") throw new Error(`점수는 0~100 숫자여야 한다: ${key} = ${v}`);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw new Error(`점수는 0~100 이어야 한다: ${key} = ${v}`);
    return v;
  }
  const isInt = (v) => typeof v === "number" && Number.isInteger(v);

  class Graph {
    constructor(concepts, edges, units = [], standards = []) {
      this.concepts = concepts;
      this.idx = new Map(concepts.map((c, i) => [c.id, i]));
      if (this.idx.size !== concepts.length) throw new Error("개념 id 가 겹친다");
      const n = concepts.length;
      this.band = concepts.map((c) => Math.max(0, BANDS.indexOf(c.band)));
      this.load = concepts.map((c) => Math.max(1, (c.standards || []).length));
      this.dropped = { dangling: 0, self: 0, dup: 0 };
      const best = new Map();
      for (const e of edges) {
        const a = this.idx.get(e.from), b = this.idx.get(e.to);
        if (a === undefined || b === undefined) { this.dropped.dangling++; continue; }
        if (a === b) { this.dropped.self++; continue; }
        const basis = e.basis === undefined ? "제안" : e.basis;
        const rank = BASES.indexOf(basis);
        if (rank < 0) throw new Error(`모르는 간선 근거: ${basis}`);
        const ev = e.evidence;
        const because = (rank === 0 && typeof ev === "string" ? ev : e.reason || (typeof ev === "string" ? ev : "")) || "";
        const k = a * n + b;
        if (best.has(k)) { this.dropped.dup++; if (best.get(k)[0] <= rank) continue; }
        best.set(k, [rank, because]);
      }
      this.pre = Array.from({ length: n }, () => []);
      this.post = Array.from({ length: n }, () => []);
      for (const [k, [rank, because]] of best) {
        const a = Math.floor(k / n), b = k % n;
        this.pre[a].push([b, rank, because]);
        this.post[b].push([a, rank]);
      }
      const byRank = (x, y) => x[1] - y[1] || x[0] - y[0];
      this.pre.forEach((l) => l.sort(byRank));
      this.post.forEach((l) => l.sort(byRank));
      this.edgeCount = best.size;
      this.order = this._topo();
      this.pos = new Array(n).fill(0);
      this.order.forEach((i, k) => { this.pos[i] = k; });

      this.stdText = new Map(standards.map((s) => [s.id, s.text || ""]));
      this.unitStds = new Map(units.map((u) => [u.id, u.standards || []]));
      this.unitMeta = new Map(units.map((u) => [u.id, u]));
      const stdUnit = new Map();
      for (const [uid, ss] of this.unitStds) for (const s of ss) stdUnit.set(s, uid);
      this.stdConcepts = new Map();
      this.conceptUnits = [];
      this.selfCheck = [];
      this.unitConcepts = new Map();
      concepts.forEach((c, i) => {
        const stds = c.standards || [];
        const cnt = new Map();
        for (const s of stds) {
          if (!this.stdConcepts.has(s)) this.stdConcepts.set(s, []);
          this.stdConcepts.get(s).push(i);
          const u = stdUnit.get(s);
          if (u) cnt.set(u, (cnt.get(u) || 0) + 1);
        }
        let top = 0;
        for (const w of cnt.values()) top = Math.max(top, w);
        const home = [...cnt].filter(([, w]) => w === top).map(([u]) => u);
        for (const u of home) {
          if (!this.unitConcepts.has(u)) this.unitConcepts.set(u, new Map());
          this.unitConcepts.get(u).set(i, top);
        }
        this.conceptUnits.push(home);
        const inHome = (s) => (home.includes(stdUnit.get(s)) ? 0 : 1);
        this.selfCheck.push(stds.map((s, k) => [s, k]).sort((x, y) => inHome(x[0]) - inHome(y[0]) || x[1] - y[1]).map((x) => x[0]));
        if (top) this.load[i] = top;
      });
      this._sqConcept = new Map(concepts.map((c, i) => [squash(c.id), i]));
      this._sqUnit = new Map([...this.unitStds.keys()].map((u) => [squash(u), u]));
      this._nameConcept = new Map();
      concepts.forEach((c, i) => { const k = squash(c.name || c.id); if (!this._nameConcept.has(k)) this._nameConcept.set(k, []); this._nameConcept.get(k).push(i); });
      this._nameUnit = new Map();
      for (const [uid, u] of this.unitMeta) { const k = squash(u.unit || uid.split("|").pop()); if (!this._nameUnit.has(k)) this._nameUnit.set(k, []); this._nameUnit.get(k).push(uid); }
    }

    _topo() {
      const n = this.concepts.length, color = new Uint8Array(n), out = [];
      const roots = [...Array(n).keys()].sort((a, b) => this.band[a] - this.band[b] || a - b);
      for (const r of roots) {
        if (color[r]) continue;
        const stack = [[r, 0]];
        color[r] = 1;
        while (stack.length) {
          const top = stack[stack.length - 1], node = top[0], k = top[1];
          if (k < this.pre[node].length) {
            top[1] = k + 1;
            const p = this.pre[node][k][0];
            if (color[p] === 1) {
              const path = stack.map((s) => s[0]);
              throw new CycleError(path.slice(path.indexOf(p)).concat(p).map((i) => this.concepts[i].id));
            }
            if (color[p] === 0) { color[p] = 1; stack.push([p, 0]); }
          } else { color[node] = 2; out.push(node); stack.pop(); }
        }
      }
      return out;
    }

    resolve(key) {
      if (typeof key !== "string" || !key.trim()) return [null, []];
      const k = key.normalize("NFC").trim();
      if (this.idx.has(k)) return ["concept", this.idx.get(k)];
      if (this.unitStds.has(k)) return ["unit", k];
      const code = k.replace(/^\[|\]$/g, "").replace(/[–—－‐]/g, "-");
      if (this.stdText.has(code) || this.stdConcepts.has(code)) return ["standard", code];
      const q = squash(k);
      if (this._sqUnit.has(q)) return ["unit", this._sqUnit.get(q)];
      if (this._sqConcept.has(q)) return ["concept", this._sqConcept.get(q)];
      const us = this._nameUnit.get(q) || [], cs = this._nameConcept.get(q) || [];
      if (us.length === 1) return ["unit", us[0]];
      if (!us.length && cs.length === 1) return ["concept", cs[0]];
      let cands = us.concat(cs.map((i) => this.concepts[i].id));
      if (!cands.length) {
        cands = [...this._sqUnit].filter(([s]) => s.includes(q)).map(([, u]) => u).slice(0, 4)
          .concat([...this._sqConcept].filter(([s]) => s.includes(q)).map(([, i]) => this.concepts[i].id).slice(0, 4));
      }
      return [null, cands.slice(0, 8)];
    }

    _allowed(bases) {
      if (bases == null) return new Set(BASES.map((_, i) => i));
      if (!Array.isArray(bases) || !bases.length || bases.some((b) => !BASES.includes(b))) throw new Error(`bases 는 ${BASES} 중에서 하나 이상 고른다: ${bases}`);
      return new Set(bases.map((b) => BASES.indexOf(b)));
    }

    _members(kind, val) {
      return kind === "concept" ? [val] : kind === "standard" ? this.stdConcepts.get(val) || [] : kind === "unit" ? [...(this.unitConcepts.get(val) || new Map()).keys()] : [];
    }

    diagnose(scores, threshold = 70, known = [], bases = null, infer = true) {
      if (typeof threshold !== "number" || !(threshold > 0 && threshold <= 100)) throw new Error(`기준 점수는 0 초과 100 이하여야 한다: ${threshold}`);
      if (scores === null || typeof scores !== "object") throw new Error("scores 는 {단원·개념·성취기준: 점수} 꼴이어야 한다");
      const allowed = this._allowed(bases);
      const direct = new Map(), byStd = new Map(), byUnit = new Map(), unmatched = [];
      const add = (acc, ci, s, w = 1) => { const a = acc.get(ci) || [0, 0]; a[0] += s * w; a[1] += w; acc.set(ci, a); };
      for (const [key, v] of Array.isArray(scores) ? scores : Object.entries(scores)) {
        const s = checkScore(key, v);
        const [kind, val] = this.resolve(key);
        if (kind === "concept") add(direct, val, s);
        else if (kind === "standard") {
          const cis = this.stdConcepts.get(val) || [];
          if (!cis.length) unmatched.push({ key, why: "이 성취기준에 딸린 개념이 없다", candidates: [] });
          for (const ci of cis) add(byStd, ci, s);
        } else if (kind === "unit") {
          const cs = this.unitConcepts.get(val) || new Map();
          if (!cs.size) unmatched.push({ key, why: "이 단원에 딸린 개념이 없다", candidates: [] });
          for (const [ci, w] of cs) add(byUnit, ci, s, w);
        } else unmatched.push({ key, why: val.length ? "여러 곳에 있는 이름 — id 로 적는다" : "못 찾음 — find_unit 으로 먼저 찾는다", candidates: val });
      }
      const n = this.concepts.length;
      const score = new Array(n).fill(null), src = new Array(n).fill(null);
      for (const [name, acc] of [["unit", byUnit], ["standard", byStd], ["concept", direct]]) {
        for (const [ci, [tot, w]] of acc) { score[ci] = tot / w; src[ci] = name; }
      }
      for (const key of known || []) {
        const [kind, val] = this.resolve(key);
        const cis = this._members(kind, val);
        if (!cis.length) unmatched.push({ key, why: "known 을 찾지 못함", candidates: kind === null ? val : [] });
        for (const ci of cis) { score[ci] = 100; src[ci] = "known"; }
      }
      const status = new Array(n).fill("unknown");
      for (let i = 0; i < n; i++) if (score[i] !== null) status[i] = score[i] >= threshold ? "ok" : "weak";
      if (infer) {
        const stack = [];
        for (let i = 0; i < n; i++) if (status[i] === "ok") stack.push(i);
        while (stack.length) {
          const x = stack.pop();
          for (const [p, rank] of this.pre[x]) if (allowed.has(rank) && status[p] === "unknown") { status[p] = "assumed"; stack.push(p); }
        }
      }
      return { score, src, status, unmatched, threshold };
    }

    plan(scores, opt = {}) {
      const { target = null, threshold = 70, check_depth = 1, bases = null, known = [], max_steps = 40, infer = true } = opt;
      if (!isInt(check_depth) || check_depth < 0 || check_depth > MAX_CHECK_DEPTH) throw new Error(`check_depth 는 0~${MAX_CHECK_DEPTH} 정수: ${check_depth}`);
      if (!isInt(max_steps) || max_steps < 1 || max_steps > MAX_STEPS) throw new Error(`max_steps 는 1~${MAX_STEPS} 정수: ${max_steps}`);
      const allowed = this._allowed(bases);
      const dg = this.diagnose(scores, threshold, known, bases, infer);
      const { status, score } = dg, C = this.concepts, pos = this.pos;
      const byPos = (a, b) => pos[a] - pos[b];

      const masteredTargets = [];
      let targets;
      if (target == null || target === "" || (Array.isArray(target) && !target.length)) targets = this.order.filter((i) => status[i] === "weak");
      else {
        targets = [];
        for (const t of typeof target === "string" ? [target] : target) {
          const [kind, val] = this.resolve(t);
          if (kind === null) throw new Error(`목표를 찾지 못함: ${t}` + (val.length ? ` — 후보: ${val.join(", ")}` : " — find_unit 으로 먼저 찾는다"));
          const cis = kind === "unit" ? this._members(kind, val).sort((a, b) => a - b) : this._members(kind, val);
          for (const ci of cis) {
            if (status[ci] === "ok" || status[ci] === "assumed") masteredTargets.push(ci);
            else if (!targets.includes(ci)) targets.push(ci);
          }
        }
      }
      const tset = new Set(targets);

      const run = new Map(targets.map((t) => [t, 0])), via = new Map(targets.map((t) => [t, null]));
      const cut = new Map(), beyond = new Set();
      const queue = targets.slice().sort(byPos);
      for (let qi = 0; qi < queue.length; qi++) {
        const x = queue[qi];
        for (const [p, rank, because] of this.pre[x]) {
          if (!allowed.has(rank)) continue;
          const st = status[p];
          if (st === "ok" || st === "assumed") { if (!cut.has(p)) cut.set(p, x); continue; }
          const r = st === "weak" ? 0 : run.get(x) + 1;
          if (r > check_depth) { beyond.add(p); continue; }
          if (!run.has(p)) { run.set(p, r); via.set(p, [x, rank, because]); queue.push(p); }
          else if (r < run.get(p)) { run.set(p, r); queue.push(p); }
        }
      }
      const R = new Set(run.keys());
      for (const i of R) beyond.delete(i);

      const costs = new Map();
      for (const i of R) {
        const gap = score[i] !== null ? 100 - score[i] : tset.has(i) ? 100 : UNKNOWN_GAP;
        costs.set(i, Math.floor(this.load[i] * gap * 10 + 0.5));
      }
      const inpre = new Map();
      for (const i of R) inpre.set(i, this.pre[i].filter(([p, rank]) => allowed.has(rank) && R.has(p)));
      const topo = [...R].sort(byPos);

      const layer = new Map(), heavy = new Map(), heavyPrev = new Map();
      for (const i of topo) {
        let L = -1, bp = null;
        for (const [p] of inpre.get(i)) {
          L = Math.max(L, layer.get(p));
          if (bp === null || heavy.get(p) > heavy.get(bp) || (heavy.get(p) === heavy.get(bp) && pos[p] < pos[bp])) bp = p;
        }
        layer.set(i, L + 1);
        heavy.set(i, costs.get(i) + (bp !== null ? heavy.get(bp) : 0));
        heavyPrev.set(i, bp);
      }

      const clo = new Map(), owners = new Map();
      for (const t of targets) {
        const seen = new Set([t]), st = [t];
        while (st.length) { const x = st.pop(); for (const [p] of inpre.get(x)) if (!seen.has(p)) { seen.add(p); st.push(p); } }
        clo.set(t, seen);
        for (const i of seen) { if (!owners.has(i)) owners.set(i, []); owners.get(i).push(t); }
      }
      const marg = new Map(), full = new Map();
      for (const t of targets) { let s = 0; for (const i of clo.get(t)) s += costs.get(i); marg.set(t, s); full.set(t, s); }
      const sc = (t) => (score[t] !== null ? score[t] : 101);
      const less = (a, b) => marg.get(a) - marg.get(b) || sc(a) - sc(b) || pos[a] - pos[b];
      const scheduled = new Set(), stepsIdx = [], stepFor = new Map(), doneAt = new Map(), cum = new Map();
      const left = new Set(targets);
      let total = 0;
      while (left.size) {
        let t = null;
        for (const o of left) if (t === null || less(o, t) < 0) t = o;
        left.delete(t);
        for (const i of [...clo.get(t)].filter((i) => !scheduled.has(i)).sort(byPos)) {
          scheduled.add(i); stepsIdx.push(i); stepFor.set(i, t); total += costs.get(i);
          for (const o of owners.get(i)) if (left.has(o)) marg.set(o, marg.get(o) - costs.get(i));
        }
        doneAt.set(t, stepsIdx.length);
        cum.set(t, total);
      }

      const cid = (i) => C[i].id;
      const shown = stepsIdx.slice(0, max_steps), shownSet = new Set(shown);
      const view = (i) => {
        const c = C[i], v = { concept: c.id, name: c.name || c.id, subject: c.subject === undefined ? null : c.subject, grade: c.grade || c.band || null };
        if (c.course) v.course = c.course;
        return v;
      };
      const steps = shown.map((i, k) => {
        const s = Object.assign(view(i), {
          n: k + 1, status: score[i] !== null ? "약점" : tset.has(i) ? "미진단 목표" : "확인", target: tset.has(i),
          score: num(score[i]), cost: costs.get(i) / 1000, layer: layer.get(i), for: cid(stepFor.get(i)),
        });
        if (via.get(i)) { const [x, rank, because] = via.get(i); Object.assign(s, { via: cid(x), basis: BASES[rank], because }); }
        s.units = this.conceptUnits[i];
        s.selfCheck = this.selfCheck[i].slice(0, 3).filter((sid) => this.stdText.has(sid)).map((sid) => ({ id: sid, q: ask(this.stdText.get(sid)) }));
        return s;
      });
      const tinfo = targets.slice().sort((a, b) => doneAt.get(a) - doneAt.get(b)).map((t) => {
        const chain = [];
        for (let x = t; x !== null; x = heavyPrev.get(x)) chain.push(x);
        return Object.assign(view(t), {
          score: num(score[t]), steps: clo.get(t).size, closure_cost: full.get(t) / 1000, done_at: doneAt.get(t), cost_until_done: cum.get(t) / 1000,
          critical_chain: chain.reverse().map(cid), critical_cost: heavy.get(t) / 1000, in_view: doneAt.get(t) <= max_steps,
        });
      });
      const count = (k) => status.reduce((a, s) => a + (s === k ? 1 : 0), 0);
      const weak = count("weak"), ok = count("ok");
      const edges = [];
      for (const i of shown) for (const [p, rank] of inpre.get(i)) if (shownSet.has(p)) edges.push({ from: cid(i), to: cid(p), basis: BASES[rank] });
      let layerMax = -1;
      for (const v of layer.values()) layerMax = Math.max(layerMax, v);
      return {
        threshold, check_depth, bases: [...allowed].sort((a, b) => a - b).map((r) => BASES[r]),
        diagnosis: { assessed: weak + ok, weak, ok, assumed_ok: count("assumed"), unmatched: dg.unmatched },
        targets: tinfo,
        already_ok: masteredTargets.map((i) => Object.assign(view(i), { score: num(score[i]) })),
        steps, edges,
        cut: [...cut].sort((a, b) => pos[a[0]] - pos[b[0]]).slice(0, 30).map(([p, x]) => Object.assign(view(p), { score: num(score[p]), assumed: status[p] === "assumed", below: cid(x) })),
        cut_count: cut.size,
        beyond: { count: beyond.size, sample: [...beyond].sort(byPos).slice(0, 5).map(cid) },
        total_steps: stepsIdx.length, truncated: Math.max(0, stepsIdx.length - max_steps),
        total_cost: total / 1000, rounds: layerMax + 1,
      };
    }
  }

  const api = { Graph, CycleError, BANDS, BASES, squash, ask };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== "undefined" ? self : this);
