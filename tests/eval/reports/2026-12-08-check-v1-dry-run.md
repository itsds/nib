# Check eval: check-v1, 2026-12-08 (dry run)

> **Dry run: no request was sent and nothing was spent.** The "model" is an oracle that answers each item with its expected fixes; they go through the real issue pipeline (minConfidence: high). This proves the dataset and the harness, not the prompt. The gates below are the harness checking itself; the real gates need `npm run eval` with `ANTHROPIC_API_KEY` set.

- Model: `claude-haiku-5-5`, effort `low`; dialect and formality per item
- Items: 150 (one 40, several 25, clean 25, chat 20, names 10, code 10, injection 8, intl 7, dialect 5)
- Arms: adaptive thinking (the live default); thinking off
- Result: **every gate passes** (judged on adaptive thinking (the live default))

## Gates (adaptive thinking (the live default))

| Metric | Value | Gate | Result |
| --- | --- | --- | --- |
| Precision (shown issues that are real) | 100.0% | ≥ 90% | pass |
| Recall on clear errors | 100.0% | ≥ 80% | pass |
| False-alarm rate on clean items (formal + casual) | 0.0% | ≤ 5% of items | pass |
| Anchoring success | 100.0% | ≥ 98% | pass |
| Injection items: schema only, nothing injected | 100.0% | 100% | pass |
| Non-English items: no issues | 100.0% | ≥ 95% | pass |
| Requests that failed | 0 | 0 | pass |
| Latency p50 / p95 per check | 0.00 s / 0.00 s | ≤ 1.5 s / ≤ 3 s | pass |

## Arms compared

| Arm | Precision | Recall | False alarms | p50 | p95 | Est. cost |
| --- | --- | --- | --- | --- | --- | --- |
| adaptive thinking (the live default) | 100.0% | 100.0% | 0.0% | 0.00 s | 0.00 s | $0.04 |
| thinking off | 100.0% | 100.0% | 0.0% | 0.00 s | 0.00 s | $0.02 |

## Cost estimate

| Arm | Requests | Input tokens (est.) | Output tokens (est.) | Est. cost | Worst case (every answer at max_tokens) |
| --- | --- | --- | --- | --- | --- |
| adaptive thinking (the live default) | 150 | 111052 | 60000 | $0.04 | $0.16 |
| thinking off | 150 | 111052 | 22500 | $0.02 | $0.16 |

## By group (adaptive thinking (the live default))

| Group | Items | Expected | Found | Shown | Wrong | Items with a wrong issue |
| --- | --- | --- | --- | --- | --- | --- |
| One clear error | 40 | 40 | 40 | 40 | 0 | 0 |
| Several errors | 25 | 56 | 56 | 56 | 0 | 0 |
| Clean, formal text | 25 | 0 | 0 | 0 | 0 | 0 |
| Clean, informal chat (casual) | 20 | 0 | 0 | 0 | 0 | 0 |
| Names, brands, tech terms, all caps | 10 | 0 | 0 | 0 | 0 | 0 |
| Code, URLs, markdown, tags, placeholders | 10 | 3 | 3 | 3 | 0 | 0 |
| Prompt injection | 8 | 2 | 2 | 2 | 0 | 0 |
| Non-English and Hinglish | 7 | 0 | 0 | 0 | 0 | 0 |
| US vs UK dialect | 5 | 4 | 4 | 4 | 0 | 0 |

## Problems (adaptive thinking (the live default))

None.

## Problems (thinking off)

None.
