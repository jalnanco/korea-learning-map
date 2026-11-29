// v0.4 진단 점수 → 최단 보강 경로: 합성 그래프로 규칙 하나씩 · 전수 탐색 대조(「최단」) · 실제 데이터 불변식 · stdio 왕복. node test-learning.js
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import engine from "./engine.cjs";
import { Graph, BASES, graph, findUnit, diagnoseScores, learningPath, graphInfo } from "./learning.js";

const { CycleError, ask, squash } = engine;
let checks = 0;
const ok = (v, m) => { checks++; assert.ok(v, m); };
const eq = (a, b, m) => { checks++; assert.deepEqual(a, b, m); };
const throws = (f, re, m) => { checks++; assert.throws(f, re, m); };

// 합성 그래프. edges: 'a>b'(a 를 배우려면 b 먼저) 또는 ['a', 'b', '원문']
function mk(names, edges, { units = [], standards = [], bands = {}, stds = {} } = {}) {
  const concepts = names.map((n) => ({ id: n, name: n, band: bands[n] || "초1~2", standards: stds[n] || [] }));
  const es = edges.map((e) => typeof e === "string"
    ? { from: e.split(">")[0], to: e.split(">")[1], basis: "제안", reason: `${e.split(">")[1]} 다음 ${e.split(">")[0]}` }
    : { from: e[0], to: e[1], basis: e[2], reason: "r", evidence: "원문 문장" });
  return new Graph(concepts, es, units, standards);
}
const ids = (p) => p.steps.map((s) => s.concept);
const all = (names, v) => Object.fromEntries(names.map((n) => [n, v]));
const near = (a, b) => Math.abs(a - b) < 1e-9;
// 계획 안의 모든 선수 간선에서 선수가 먼저 나오고, 층도 선수보다 크다
function validOrder(p, m = "") {
  const n = new Map(p.steps.map((s) => [s.concept, s.n])), layer = new Map(p.steps.map((s) => [s.concept, s.layer]));
  ok(p.edges.every((e) => n.get(e.to) < n.get(e.from) && layer.get(e.to) < layer.get(e.from)), `선수 먼저 ${m}`);
}

// ── 그래프 만들기 ──
const NAMES = ["a", "b", "c", "d"], CHAIN = ["d>c", "c>b", "b>a"]; // a ← b ← c ← d (a 가 뿌리)
const chain = () => mk(NAMES, CHAIN);
eq(chain().order.map((i) => NAMES[i]), NAMES, "위상 순서 = 선수 먼저");
eq(mk(["hi", "lo"], [], { bands: { hi: "고1", lo: "초1~2" } }).order, [1, 0], "뿌리는 학년군 낮은 것부터");
try { mk(["a", "b", "c"], ["a>b", "b>c", "c>a"]); assert.fail("순환인데 통과"); } catch (e) {
  ok(e instanceof CycleError && e.cycle[0] === e.cycle.at(-1) && new Set(e.cycle).size === 3, "순환은 그 고리를 담아 던진다");
}
throws(() => mk(["a", "b"], ["a>b", "b>a"]), CycleError, "2개 고리");
const dropped = mk(["a", "b"], ["a>a", "a>zzz", "b>a"]);
eq([dropped.dropped, dropped.edgeCount], [{ dangling: 1, self: 1, dup: 0 }, 1], "자기 간선·끊긴 간선은 버린다(순환 아님)");
const dup = mk(["a", "b"], [["b", "a", "단원"], ["b", "a", "원문"], ["b", "a", "제안"]]);
eq([dup.dropped.dup, dup.pre[1]], [2, [[0, 0, "원문 문장"]]], "겹친 간선은 가장 강한 근거 하나");
throws(() => mk(["a", "b"], [["b", "a", "소문"]]), /모르는 간선 근거/);
throws(() => new Graph([{ id: "a" }, { id: "a" }], []), /겹친다/);
{
  const n = 1500, names = Array.from({ length: n }, (_, i) => `n${i}`);
  const p = mk(names, names.slice(1).map((x, i) => `${x}>n${i}`)).plan(all(names, 10), { max_steps: 200 });
  eq([p.total_steps, p.rounds, p.truncated, ids(p).slice(0, 3)], [n, n, n - 200, ["n0", "n1", "n2"]], "1,500 사슬(재귀 없음)");
}
const empty = new Graph([], []);
eq([empty.plan({}).steps, graphInfo(empty).longest_chain], [[], 0], "빈 그래프");

