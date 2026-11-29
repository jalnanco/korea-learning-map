// 진단 점수 → 최단 보강 학습 경로(v0.4). 엔진(engine.cjs)에 데이터를 물리고, 도구가 돌려줄 모양으로 다듬는다.
// 엔진 규칙: 기준 이상인 개념에서 끊고, 약점에서 선수 쪽으로 거슬러 올라가 꼭 필요한 개념만 선수 먼저 순서로.
import engine from "./engine.cjs";
import { read, standards } from "./search.js";

const { Graph, BASES, squash } = engine;
export { Graph, BASES };

// 처음 부를 때 한 번 만든다 — 간선에 순환이 있으면 CycleError(v0.3 도구는 그대로 돈다)
let live;
export const graph = () => (live ??= new Graph(
  read("concepts.json").concepts,
  [...read("concept_links.json").links, ...read("concept_proposals.json").proposals, ...read("concept_structure.json").links],
  read("units.json").units, standards));

const num = (x) => Math.floor(x * 100 + 0.5) / 100;

// 단원·개념 id 를 낱말로 — scores 키로 쓸 id 를 얻는다. 중1·중2·중3 개념은 grade '중1~3' 에 든다
export function findUnit(q, { grade, subject, limit = 10 } = {}, g = graph()) {
  const words = String(q).split(/\s+/).map(squash).filter(Boolean);
  if (!words.length) return { units: [], concepts: [] };
  const has = (id) => words.every((w) => squash(id).includes(w));
  const okg = (x) => !grade || x === grade || (grade === "중1~3" && String(x).startsWith("중"));
  const units = [...g.unitMeta].filter(([uid, u]) => has(uid) && okg(u.grade) && (!subject || uid.includes(subject) || subject === u.subject))
    .map(([uid]) => ({ unit: uid, standards: g.unitStds.get(uid).length, concepts: (g.unitConcepts.get(uid) || new Map()).size }));
  const concepts = g.concepts.map((c, i) => [c, i]).filter(([c]) => has(c.id) && okg(c.band) && (!subject || c.id.includes(subject)))
    .map(([c, i]) => ({ concept: c.id, units: g.conceptUnits[i] }));
  return { units: units.slice(0, limit), concepts: concepts.slice(0, limit), more: Math.max(0, units.length - limit) + Math.max(0, concepts.length - limit) };
}

export function diagnoseScores(scores, threshold = 70, g = graph()) {
  const dg = g.diagnose(scores, threshold);
  const rows = g.order.filter((i) => dg.score[i] !== null).map((i) => ({ concept: g.concepts[i].id, score: num(dg.score[i]), from: dg.src[i], status: dg.status[i] }));
  return {
    threshold, weak: rows.filter((r) => r.status === "weak"), ok: rows.filter((r) => r.status === "ok"),
    assumed_ok: dg.status.filter((s) => s === "assumed").length, unmatched: dg.unmatched,
    note: "단원 점수는 그 단원이 본 단원인 개념에만 준다 · 더 구체적인 키(개념 > 성취기준 > 단원)가 덮는다 · assumed_ok = 후속 개념 통과로 아는 것으로 본 미진단 선수 수",
  };
}

const NOTE = "steps = 선수 먼저 순서(위에서부터 공부) · status 약점 = 진단 점수가 기준 미만 · 확인 = 진단하지 않은 선수(selfCheck 물음에 「예」면 known 에 넣어 다시 부른다)"
  + " · cost = 본 단원 성취기준 수 × (100 − 점수)/100, 미진단 선수는 × 0.5 · cut = 기준 이상(또는 후속 통과로 추정)이라 거기서 멈춘 개념"
  + " · critical_chain = 비용 합이 가장 큰 선수 사슬 · rounds = 나란히 공부해도 필요한 최소 단계 수"
  + " · basis 원문 = 고시문 문장 · 제안/구조/단원 = 원문에 없는 연결(심사 통과분) — bases=['원문'] 으로 좁힐 수 있다";
const STEP_KEYS = ["n", "concept", "grade", "status", "target", "score", "cost", "layer", "via", "basis", "because"];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

// 토큰을 아끼는 기본 응답 — 이름·교과는 개념 id 에 들어 있고, 셀프 체크·본 단원·간선 목록은 detail=true 일 때만
const brief = (p) => ({
  ...pick(p, ["threshold", "check_depth", "bases", "diagnosis", "total_steps", "truncated", "total_cost", "rounds", "beyond", "cut_count"]),
  targets: p.targets.map((t) => pick(t, ["concept", "score", "steps", "closure_cost", "done_at", "critical_chain", "in_view"])),
  already_ok: p.already_ok.map((t) => t.concept),
  steps: p.steps.map((s) => pick(s, STEP_KEYS)),
  cut: p.cut.map((c) => pick(c, ["concept", "score", "assumed"])),
  note: p.note + " · 셀프 체크 물음·본 단원·간선 목록은 detail=true",
});

export function learningPath(scores, { detail = false, ...opt } = {}, g = graph()) {
  const p = g.plan(scores, opt);
  p.note = NOTE + (p.beyond.count ? ` · 미진단 선수 ${p.beyond.count}개는 check_depth 밖이라 펼치지 않았다` : "");
  return detail ? p : brief(p);
}

export function graphInfo(g = graph()) {
  const per = BASES.map(() => 0), depth = new Array(g.concepts.length).fill(0);
  let longest = 0;
  for (const i of g.order) {
    for (const [p, rank] of g.pre[i]) { per[rank]++; depth[i] = Math.max(depth[i], depth[p]); }
    longest = Math.max(longest, ++depth[i]);
  }
  return {
    concepts: g.concepts.length, edges: g.edgeCount, edges_by_basis: Object.fromEntries(BASES.map((b, r) => [b, per[r]])),
    units: g.unitStds.size, standards: g.stdText.size, acyclic: true, dropped: g.dropped,
    roots: g.pre.filter((l) => !l.length).length, longest_chain: longest, bases: BASES,
  };
}
