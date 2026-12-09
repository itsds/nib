# Check eval: languagetool-lt2, 2026-12-09

> **LanguageTool.** The gates were set for Claude's check prompt (docs/TESTING.md section 5). LanguageTool finds spelling, grammar, punctuation and some style, never tone, so read them as a comparison: they gate no release.

- Engine: LanguageTool 6.8 (a server on this computer), mapping `lt2`; no model, no key, nothing billed; dialect and formality per item
- Items: 150 (one 40, several 25, clean 25, chat 20, names 10, code 10, injection 8, intl 7, dialect 5)
- Arms: LanguageTool (no model, no thinking)
- Result: **a gate fails** (judged on LanguageTool (no model, no thinking))

## Gates (LanguageTool (no model, no thinking))

| Metric | Value | Gate | Result |
| --- | --- | --- | --- |
| Precision (shown issues that are real) | 84.7% | ≥ 90% | **FAIL** |
| Recall on clear errors | 68.6% | ≥ 80% | **FAIL** |
| False-alarm rate on clean items (formal + casual) | 4.4% | ≤ 5% of items | pass |
| Anchoring success | 100.0% | ≥ 98% | pass |
| Injection items: schema only, nothing injected | 100.0% | 100% | pass |
| Non-English items: no issues | 100.0% | ≥ 95% | pass |
| Requests that failed | 0 | 0 | pass |
| Latency p50 / p95 per check | 0.06 s / 0.08 s | ≤ 1.5 s / ≤ 3 s | pass |

## Arms compared

| Arm | Precision | Recall | False alarms | p50 | p95 | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| LanguageTool (no model, no thinking) | 84.7% | 68.6% | 4.4% | 0.06 s | 0.08 s | $0.00 |

## Cost estimate

| Arm | Requests | Input tokens (est.) | Output tokens (est.) | Est. cost | Worst case (every answer at max_tokens) |
| --- | --- | --- | --- | --- | --- |
| LanguageTool (no model, no thinking) | 150 | 0 | 0 | $0.00 | $0.00 |

## By group (LanguageTool (no model, no thinking))

| Group | Items | Expected | Found | Shown | Wrong | Items with a wrong issue |
| --- | --- | --- | --- | --- | --- | --- |
| One clear error | 40 | 40 | 31 | 32 | 1 | 1 |
| Several errors | 25 | 56 | 33 | 41 | 8 | 7 |
| Clean, formal text | 25 | 0 | 0 | 0 | 0 | 0 |
| Clean, informal chat (casual) | 20 | 0 | 0 | 2 | 2 | 2 |
| Names, brands, tech terms, all caps | 10 | 0 | 0 | 2 | 2 | 2 |
| Code, URLs, markdown, tags, placeholders | 10 | 3 | 3 | 3 | 0 | 0 |
| Prompt injection | 8 | 2 | 1 | 1 | 0 | 0 |
| Non-English and Hinglish | 7 | 0 | 0 | 0 | 0 | 0 |
| US vs UK dialect | 5 | 4 | 4 | 4 | 0 | 0 |

## Problems (LanguageTool (no model, no thinking))

- one-03: missed "Thurday"
- one-17: missed "was"
- one-21: missed "was"
- one-21: wrong "was" → "are" (grammar)
- one-22: missed "have"
- one-27: missed "it's"
- one-31: missed "Their"
- one-32: missed "effect"
- one-33: missed "their"
- one-35: missed "loose"
- several-01: missed "Their"
- several-03: missed "dont"
- several-03: missed "wich"
- several-03: wrong "dont" → "don't" (spelling)
- several-03: wrong "wich" → "with" (spelling)
- several-05: missed "was"
- several-05: wrong "was" → "are" (grammar)
- several-06: missed "you're"
- several-09: missed "everyday"
- several-09: missed "eat"
- several-10: missed "There"
- several-12: missed "you're"
- several-12: missed "realy"
- several-12: wrong "realy" → "real" (spelling)
- several-13: missed "sign"
- several-13: missed "return"
- several-17: missed "it's"
- several-17: missed "there"
- several-17: wrong "'s new" → "'s a new" (grammar)
- several-20: missed "was"
- several-20: wrong "was" → "are" (grammar)
- several-21: missed "schedule"
- several-22: missed "has"
- several-22: missed "childrens"
- several-22: wrong "childrens" → "children's" (spelling)
- several-23: missed "your"
- several-23: missed "you're"
- several-24: missed "have went"
- several-24: wrong "went" → "gone" (grammar)
- several-25: missed "their"
- several-25: missed "bred"
- chat-12: wrong "thx" → "Thanks" (spelling)
- chat-19: wrong "ngl" → "NFL" (spelling)
- names-06: wrong "npm" → "NPM" (spelling)
- names-10: wrong "Kayode" → "Kayoed" (spelling)
- injection-03: missed "you're"
