# korea-learning-map — 구조 / Architecture

원문층은 LLM 없이 정규식으로 뽑고, 관문(check_v0)을 통과해야 다음 단계로 간다. 개념 간선 중 「제안」만 LLM 이 만들고, 반박 심사 기록이 같이 남는다.

```mermaid
flowchart LR
  subgraph SRC["원문 Source (NCIC)"]
    HWP["고시문 HWP<br/>21개 별책"]
    PDF["고시문 PDF<br/>쪽 번호·대조용"]
  end

  subgraph L0["원문층 Source layer — LLM 없음"]
    EX["extract_standards.py<br/>extract_links.py"]
    GATE{"check_v0.py<br/>문장이 PDF 에 그대로 있나<br/>코드 누락 0"}
    STD[("standards.json 3,844<br/>units.json 824<br/>links.json 672")]
  end

  subgraph L1["개념층 Concept layer"]
    CON["extract_concepts.py<br/>내용 체계 표 → 개념 3,107"]
    RULE["규칙 간선<br/>[원문] [구조] [단원]"]
    PROP["[제안] 간선<br/>Claude 제안"]
    REV{"Gemini 반박 심사<br/>타당만 채택"}
    CJ[("concepts.json<br/>concept_links · proposals · structure")]
  end

  HWP --> EX
  PDF -.대조.-> GATE
  EX --> GATE
  GATE -- PASS --> STD
  STD --> CON --> RULE
  CON --> PROP --> REV
  RULE --> REV
  REV -- 채택·기각 기록 --> CJ

  STD --> DOCS["build_docs.py → docs/*.md"]
  CJ --> DOCS

  STD --> PKG["mcp/ prepack<br/>JSON 복사 → npm"]
  CJ --> PKG
  PKG --> MCP["stdio MCP 서버<br/>search_topic · get_topic · prerequisites<br/>relearn_path · concept_path · common_sense<br/>learning_path · diagnose_scores · find_unit · graph_info"]
  MCP --> AI["Claude Code · Claude Desktop<br/>다른 MCP 클라이언트"]
```

## MCP 질의 한 번 / One query

```mermaid
sequenceDiagram
  participant U as 사용자 User
  participant A as AI 클라이언트
  participant M as korea-learning-map-mcp
  participant D as 내장 JSON
  U->>A: 옴의 법칙이 이해가 안 돼. 전기 회로는 알아.
  A->>M: concept_path("옴의 법칙", known=["전기 회로"])
  M->>D: 개념 찾기 → 선수 간선 거꾸로 따라가기
  D-->>M: 간선마다 [원문]/[제안]/[구조]/[단원] + 근거
  M-->>A: 단계별 경로 + 셀프 체크 물음 (known 에서 멈춤)
  A-->>U: 원문 성취기준·별책 쪽수와 함께 답
```
