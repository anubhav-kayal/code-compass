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
| Interviews (day 30) | Interviewees who describe a recurring structural review pain | ≥ 5 of 10 |
| Interviews (day 30) | "I would install this on a real repo" after seeing their own diff output | ≥ 5 of 10 |
| Private alpha | Comments rated useful / wrong | ≥ 60% / ≤ 10% |
| Private alpha | Teams still running after 3 weeks | ≥ 70% |
| v0.1 + 90 days | Repos with the Action (public code search) | ≥ 100 |
| v0.1 + 90 days | 30-day retention of those repos | ≥ 60% |
| v0.1 + 90 days | False-positive reports per 100 comments | ≤ 5 |
| v0.1 + 90 days | External contributors with merged PRs | ≥ 5 |
| v1.0 | Active external maintainers (≥ 1 merged PR per month) | ≥ 3 |

Stars and downloads are tracked but never used as goals (14 §6).

## 3. Decision gates and kill criteria

```mermaid
flowchart LR
  I["Day 30<br/>interviews"] -->|"≥5/10 recurring pain"| B[Build Phase 2]
  I -->|"<3/10"| P1["Pivot: Python-only or<br/>check-only (rules CI)"]
  B --> AL["Alpha exit"]
  AL -->|"≥60% useful"| L[Launch v0.1]
  AL -->|"40–60%"| T["Tune noise 3 more weeks<br/>(one retry)"]
  AL -->|"<40%"| P2["Reconsider: hotspots/report<br/>as primary, or stop"]
  T --> AL
  L --> R["v0.1 + 90 days"]
  R -->|"≥60% retention"| V[Invest toward v1.0]
  R -->|"<30% retention"| P3["Investigate churn reasons<br/>before more features"]
```

## 4. Interview guide (CC-008)

**Recruit:**
- developers and tech leads on JS/TS + Python repos with 3–50 contributors;
- OSS maintainers of mid-size projects;
- at least 3 people whose teams already use dependency-cruiser, import-linter or Nx boundaries.

**Format:** 30 minutes on a call, recorded only with consent. Notes go into a shared synthesis table.
Never pitch first.

1. Tell me about the last time a pull request made the codebase harder to work with structurally. How did
   you find out?
2. During review, how do you notice new dependencies between parts of the code? What do you look at?
3. Do you have written rules about what may import what? Where do they live, and how are they enforced?
4. *(If they use dependency-cruiser, import-linter or similar)* What made you set it up? What annoys you?
   Have you turned any of it off?
5. How do you decide which tests to run for a change? Has that failed you?
6. *(Show their own repo's `check` output, run locally by them or on a public repo they maintain)* Which of
   this is new to you? Is anything wrong?
7. *(Show a `diff` comment from one of their recent PRs)* Would you want this on every PR? What would make
   you turn it off?
8. Would any of this need to run without sending code anywhere? Who would need to approve installing it?

**Synthesis fields:** role · repo size and languages · current tools · pain recurrence (never/rare/
monthly/weekly) · reaction to the comment (ignore/interesting/would install) · noise tolerance · blockers.

## 5. Definition of done for this planning package

- [x] 18 planning documents plus the UI plan, each with verified/measured/hypothesis/recommendation labels.
- [x] Every [Measured] number traces to `evidence/`.
- [x] No application source modified (all commits touch `docs/planning/**` only).
- [ ] Decision D-1 confirmed by you, or changed.