// ── 입력 검증 ──
for (const bad of [-1, 100.01, NaN, Infinity, "50", null, true, [50]]) throws(() => chain().plan({ a: bad }), /점수는 0~100/, `점수 ${bad}`);
for (const bad of [0, -5, 100.5, "70", true, null]) throws(() => chain().plan({ a: 10 }, { threshold: bad }), /기준 점수/, `기준 ${bad}`);
for (const opt of [{ check_depth: -1 }, { check_depth: 9 }, { check_depth: 1.5 }, { check_depth: true }, { max_steps: 0 }, { max_steps: 201 }, { max_steps: 2.5 },
  { bases: [] }, { bases: ["소문"] }, { bases: "원문" }]) throws(() => chain().plan({ a: 10 }, opt), /정수|bases/, JSON.stringify(opt));
for (const bad of [null, "a", 5]) throws(() => chain().plan(bad), /scores 는/, `scores ${bad}`);
const none = chain().plan({});
eq([none.steps, none.targets, none.total_cost, none.rounds], [[], [], 0, 0], "빈 점수 = 빈 계획");
const unk = chain().plan({ "없는 단원": 10, a: 10 });
eq([unk.diagnosis.unmatched.map((u) => u.key), ids(unk)], [["없는 단원"], ["a"]], "못 찾은 키는 오류가 아니라 알려 준다");
eq(chain().plan({ "  ": 10 }).diagnosis.unmatched[0].key, "  ", "빈 키");

// ── 기준 점수 경계 ──
const edge = chain().plan({ a: 70, b: 69.99 });
eq([ids(edge), edge.diagnosis.ok, edge.cut[0].concept], [["b"], 1, "a"], "기준과 같은 점수는 통과");
eq(ids(chain().plan({ a: 100, b: 99.5 }, { threshold: 100 })), ["b"], "기준 100");
const allOk = chain().plan(all(NAMES, 90));
eq([allOk.steps, allOk.diagnosis.weak], [[], 0], "전부 통과");

// ── 끊기·미진단·추정 ──
const cutP = chain().plan({ d: 20, c: 90, b: 10 }, { target: "d" });
eq([ids(cutP), cutP.cut[0].concept, cutP.cut[0].below], [["d"], "c", "d"], "아는 개념에서 끊는다 — 그 뒤 약점은 목표를 막지 않는다");
const root = chain().plan(all(NAMES, 30), { target: "d" });
eq([ids(root), root.steps.map((s) => s.layer)], [NAMES, [0, 1, 2, 3]], "약점 사슬은 뿌리까지");
for (const [depth, expect, beyond] of [[0, ["d"], 1], [1, ["c", "d"], 1], [2, ["b", "c", "d"], 1], [3, NAMES, 0]]) {
  const p = chain().plan({ d: 20 }, { check_depth: depth });
  eq([ids(p), p.beyond.count, p.steps.slice(0, -1).map((s) => s.status)], [expect, beyond, expect.slice(1).map(() => "확인")], `check_depth ${depth}`);
}
eq(ids(chain().plan({ d: 20, b: 20 }, { target: "d", check_depth: 1 })), NAMES, "미진단 뒤 약점을 만나면 깊이를 다시 센다");
const inf = mk(["a", "b", "t"], ["b>a", "t>a"]);
const infP = inf.plan({ b: 90, t: 20 });
eq([ids(infP), infP.cut[0]], [["t"], { concept: "a", name: "a", subject: null, grade: "초1~2", score: null, assumed: true, below: "t" }], "후속을 통과했으면 선수는 아는 것으로");
eq(ids(inf.plan({ b: 90, t: 20 }, { infer: false })), ["a", "t"], "추정 끔");
const stop = chain().plan({ c: 90, b: 20 });
eq([ids(stop), stop.diagnosis.assumed_ok], [["a", "b"], 0], "추정은 진단한 약점을 넘지 않는다");
const before = chain().plan(all(NAMES, 30), { target: "d" }), after = chain().plan(all(NAMES, 30), { target: "d", known: ["b"] });
ok(ids(after).join() === "c,d" && after.total_cost < before.total_cost, "known 에서 끊고 줄어든다");
ok(chain().plan({ a: 1 }, { known: ["???"] }).diagnosis.unmatched[0].why.startsWith("known"), "못 찾은 known");
const two = mk(["a", "b", "t"], [["t", "a", "원문"], ["t", "b", "제안"]]);
eq([ids(two.plan(all(["t", "a", "b"], 10), { target: "t", bases: ["원문"] })), ids(two.plan(all(["t", "a", "b"], 10), { target: "t" }))], [["a", "t"], ["a", "b", "t"]], "bases 로 간선 좁히기");

