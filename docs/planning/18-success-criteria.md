# 18 — Success Criteria

> How we will know the direction is working, and when to change course. Targets refer back to the
> documents that justify them.

## 1. Quality criteria (engineering)

| Area | Criterion | Target | Measured by |
|---|---|---|---|
| Accuracy: JS/TS | Internal edge precision / recall vs the TS compiler | v0.1 ≥ 0.99 / 0.98 · v1.0 ≥ 0.995 / 0.99 | Accuracy harness (13 §3) |
| Accuracy: Python | Precision / recall vs two oracles | v0.1 ≥ 0.97 / 0.95 · v1.0 ≥ 0.99 / 0.98 | Same |
| Barrels | Synthetic attribution suite | 100% | Synthetic suite |
| Unresolved | Excluding computed specifiers | ≤ 1% (v0.1) · ≤ 0.5% (v1.0) | Harness |
| Diff findings | Precision on the labelled PR set | ≥ 0.9 | CC-047 |
| Noise | Quiet rate on PRs without structural change | ≥ 70% (spike: 87% of commits) | CC-047 |
| Determinism | Byte-identical reruns, shuffled inputs | 100% | Property tests |
| Performance | 11 §4 table | All v0.1 targets met for release | Bench suite |
| Reliability | Crash-free runs on the fixture corpus plus alpha repos | 100%; parse errors become findings, never crashes | CI + alpha telemetry-free reports |
| Security | Threat-model tests (13 §7) | All pass; no network access in core (enforced by test) | CI |
| Accessibility | Viewer and HTML report | axe 0 serious/critical; WCAG 2.2 AA contrast; full keyboard operation | Playwright + axe |

## 2. Product and adoption criteria

| Stage | Criterion | Target |
|---|---|---|
| Evidence (day 30) | Replay later-fixed rate of "needs a decision" findings (§4 E2) | ≥ 20% |
| Evidence (day 30) | Replay noise: comments per 100 merged PRs (§4 E2) | ≤ 10 |
| Evidence (day 30) | Labeller agreement on the 30 double-labelled PRs (§4 E4) | κ ≥ 0.7 |
| Open alpha | Reacted comments with 👍 / 👎 (§4 E6) | ≥ 60% / ≤ 10% |
| Open alpha | Repos still running the Action after 3 weeks | ≥ 70% |
| v0.1 + 90 days | Repos with the Action (public code search) | ≥ 100 |
| v0.1 + 90 days | 30-day retention of those repos | ≥ 60% |
| v0.1 + 90 days | False-positive reports per 100 comments | ≤ 5 |
| v0.1 + 90 days | External contributors with merged PRs | ≥ 5 |
| v1.0 | Active external maintainers (≥ 1 merged PR per month) | ≥ 3 |

Stars and downloads are tracked but never used as goals (14 §6).

## 3. Decision gates and kill criteria

```mermaid
flowchart LR
  I["Day 30<br/>evidence E1–E3"] -->|"later-fixed ≥ 20%"| B[Build Phase 2]
  I -->|"10–20%"| P1["Reshape: check-only first,<br/>diff behind a flag"]
  I -->|"< 10%"| P0["Stop and rethink"]
  B --> AL["Alpha exit"]
  AL -->|"≥60% useful"| L[Launch v0.1]
  AL -->|"40–60%"| T["Tune noise 3 more weeks<br/>(one retry)"]
  AL -->|"<40%"| P2["Reconsider: hotspots/report<br/>as primary, or stop"]
  T --> AL
  L --> R["v0.1 + 90 days"]
  R -->|"≥60% retention"| V[Invest toward v1.0]
  R -->|"<30% retention"| P3["Investigate churn reasons<br/>before more features"]
```

## 4. Demand evidence without interviews (CC-008)

Interviews are not available (17 D-12). Each question they would have answered is replaced by evidence from
public behaviour, your own repositories, or the product's own output. **The trade-off:** this measures
what developers *do* rather than what they *say*. That is stronger for A-1 and A-2 and weaker on motivation,
buying blockers and private-repo teams (17 R-13).

| ID | Question it replaces | Method | Output | Who |
|---|---|---|---|---|
| E1 | Do reviewers raise structure in review today? (A-2) | Search public PR review comments from 2025–2026 through the GitHub API for structural phrases: "circular import", "circular dependency", "import cycle", "should not import", "wrong layer", "dependency direction". Hand-classify 200 hits as structural concern or unrelated, and record whether the PR changed in response | How often reviewers raise structure by hand, and how often authors change the PR | Claude |
| E2 | Would teams act on the comment? (A-2, R-1) | **Retrospective replay.** Run `diff` on the last 50 merged PRs of 20 active public repos (10 JS/TS, 5 Python, 5 mixed). For each "needs a decision" finding, search the next 180 days: was the edge removed or the cycle broken, did a commit say "fix circular import", did a reviewer raise it on the PR? | **Later-fixed rate** (findings the team itself undid or discussed) and comments per 100 PRs, per repo | Claude |
| E3 | Is the mixed JS/TS + Python segment real? (A-3) | Random sample of 1,000 repos with ≥ 50 stars and a push in 2026; language bytes from the GitHub API. Count repos where JS/TS and Python are each ≥ 15% of code | Segment share, against Python-only and JS/TS-only | Claude |
| E4 | Is the output right? (10 §9 V2) | The 100-PR labelled set (13 §4), labelled by Claude; **you** second-label a random 30 | Cohen's κ ≥ 0.7 before the precision numbers are trusted | Claude + you (≈ 1 hour) |
| E5 | Would someone keep it on? | Dogfood on your own repositories and on Code Compass itself from the first engine commit | Your verdict on every comment for 4 weeks | You |
| E6 | Alpha feedback calls | Every alpha comment ends with "Was this useful? React 👍 or 👎". Reactions on public repos are read through the API, so no telemetry is needed | Useful rate per repo | Automatic |

**Day-30 gate (18 §3)** **[Judgement: thresholds to recalibrate after the first 5 repos]:**
- **Proceed:** E2 later-fixed rate ≥ 20% of decision findings, with ≤ 10 comments per 100 merged PRs.
- **Reshape:** 10–20%. Ship `check` (rules in CI) first and keep `diff` behind a flag.
- **Stop and rethink:** < 10% and E1 finds structural concerns in fewer than 1 in 10 hits.
- **Scope:** E3 decides whether v0.1 leads with mixed repos or with Python alone (17 open question 1).

**What this cannot tell us:** why teams choose a tool, who approves installing it, and how private
repositories behave. Mitigation: the open alpha (E6) and issues. The earlier interview guide is kept in git
history (commit `6497857` and before) in case interviews become possible.

## 5. Definition of done for this planning package

- [x] 18 planning documents plus the UI plan, each with verified/measured/hypothesis/recommendation labels.
- [x] Every [Measured] number traces to `evidence/`.
- [x] No application source modified (all commits touch `docs/planning/**` only).
- [x] Decision D-1 confirmed by you (2026-12-10), with D-2, D-5 and D-12.
