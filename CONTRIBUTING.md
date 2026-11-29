# 기여 안내 / Contributing

## 원문과 다른 곳을 찾았을 때 / Data differs from the notice
이슈에 세 가지를 적어 주세요. / Open an issue with:
1. 성취기준 코드 / standard code (예 `9과06-01`)
2. 고시 별책 번호 / volume (예 `[별책 9]`)
3. 쪽 / page

데이터 JSON 은 손으로 고치지 않습니다. 추출기(`pipeline/`)나 `pipeline/exceptions.json` 을 고치고 다시 만듭니다. 원문 문장은 고치지 않고, 고시문 코드 오기만 `exceptions.json` 에서 보정합니다.
Data files are never edited by hand: fix the extractor or `exceptions.json`, then rebuild. Sentences are never changed.

## 코드 / Code
- `python3 pipeline/check_v0.py …` 가 PASS 여야 합니다(README 「다시 만들기」). / The gate must PASS.
- MCP 서버: `cd mcp && npm test`.
- 교과서·해설서 문장, share-alike(ODbL·CC BY-SA)·비영리(NC) 자료는 넣지 않습니다. / No textbook text, no share-alike or NC data.

## [제안] 간선 / Proposed edges
「이 선수관계는 틀렸다」도 이슈로 받습니다. 두 개념 id 와 이유를 적어 주세요. 판정 기록은 `data/kr/concept_proposals.json` 에 남습니다.