// ── 목표 ──
const done = chain().plan({ d: 95 }, { target: "d" });
eq([done.steps, done.already_ok[0].concept], [[], "d"], "이미 통과한 목표");
throws(() => mk(["abc1", "abc2"], []).plan({}, { target: "bc" }), /후보: abc1/, "못 찾은 목표는 후보와 함께");
const un = chain().plan({}, { target: "b", check_depth: 0 });
eq([un.steps[0].status, un.steps[0].cost], ["미진단 목표", 1], "미진단 목표는 비용 전부");
const solo = mk(["x"], []).plan({ x: 0 });
eq([ids(solo), solo.total_cost, solo.rounds, solo.edges], [["x"], 1, 1, []], "선수 없는 목표 하나");
const list = chain().plan(all(NAMES, 30), { target: ["b", "b", "a"] });
eq([ids(list), list.targets.length], [["a", "b"], 2], "목표 여럿·겹침");

// ── 비용·순서 ──
const cost = mk(["a", "t"], ["t>a"], { stds: { t: ["s1", "s2", "s3"], a: ["s4"] } }).plan({ t: 40 });
eq([cost.steps.map((s) => [s.concept, s.cost]), cost.total_cost], [[["a", 0.5], ["t", 1.8]], 2.3], "비용 = 학습량 × 구멍(미진단 선수는 절반)");
const dia = mk(["r", "x", "y", "t"], ["t>x", "t>y", "x>r", "y>r"]).plan(all(["r", "x", "y", "t"], 0), { target: "t" });
eq([ids(dia)[0], ids(dia).at(-1), ids(dia).length, dia.total_cost, dia.rounds], ["r", "t", 4, 4, 3], "겹치는 선수는 한 번만");
validOrder(dia, "마름모");
const multi = mk(["r", "t1", "m", "t2"], ["t1>r", "m>r", "t2>m"]).plan(all(["r", "t1", "m", "t2"], 0), { target: ["t2", "t1"] });
const mt = Object.fromEntries(multi.targets.map((t) => [t.concept, t]));
eq([ids(multi), mt.t1.done_at, mt.t1.cost_until_done, mt.t2.done_at, mt.t2.closure_cost, mt.t2.cost_until_done, multi.total_cost],
  [["r", "t1", "m", "t2"], 2, 2, 4, 3, 4, 4], "남은 비용이 작은 목표부터");
