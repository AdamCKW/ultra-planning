# Evidence cohort

This cohort measures evidence-based question answering outside debugging. It prepares 40 tasks for the later evidence run and makes no model requests.

## Prepare the tasks

Run from the repository root:

```sh
node --import tsx eval/evidence/prepare.ts
```

The default output is `tmp/evidence-cohort/`. The task JSONL and `corpus.json` stay in this ignored local directory; downloaded benchmark files and the HoVer Wikipedia database stay under its `cache/` directory and must not be committed.

Preparation selects 10 answerable and 10 unanswerable questions from the MuSiQue-Full dev split, then five HoVer claims from each 3-hop/4-hop and Supported/Not-Supported stratum. Selection is deterministic by SHA-256 order. Every supplied paragraph has a stable ID in the prompt. HoVer prompts include every gold document and six distractor documents drawn deterministically from other 3/4-hop HoVer dev claims.

MuSiQue unanswerable rows use `INSUFFICIENT EVIDENCE` as the expected answer and retain the dataset's supporting-paragraph annotations. The HoVer answer is the source label. The manifest records selected source task IDs, source revisions, source hashes, attribution, licenses, grader hash, and generated task hash.

## Sources

| Artifact              | Pinned source                                                                                                                                                                                                                                                                              | License and attribution                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MuSiQue-Full dev      | [dataset mirror](https://huggingface.co/datasets/voidful/MuSiQue/tree/a7d9f9adf6191604fc67cde318ee1a86fcf7babc), commit `a7d9f9adf6191604fc67cde318ee1a86fcf7babc`; original repository [revision](https://github.com/StonyBrookNLP/musique/tree/922ac98f19a201998dbdae6d7f2887a5258dbdeb) | CC BY 4.0. Trivedi et al., Stony Brook NLP.                                                                                                                                      |
| HoVer dev annotations | [official repository](https://github.com/hover-nlp/hover/tree/39b84697f196308f398a251a7aea9b82ae0f0562), commit `39b84697f196308f398a251a7aea9b82ae0f0562`                                                                                                                                 | CC BY-SA 4.0. Jiang et al., UNC Chapel Hill and Verisk Analytics.                                                                                                                |
| HoVer article text    | [HoVer's processed Wikipedia database](https://nlp.cs.unc.edu/data/hover/wiki_wo_links.db), pinned by its ETag, last-modified time, and byte length; SHA-256 is computed and recorded in `corpus.json`                                                                                     | CC BY-SA 4.0. Wikipedia contributors, processed by the HotpotQA team. The snapshot is from the [2017-10-01 English Wikipedia dump](https://hotpotqa.github.io/wiki-readme.html). |

The two benchmark JSON files are checked against fixed SHA-256 values. The HoVer database is 2.16 GB. Its HTTP revision metadata is checked before download, its bytes are streamed to disk and hashed, and re-preparation in the same output directory must match the prior manifest's hash.

## Grade and report

The model returns JSON with either `{"answer":"...","support":["paragraph ID", ...]}` or `{"label":"SUPPORTED or NOT_SUPPORTED","support":["paragraph ID", ...]}`. `evidence-support-v1` passes only when the normalized answer or label matches and every gold paragraph ID is cited. Extra citations do not change that pass rule; they lower support precision.

Create the result files in the later run, then report them with:

```sh
node --import tsx eval/evidence/report.ts \
  --tasks tmp/evidence-cohort/tasks.jsonl \
  --results tmp/evidence-cohort/available.results.jsonl \
  --results tmp/evidence-cohort/prompted.results.jsonl \
  --output tmp/evidence-cohort/comparison.json
```

The report separates model slots and the three run arms: `no-mcp`, `ultrathinking`, and `ultrathinking-prompted`. Prompted-use results use phase `hint`. It reports answer-only accuracy, micro support precision and recall, investigation call rate, and input, output, and total tokens. Token sums include only trials with complete per-step input and output usage; incomplete trials are counted separately.
