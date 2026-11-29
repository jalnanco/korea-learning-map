# korea-learning-map

Every achievement standard in Korea's national K-12 curriculum (2022 revision, Ministry of Education Notice No. 2022-33), all 3,844 of them copied verbatim into open data, plus a local MCP server that lets an AI assistant look them up and answer from the original text.

[한국어](README.md)

The question it is built for: *what does everyone in Korea learn as "common knowledge", and if I want to relearn something, where do I start?* Today the repo has the verbatim source layer, the unit-to-unit and course-to-course links that the notice itself states, and a concept map across all subjects (3,107 concepts from grade 1 to grade 11–12, each with a self-check question). Design notes: [DESIGN.md](DESIGN.md) (Korean).

## What you can ask

With the MCP server attached, an assistant answers with the original standard and its source page. Abridged tool output:

**"I get lost on dividing fractions. Where should I go back to?"** → `concept_path("분수 나눗셈")`

```text
goal    G5–6 multiplying and dividing fractions (6수01-09 …)
step 1  G5–6 adding and subtracting fractions   [proposed] next step of fraction arithmetic
        G5–6 divisors and multiples             [proposed] reducing uses common divisors
step 2  G3–4 adding and subtracting fractions   [proposed] same denominator before different ones
        … more at depth 3 and below (down to G1–2 place value)
```

**"What comes before the middle-school unit on properties of gases?"** → `prerequisites("9과06-01")`

```text
prereq  G3–4 science "various gases"
  evidence: "Linked to grades 3–4 'objects and materials' and grades 7–9 'properties of gases'." (Notice, vol. 9)
```

**"I don't get Ohm's law. I already know circuits and static charge."** → `concept_path("옴의 법칙", known=["전기 회로","대전"])`. The path stops at what you already know.

Every edge carries a label:

| Label | Meaning | How it was made |
|---|---|---|
| `[원문]` source | The notice says so in a sentence | Regex over the notice text, no LLM |
| `[제안]` proposed | Not in the text; a concept-to-concept arrow | Proposed by Claude, then cross-examined by Gemini; the verdict and reason are kept in `data/kr/concept_proposals.json` |
| `[구조]` structure | Same row of the notice's content table, one grade band earlier | Rule-based candidate, kept only if the reviewer judged it valid |
| `[단원]` unit | A concept pair inside a unit link the notice states | Same as above |

`proposals=false` shows source edges only.

## Read it without an AI

- [Common core table of contents](docs/필수-공통.md): the 1,386 standards every student takes from grade 1 to grade 10, by grade band, subject and unit
- Concept maps for 17 subjects ([index](docs/README.md)): 3,107 concepts, prerequisite diagrams and self-checks per domain
- [Full map](docs/README.md): subject × grade band, with the original text, commentary and cross-grade links

All documents are in Korean, because the source is.

## What is in the repo

| Path | Contents |
|---|---|
| `data/kr/standards.json` | 3,844 standards: code, verbatim text, grade band, subject, course, unit, official commentary, teaching notes, volume and page |
| `data/kr/units.json` | 824 units (285 compulsory) and the standards in each |
| `data/kr/links.json` | 672 links between units (490) and courses (182), each with the sentence it came from; nothing is inferred |
| `data/kr/concepts.json` | 3,107 concepts, named exactly as in the notice's "content system" tables |
| `data/kr/concept_*.json` | Concept prerequisites: source, proposed, structure and unit edges, with review records (rejected ones too) |
| `data/kr/sources.json` | Download URLs and sha256 of the 21 official volumes |
| `mcp/` | stdio MCP server: `search_topic` · `get_topic` · `prerequisites` · `relearn_path` · `concept_path` · `common_sense` · `learning_path` · `diagnose_scores` · `find_unit` · `graph_info` |
| `pipeline/` | HWP/PDF → JSON extractors and the validation gate (no LLM) |
| `docs/` | Human-readable lists generated from the JSON |

## Use it from an MCP client

```bash
claude mcp add korea-learning-map -- npx -y korea-learning-map-mcp
```

Other clients (Claude Desktop, etc.):

```json
{ "mcpServers": { "korea-learning-map": { "command": "npx", "args": ["-y", "korea-learning-map-mcp"] } } }
```

It needs no network, server or API key, because the data ships inside the package.

## Rebuild from the official files

```bash
python3 pipeline/scan_ncic.py 2022 10003530 10003830 > corpus/ncic-2022-scan.tsv
# download corpus/pdf/<seq>.pdf and corpus/hwp/<seq>.hwp from the URLs in sources.json
python3 pipeline/extract_standards.py data/kr/sources.json corpus data/kr/standards.json > corpus/extract-report.json
python3 pipeline/extract_links.py data/kr corpus
python3 pipeline/check_v0.py data/kr/sources.json corpus data/kr/standards.json corpus/extract-report.json   # must PASS
python3 pipeline/build_docs.py data/kr docs
```

Text comes from the HWP body. The PDF is only used for page numbers and cross-checking, because its line breaks split Korean words and the original spacing cannot be recovered. The gate checks that every sentence appears verbatim in the same volume's PDF and that no standard code was missed. Typos in the notice's own codes are fixed in `pipeline/exceptions.json`; sentences are never edited.

## License

- Code: MIT ([LICENSE](LICENSE))
- Data: the curriculum notice is a public work under Article 24-2 of the Korean Copyright Act. Source: Ministry of Education, National Curriculum Information Center (NCIC). See [NOTICE.md](NOTICE.md).
- No share-alike (ODbL, CC BY-SA) or non-commercial material is mixed in. Textbook and teacher-guide text is not included.

## Contributing

Found a place where the data differs from the notice? Open an issue with the standard code, volume and page. Data is never edited by hand. The fix goes into the extractor or `exceptions.json`, and the data is rebuilt.