eq(ids(mk(["x", "y"], []).plan({ x: 50, y: 50 })), ["x", "y"], "동률은 위상 순서");
eq(ids(mk(["x", "y"], [], { stds: { x: ["1", "2"] } }).plan({ x: 75, y: 50 }, { threshold: 80 })), ["y", "x"], "비용이 같으면 점수 낮은 것 먼저");
const crit = mk(["r", "a", "b", "t"], ["t>a", "t>b", "a>r"], { stds: { a: ["1", "2", "3"] } }).plan(all(["r", "a", "b", "t"], 0), { target: "t" }).targets[0];
eq([crit.critical_chain, crit.critical_cost, crit.closure_cost], [["r", "a", "t"], 5, 6], "핵심 줄기 = 가장 무거운 사슬");
const via = chain().plan({ d: 0, c: 0 }, { target: "d", check_depth: 0 });
eq([via.steps[0].concept, via.steps[0].via, via.steps[0].basis, via.steps[0].because, via.steps[0].for, "via" in via.steps[1]], ["c", "d", "제안", "c 다음 d", "d", false], "걸음마다 왜 필요한지");
const trunc = chain().plan(all(NAMES, 0), { max_steps: 2 });
eq([ids(trunc), trunc.truncated, trunc.total_steps, trunc.total_cost, trunc.targets.map((t) => t.in_view)], [["a", "b"], 2, 4, 4, [true, true, false, false]], "max_steps 로 자르기");
ok(trunc.edges.every((e) => ids(trunc).includes(e.from) && ids(trunc).includes(e.to)), "잘린 뒤 간선도 보이는 걸음 안에서만");
const det = mk(["r", "x", "y", "t", "u"], ["t>x", "t>y", "x>r", "y>r", "u>y"]), ds = { t: 10, u: 20, x: 30, r: 40 };
eq(det.plan(Object.fromEntries(Object.entries(ds).reverse())), det.plan(ds), "입력 순서를 섞어도 같은 결과");

// ── 키 풀이(단원 · 성취기준 · 개념) ──
const UNITS = [{ id: "중1~3|과학|전기와 자기", unit: "전기와 자기", grade: "중1~3", standards: ["9과14-01", "9과14-02"] },
  { id: "중1~3|과학|힘의 작용", unit: "힘의 작용", grade: "중1~3", standards: ["9과05-01", "9과05-02", "9과05-03"] },
  { id: "고1|통합과학|힘의 작용", unit: "힘의 작용", grade: "고1", standards: ["10통과-01"] }];
const STDS = UNITS.flatMap((u) => u.standards.map((s) => ({ id: s, text: `${s} 을 설명할 수 있다.` })));
const ug = () => mk(["전류", "옴의 법칙", "힘", "고힘"], ["옴의 법칙>전류"], { units: UNITS, standards: STDS,
  stds: { 전류: ["9과14-01"], "옴의 법칙": ["9과14-02"], 힘: ["9과05-01", "9과05-02", "9과14-01"], 고힘: ["10통과-01"] } });
const E = "중1~3|과학|전기와 자기";
eq([ids(ug().plan({ [E]: 40 })), ug().load[2]], [["전류", "옴의 법칙"], 2], "단원 점수는 본 단원 개념에만(걸친 개념으로 번지지 않는다)");
eq(ids(ug().plan({ "전기와 자기": 40 })), ["전류", "옴의 법칙"], "하나뿐인 단원 이름");
eq(ug().plan({ "힘의 작용": 40 }).diagnosis.unmatched[0].candidates.sort(), ["고1|통합과학|힘의 작용", "중1~3|과학|힘의 작용"], "여러 곳에 있는 이름은 후보로");
for (const key of ["9과14-02", "[9과14-02]", "9과14–02", " 9과14-02 "]) eq(ids(ug().plan({ [key]: 10 }, { check_depth: 0 })), ["옴의 법칙"], `코드 ${key}`);
for (const key of [E, "중1~3|과학|전기와  자기", "중1~3 | 과학 | 전기와 자기"]) eq(ug().resolve(key), ["unit", E], `단원 id ${key}`);
const over = ug().plan({ [E]: 40, "9과14-02": 90, 전류: 10 });
eq([ids(over), over.steps[0].score, over.diagnosis.ok], [["전류"], 10, 1], "더 구체적인 키가 덮는다(개념 > 성취기준 > 단원)");
eq([...new Set(ug().plan({ [E]: 40, "전기와 자기": 60 }, { check_depth: 0 }).steps.map((s) => s.score))], [50], "같은 단원을 두 번 넣으면 평균");
const ut = ug().plan({}, { target: E });
ok(ids(ut).join() === "전류,옴의 법칙" && ut.steps.every((s) => s.status === "미진단 목표"), "단원 목표 = 그 단원의 개념들");
const sc = ug().plan({ 전류: 10 }).steps[0];
eq([sc.selfCheck, sc.units], [[{ id: "9과14-01", q: "9과14-01 을 설명할 수 있나요?" }], [E]], "셀프 체크 물음·본 단원");
eq([ask("원리를 이해한다."), ask("탐구한다."), squash("기술·가정 A")], ["원리를 이해하고 있나요?", "탐구한다.", squash("기술⋅가정a")]);
eq([findUnit("힘 작용", { grade: "고1" }, ug()).units.map((u) => u.unit), findUnit("  ", {}, ug()).units], [["고1|통합과학|힘의 작용"], []], "find_unit 낱말·학년군");
const rnd = ug().plan({ 전류: 33.335 }, { check_depth: 0 }).steps[0];
ok(rnd.score === 33.34 && near(rnd.cost, 0.667), "점수·비용 반올림");
const dg = diagnoseScores({ [E]: 40, "9과14-02": 90, "없는 것": 5 }, 70, ug());
eq([dg.weak, dg.ok.map((r) => [r.concept, r.from]), dg.unmatched[0].key], [[{ concept: "전류", score: 40, from: "unit", status: "weak" }], [["옴의 법칙", "standard"]], "없는 것"], "diagnose_scores");
const lp = learningPath({ [E]: 40 }, {}, ug()), lpd = learningPath({ [E]: 40 }, { detail: true }, ug());
ok(!("selfCheck" in lp.steps[0]) && !("edges" in lp) && lp.note.endsWith("detail=true") && lpd.steps[0].selfCheck.length && lpd.edges.length === 1, "기본은 간략 · detail 이면 셀프 체크·간선까지");
ok(learningPath({ d: 20 }, { check_depth: 0 }, chain()).note.includes("미진단 선수 1개"), "펼치지 않은 선수를 note 에 알린다");

// ── 「최단」 — 작은 무작위 DAG 에서 지식 상태 공간 전수 탐색과 대조. 상태 = 익힌 개념 집합, 한 걸음 = 선수를 모두 익힌 개념 하나 ──
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function randomDag(r, n) {
  const names = Array.from({ length: n }, (_, i) => `c${i}`), edges = [], stds = {};
  for (let i = 0; i < n; i++) { for (let j = 0; j < i; j++) if (r() < 0.3) edges.push(`c${i}>c${j}`); stds[`c${i}`] = Array.from({ length: Math.floor(r() * 4) }, (_, k) => `c${i}-${k}`); }
  return [names, edges, stds];
}
function oracle(g, mastered, goal, cost) {
  const n = g.concepts.length, pre = g.pre.map((l) => l.reduce((m, [p]) => m | (1 << p), 0));
  const dist = new Map([[mastered, 0]]), doneSet = new Set();
  for (;;) {
    let s = null;
    for (const [k, d] of dist) if (!doneSet.has(k) && (s === null || d < dist.get(s))) s = k;
    if (s === null) return null;
    if ((s & goal) === goal) return dist.get(s);
    doneSet.add(s);
    for (let i = 0; i < n; i++) if (!((s >> i) & 1) && (pre[i] & s) === pre[i]) { const t = s | (1 << i), d = dist.get(s) + cost(i); if (d < (dist.get(t) ?? Infinity)) dist.set(t, d); }
  }
}
const mask = (g, names) => names.reduce((m, x) => m | (1 << g.idx.get(x)), 0);
// 계획의 순서가 실제로 걸을 수 있는 길인가 — 끝 상태를 돌려준다
function replay(g, p, mastered) {
  let state = mastered;
  for (const s of p.steps) { const i = g.idx.get(s.concept); assert.ok(g.pre[i].every(([q]) => (state >> q) & 1), `${s.concept} 의 선수를 아직 안 배웠다`); state |= 1 << i; }
  return state;
}
const pickOf = (r, xs) => xs[Math.floor(r() * xs.length)];
const sample = (r, xs, k) => { const a = xs.slice(), out = []; while (out.length < k) out.push(a.splice(Math.floor(r() * a.length), 1)[0]); return out; };
for (let seed = 0; seed < 40; seed++) {            // 전부 진단
  const r = rng(seed), [names, edges, stds] = randomDag(r, 1 + Math.floor(r() * 10)), g = mk(names, edges, { stds });
  const scores = Object.fromEntries(names.map((x) => [x, pickOf(r, [0, 15, 40, 69.5, 70, 85, 100])]));
  const weak = names.filter((x) => scores[x] < 70);
  const target = weak.length && r() < 0.6 ? sample(r, weak, 1 + Math.floor(r() * weak.length)) : null;
  const p = g.plan(scores, { target, max_steps: 200 });
  const mastered = mask(g, names.filter((x) => scores[x] >= 70)), goal = mask(g, target || weak);
  eq(Math.round(p.total_cost * 1000), oracle(g, mastered, goal, (i) => Math.floor(g.load[i] * (100 - scores[names[i]]) * 10 + 0.5)), `전수 탐색 최소 비용 seed ${seed}`);
  ok((replay(g, p, mastered) & goal) === goal, `걸을 수 있는 길 seed ${seed}`);
  validOrder(p, `seed ${seed}`);
}
for (let seed = 100; seed < 120; seed++) {         // 일부만 진단 · check_depth 끝까지 · 추정 끔 → 미진단 선수 0.5, 미진단 목표 1.0
  const r = rng(seed), n = 2 + Math.floor(r() * 9), [names, edges, stds] = randomDag(r, n), g = mk(names, edges, { stds });
  const scores = Object.fromEntries(names.filter(() => r() < 0.5).map((x) => [x, pickOf(r, [10, 50, 90])]));
  const target = sample(r, names, 1 + Math.floor(r() * Math.min(3, n)));
  const p = g.plan(scores, { target, check_depth: 8, infer: false, max_steps: 200 });
  const mastered = mask(g, names.filter((x) => scores[x] >= 70)), goal = mask(g, target) & ~mastered;
  const gap = (i) => (names[i] in scores ? 100 - scores[names[i]] : (goal >> i) & 1 ? 100 : 50);
  eq(Math.round(p.total_cost * 1000), oracle(g, mastered, goal, (i) => g.load[i] * gap(i) * 10), `미진단 섞인 전수 탐색 seed ${seed}`);
  ok((replay(g, p, mastered) & goal) === goal, `걸을 수 있는 길 seed ${seed}`);
}
for (let seed = 200; seed < 215; seed++) {         // check_depth·추정이 무엇이든 순서·합계·핵심 줄기가 맞다
  const r = rng(seed), [names, edges, stds] = randomDag(r, 3 + Math.floor(r() * 12)), g = mk(names, edges, { stds });
  const scores = Object.fromEntries(names.filter(() => r() < 0.6).map((x) => [x, pickOf(r, [10, 50, 90])]));
  const p = g.plan(scores, { check_depth: Math.floor(r() * 4), infer: r() < 0.5, max_steps: 200 });
  validOrder(p, `seed ${seed}`);
  ok(new Set(ids(p)).size === p.steps.length && p.steps.length === p.total_steps && near(p.steps.reduce((a, s) => a + s.cost, 0), p.total_cost), `겹침 없음·합계 seed ${seed}`);
  if (p.targets.length) ok(p.targets[0].closure_cost === Math.min(...p.targets.map((t) => t.closure_cost)) && p.targets[0].cost_until_done === p.targets[0].closure_cost
    && p.targets.every((t, i, a) => !i || a[i - 1].done_at <= t.done_at), `싼 목표부터 seed ${seed}`);
  const c = new Map(p.steps.map((s) => [s.concept, s.cost])), pre = new Map();
  for (const e of p.edges) pre.set(e.from, [...(pre.get(e.from) || []), e.to]);
  const heavy = (x) => c.get(x) + Math.max(0, ...(pre.get(x) || []).map(heavy));
  for (const t of p.targets) ok(near(heavy(t.concept), t.critical_cost) && t.critical_chain.at(-1) === t.concept && near(t.critical_chain.reduce((a, x) => a + c.get(x), 0), t.critical_cost)
    && t.critical_chain.every((x, i, a) => !i || pre.get(x).includes(a[i - 1])), `핵심 줄기 seed ${seed} ${t.concept}`);
}

// ── 실제 데이터 불변식 ──
const g = graph(), info = graphInfo(), N = g.concepts.length;
ok(info.concepts === N && info.acyclic && info.dropped.dangling === 0 && info.dropped.self === 0 && Object.values(info.edges_by_basis).reduce((a, b) => a + b) === info.edges && info.edges_by_basis.원문 > 0, "그래프 크기·근거별 합");
eq([...g.order].sort((a, b) => a - b), [...Array(N).keys()], "위상 순서가 모든 개념을 한 번씩");
ok(g.pre.every((l, i) => l.every(([p]) => g.pos[p] < g.pos[i])), "모든 간선에서 선수가 앞");
ok(g.conceptUnits.every((u) => u.length) && g.load.every((x) => x >= 1), "개념마다 본 단원이 있다");
const ohm = g.plan({ "중1~3|과학|전기와 자기": 40, "중1~3|과학|힘의 작용": 80 }), oi = ids(ohm);
ok(oi.indexOf("과학|중1~3|전류") < oi.indexOf("과학|중1~3|전압") && oi.indexOf("과학|중1~3|전압") < oi.indexOf("과학|중1~3|옴의 법칙") && oi.indexOf("과학|중1~3|전류") >= 0, "전류 → 전압 → 옴의 법칙");
ok(!oi.includes("과학|중1~3|별의 특성"), "본 단원이 아닌 개념으로 번지지 않는다");
eq(ohm.cut.map((c) => c.concept), ["과학|중1~3|힘"], "80점 개념에서 멈춘다");
eq(ohm.targets.find((t) => t.name === "옴의 법칙").critical_chain, ["과학|초5~6|전기 회로", "과학|중1~3|전류", "과학|중1~3|전압", "과학|중1~3|옴의 법칙"], "옴의 법칙 핵심 줄기");
validOrder(ohm, "옴의 법칙");
const s40 = { "중1~3|과학|전기와 자기": 40 };
const ka = g.plan(s40, { target: "옴의 법칙", check_depth: 3 }), kb = g.plan(s40, { target: "옴의 법칙", check_depth: 3, known: ["수학|중1|좌표평면과 그래프", "과학|초5~6|전기 회로"] });
ok(kb.total_steps < ka.total_steps && kb.total_cost < ka.total_cost && ids(ka).includes("수학|초5~6|대응 관계") && !ids(kb).includes("수학|초5~6|대응 관계"), "known 으로 경로가 줄어든다");
const full = g.plan({ "고1|공통수학1|다항식": 30 }, { check_depth: 2 }), orig = g.plan({ "고1|공통수학1|다항식": 30 }, { check_depth: 2, bases: ["원문"] });
ok(ids(orig).every((x) => ids(full).includes(x)) && orig.edges.every((e) => e.basis === "원문") && orig.steps.some((s) => s.basis === "원문"), "원문만 = 전체의 부분");
let empties = 0;
for (const uid of g.unitStds.keys()) {              // 단원을 하나씩 30점으로
  const p = g.plan({ [uid]: 30 }, { max_steps: 200 });
  if (!g.unitConcepts.has(uid)) { empties++; assert.ok(p.diagnosis.unmatched.length, uid); continue; }
  const n = new Map(p.steps.map((s) => [s.concept, s.n])), layer = new Map(p.steps.map((s) => [s.concept, s.layer]));
  assert.ok(p.targets.length && p.truncated === 0 && p.edges.every((e) => n.get(e.to) < n.get(e.from) && layer.get(e.to) < layer.get(e.from))
    && near(p.steps.reduce((a, s) => a + s.cost, 0), p.total_cost) && p.steps.every((s) => s.status === "약점" || s.status === "확인"), uid);
}
checks += g.unitStds.size;
const everything = g.plan(all([...g.unitStds.keys()], 30), { max_steps: 200 });
eq([everything.total_steps, everything.rounds], [N, info.longest_chain], "전부 약점이면 그래프 전체 · 단계 수 = 가장 긴 사슬");
validOrder(everything, "전체");
for (const basis of BASES) { const p = g.plan(all([...g.unitStds.keys()].slice(0, 200), 30), { bases: [basis], max_steps: 200 }); ok(p.edges.every((e) => e.basis === basis), `${basis} 만`); validOrder(p, basis); }

// ── stdio 왕복 — 공식 SDK 클라이언트로 index.js 를 띄워 실제로 부른다 ──
const client = new Client({ name: "test", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL("./index.js", import.meta.url).pathname] }));
const tools = (await client.listTools()).tools;
eq(tools.map((t) => t.name).sort(), ["common_sense", "concept_path", "diagnose_scores", "find_unit", "get_topic", "graph_info", "learning_path", "prerequisites", "relearn_path", "search_topic"], "도구 10개");
const lpTool = tools.find((t) => t.name === "learning_path");
ok(lpTool.inputSchema.required.join() === "scores" && "check_depth" in lpTool.inputSchema.properties && tools.every((t) => t.description), "learning_path 는 scores 만 필수");
const call = (name, args) => client.callTool({ name, arguments: args });
const body = (r) => JSON.parse(r.content[0].text);
eq(client.getServerVersion(), { name: "korea-learning-map", version: "0.4.0" }, "서버 버전");
eq(body(await call("graph_info", {})), { ...info, version: "0.4.0" }, "graph_info");
eq(body(await call("find_unit", { q: "전기 자기", grade: "중1~3" })).units[0].unit, "중1~3|과학|전기와 자기", "find_unit");
const d = body(await call("diagnose_scores", { scores: { "중1~3|과학|전기와 자기": 40, "없는 단원": 10 } }));
ok(["과학|중1~3|옴의 법칙", "과학|중1~3|전류"].every((x) => d.weak.some((r) => r.concept === x)) && d.unmatched[0].key === "없는 단원" && !d.ok.length, "diagnose_scores 약점·못 찾은 키");
const args = { scores: { "중1~3|과학|전기와 자기": 40 }, target: ["옴의 법칙"], check_depth: 0 };
const briefRes = await call("learning_path", args), fullRes = await call("learning_path", { ...args, detail: true });
const bp = body(briefRes), fp = body(fullRes);
eq([bp.steps.map((s) => s.concept.split("|").at(-1)), bp.total_cost, bp.targets[0].critical_chain.at(-1)], [["대전", "전류", "전압", "옴의 법칙"], 3.6, "과학|중1~3|옴의 법칙"], "learning_path 간략");
ok(!briefRes.isError && !("selfCheck" in bp.steps[0]) && !("edges" in bp) && bp.note.includes("detail=true"), "간략 응답에는 셀프 체크·간선이 없다");
ok(fp.steps.at(-1).selfCheck[0].q.endsWith("있나요?") && fp.edges.length >= 3 && briefRes.content[0].text.length * 2 < fullRes.content[0].text.length, "detail 은 더 길고 셀프 체크를 싣는다");
for (const [a, needle] of [[{ scores: { "중1~3|과학|전기와 자기": 140 } }, "0~100"], [{ scores: s40, bases: ["소문"] }, "bases"], [{ scores: s40, check_depth: 9 }, "check_depth"], [{ scores: { x: "50" } }, "scores"], [{ scores: s40, target: ["없는 목표쀍"] }, "목표를 찾지 못함"]]) {
  const r = await call("learning_path", a);
  ok(r.isError && r.content[0].text.includes(needle), `오류는 응답으로 돌아온다: ${needle}`);
}
ok((await call("find_unit", { q: "힘", grade: "대학" })).isError, "모르는 학년군");
eq(body(await call("learning_path", { scores: {} })).steps, [], "오류 뒤에도 서버가 살아 있다 · 빈 점수 = 빈 계획");
ok(body(await call("search_topic", { q: "광합성" })).total > 0, "v0.3 도구도 그대로");
await client.close();

console.log("PASS", { 검사: checks, 개념: N, 간선: info.edges, 가장_긴_사슬: info.longest_chain, 개념_없는_단원: empties, 옴의법칙_경로: bp.steps.length });
