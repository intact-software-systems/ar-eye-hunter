---
name: rallar-code-writing
description: Applies the repository coding standard to all human-authored code, including TypeScript type organization. TypeScript-specific rules also apply to TypeScript surfaces. Use when writing, generating, refactoring, or reviewing any Rallar code.
---

# Rallar Code Writing

## Start Here

For every task that matches this skill, before inspecting implementation code
or making coding decisions, read this skill and
`references/repo-code-style.md` completely. Select and announce the other
immediately applicable skills before continuing. Skill descriptions are routing
metadata, not a substitute for the skill body. Do not load unrelated skills
merely to complete the preflight. If inspection later introduces a new domain
or technical surface, load its applicable skill before deciding that part of
the change.

Code is written first for human developers. Correctness, safety, security,
compatibility, and required performance remain mandatory; within those
constraints, choose the shape a human can locate, trace, understand, and
modify most directly.

A mechanically compliant change is not acceptable when it adds indirection,
hides a decision, fragments one dataflow, weakens names, or makes ownership
less obvious. Resolve a detailed-rule tradeoff through the direct
owner-to-result path and use only the escalation conditions below.

Functional core, explicit imperative shell, named functional composition where
it makes failure flow clearer. A callable collection is not itself an indirection
violation: runtime-owned callbacks, declarative strategies, lifecycle hooks,
middleware, plugins, and cleanup steps may be the truthful model. If
classification is uncertain, report it; do not mechanically refactor it. The
canonical standard defines the fixed-inventory decision test.

Production code is the primary design artifact; tests are secondary evidence.
Tests protect independently stated observable behavior, public contracts, safety
and correctness invariants, and approved architecture boundaries. Classify a
failing test as a production regression or obsolete test coupling before changing
production. Never restore inferior production structure merely to make a coupled
test pass. Apply the canonical standard's cognitive-indirection and
affected-surface legacy-closure rules to every changed production path.

The first principle, construction and callback rules, responsibility boundaries,
explicit dataflow, and testability doctrine apply to all human-authored code.
Always read `references/repo-code-style.md` completely before writing,
refactoring, generating, or reviewing code. It is the authoritative repo-wide
coding standard; local guidance may tighten it but may not relax it.

TypeScript changes must also follow every TypeScript-specific rule in
`references/repo-code-style.md`.

## Maintenance stewardship

Use touched-file standards closure for every change. Implement the requested
behavior while resolving pre-existing and new noncompliance throughout each
touched file. When remediation changes a support file, that file enters the
closure recursively. Independent untouched code remains outside the closure;
do not turn propagation into repository-wide cleanup. Checker tolerance is not
authority to retain touched-file noncompliance and does not define touched-file
standards closure.

During touched-file standards closure, actively remove affected legacy code when no
independent requirement or verified consumer requires it. Do not retain affected legacy solely
because it pre-existed, a coupled test protects it, or removal was not named in the request. Keep
independent untouched legacy outside closure. If removal would change a public API, persisted
format, protocol, migration contract, or verified consumer behavior, treat it as a compatibility or
migration decision; minimize it to a thin named boundary and require explicit maintainer approval
and a registry entry for continued retention.

When giving a next-action decision before edits, and again in the final
handoff, state all three closure facts explicitly:

- every changed human-authored file is reviewed and remediated in full;
- every support file modified by that remediation enters closure recursively
  until closure; and
- independent untouched code remains outside closure.

The `touched-file standards closure` label alone, an extraction label, or a
consolidation label is not a substitute for those explicit statements.

Before edits, state that the requested behavior remains the intended outcome
and name two distinct planned validations: a direct test that exercises that
behavior, and a concrete validation of the affected application or package,
such as its build or typecheck. In the final handoff, report each result as
passed, failed, or skipped. Remediation may sequence the work, but it must not
replace or indefinitely defer the requested behavior.

Escalate only for a genuine exception for a remaining real standards violation,
a public compatibility or migration decision, an unresolved correctness or
safety conflict, or a failed post-consolidation navigation probe. Do not
escalate for pre-existing debt, deadline pressure, diff size, cleanup volume,
ownership recovery, package boundaries, substantial remediation, or
reprioritization alone. Do not request permission merely to leave old findings
in a touched file.

Only a navigation probe that fails after one autonomous coherent consolidation
of the changed capability qualifies as the fourth escalation. Failures
involving pre-work repository state, stale or unrelated governance state, and
checker or resource failures must be classified
and reported as validation or environment evidence. They do not justify seeking
permission, retaining a real standards violation, or deferring safe in-scope
implementation unless their concrete consequence is already one of the four
escalation conditions.

If consolidation must run first, it is the sole active slice. Keep the
requested behavior named as the next outcome during consolidation; when the
post-consolidation navigation check passes, make it the immediately following
active slice.

**REQUIRED SUB-SKILL:** Use `organizing-repository-structure` for repository shape decisions.

**REQUIRED SUB-SKILL:** Use `adaptive-plan-execution` for written or multi-slice code work.

When TypeScript work creates, changes, reviews, or refactors named types — APIs,
interfaces, DTOs, type aliases, namespaces, classes with associated types, or
public type surfaces — also read `references/typescript-type-organization.md`
completely. It is authoritative for canonical type naming, alias discipline,
qualification, and type-only class namespaces.

For authoritative database or realtime service mutations, also read
`references/convergent-service-writing.md` completely. Its repository path is
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.

Inspect nearby code, tests, and relevant `examples/**` before choosing a shape.
Existing implementation is useful context but is not precedent when it violates
the standard.

Useful first searches:

```bash
rg -n "export function|export const|export interface|export type|export class|createRallar|Readonly<|GroupRef|StateSync|RallarAi" apps packages
rg --files apps packages examples scripts
```

## Evidence And Reproduce-First

For a reported or suspected defect, prove the defect before changing production
code:

1. Write a failing test at the lowest stable owned boundary that reproduces the
   bug, and run it to observe the failure.
2. Fix at the boundary that owns the defect. Do not paper over it one level up.
3. A static-analysis theory is a hypothesis, not evidence. Make no production
   change for a suspected bug without a reproducing test or another recorded
   proof (log, reproduction, receipt) that the defect exists.

This is reproduce-first for defects. New behavior keeps the standard's design
authority — production code is the primary design artifact and tests are
secondary evidence — so a new feature does not require a red test before the
design exists; it requires behavior tests for the changed behavior (Workflow
step 10).

## Workflow

1. Identify the owning domain and side-effect boundary.
2. Sketch construction order and the representative dataflow before changing
   the shape. Make each dependency available before its consumer is constructed.
3. Trace input, defaults, decisions, reads, computation, writes, and failures.
   Preserve one semantic name for each value until an explicit translation
   creates a genuinely different value.
4. Classify every callback as a genuine deferred boundary or removable control
   indirection. Keep lifecycle, event, retry, transaction, and protocol callbacks
   visible; move business workflows into direct named operations.
5. Inspect factories and extracted helpers for dependency cycles, late binding,
   pass-through layers, renamed inputs, and important decisions buried below
   callback or helper chains.
6. Reuse a well-named existing implementation when it has the same semantics.
7. Keep one canonical implementation of domain behavior. Adapters translate;
   they do not reimplement.
8. Keep defaults and policy decisions high in the call stack.
9. Prefer required contracts and explicit value flow.
10. Add or update behavior tests for changed behavior.
11. Trace one representative input from the public entry point to its result,
    including callback invocation count and timing, before considering the shape
    complete.
12. Use the `rallar-testing` skill to select focused checks, type-checks, and any
    broader consumer validation.

For every materially different callback, transaction, retry, protocol, or
lifecycle family, produce a family-level code-derived trace as two distinct
timelines:

The two timelines separate registration from invocation.

1. A construction and registration timeline names each required or captured
   dependency's creation and owner, the callback registration point, the first
   point at which it can be invoked, and proves every required dependency exists
   before that point.
2. A runtime invocation timeline names:

- the external or protocol entry;
- callback registration owner and registration time;
- runtime invoker and callback invocation count or retry rule;
- representation translation and read, compute, validate, and write owners;
- transaction and retry owner and the first conditional guard;
- receipt, event, exact durable result, and final outbox writes;
- commit-return point and private after-commit data;
- after-commit effects, early exits, failures, and cleanup; and
- final caller-visible result and canonical versus compatibility paths.

Variants that share one control-flow family use one trace plus an explicit
variant inventory. A plan, file inventory, source-text assertion, or passing
checker does not substitute for following production symbols.

## Decision Record

A decision id in code or tests, such as `D515`, names an entry in
`docs/decisions/` (for ALM, the index `docs/decisions/alm.md` and the entries
in `docs/decisions/alm/`; find one with `grep -rn '^### D515$' docs/decisions/`).
Read the entry and its status before changing code that cites it, and cite the
entry when explaining why the code is as it is. A short id `D1` to `D16` may
belong to another list; the ALM index's "Other numberings in the code" maps it. A new architecture, contract or
design ruling becomes a new entry with the next id; an earlier entry is never
renumbered or rewritten, only its status updated. `docs/decisions/README.md`
states the format and the rule.

## Authoritative Database Mutations

- Follow the complete doctrine in `references/convergent-service-writing.md`.
- AppInbox is mandatory for incoming database mutations and owns the transaction
  and retry boundary. The only other path is the transport admission path: an
  ALM transport store that `docs/app-inbox-direct-write-registry.md` holds as
  `approved`, under the requirements of "The transport admission path" in
  `references/convergent-service-writing.md`.
- A write outside AppInbox is never implied; follow "Writes outside AppInbox" in
  `references/convergent-service-writing.md` before proposing one.
- Keep `read -> compute -> validate -> write(transaction, computed)` visible.
  `compute` and `validate` are pure; `compute` produces persistence-ready data.
  Do not add a post-compute preparation phase. Do not add another mutation phase
  without explicit human approval.
- A write executes the validated computed value. Only refine it from actual
  database-returned facts under the closed grammar in
  `references/repo-code-style.md`; use
  `references/convergent-service-writing.md` only for its service-composition,
  AppInbox, retry, and specialized ResourceInbox deltas.
- One queue delivery performs one mutation attempt. A conflict exits to outer
  QueueBox redelivery, which starts again from `read` with fresh data. Never add
  an inner retry loop in a handler or persistence helper.
- Apply the authoritative repository standard's closed transaction grammar.
  Classify policy from the resolved transaction owner, never from a file path
  or helper name. Apply the exact `specialized-resource-inbox` delta only as
  defined in `references/convergent-service-writing.md`; all other authored
  writes use the strict rule.
- Prefer a functional core with an explicitly owned stateful shell. Model domain
  decisions and conditional-write outcomes as separate typed values.
- Authoritative persisted and shared contracts use mandatory fields by default.
  Sparse construction inputs remain separate from complete outputs.
- A compatibility fallback requires explicit human approval and a documented
  lifetime; nearby legacy behavior is not precedent.

## Shape Decision

- Use a pure function for validation, translation, calculation, routing
  decisions, key building, and policy checks.
- Use a factory returning a plain interface only for narrow, explicitly owned
  in-memory state exposed through clear `get` and `set` operations.
- Use a class when the code explicitly owns lifecycle, cache state,
  subscriptions, persistence, connection state, or long-lived coordination.
- Keep a functional core and make every stateful shell narrow, explicitly owned,
  and injectable. Do not introduce hidden global
  state because nearby legacy code has it.

## AI-Generated Code Safety Checklist

- No untested behavior changes.
- No new abstraction without real duplication or complexity reduction.
- No broad public export unless it is intentionally part of the package API.
- No hidden clock, randomness, network, storage, repository, config, or
  environment dependency.
- No clever code where named helpers or explicit branches would be easier to review.
- No construction cycle hidden by a definite-assignment assertion, setter,
  mutable closure, supplier, service locator, global, or test-only wiring path.
- No callback used only to move a business workflow deeper in the call stack.
- The fail-closed rule is that mutable values do not escape a transaction
  callback unless the callback contract proves invocation count, retry
  behavior, commit semantics, failure behavior, and why mutation is safe.
  Prefer an immutable callback result that visibly separates the durable result
  from private after-commit data.
- No generic `input`, `options`, or `context` renaming that obscures which value
  is flowing through the operation.
- No pass-through factory, wrapper, or facade without a real ownership,
  lifecycle, translation, policy, or protocol boundary.
- No parallel implementations of the same algorithm.
- No business-named class around a generic mechanism (gate, limiter, backoff,
  timer seam, repeating sweep, flush, single-flight, bounded buffer): the
  mechanism is a `packages/shared` primitive with its own tests, and the domain
  class composes it.
- No app-local duplicate of behavior that already belongs in `packages/**`.
- No unconditional authoritative upsert after a read-derived decision.
- No lock-based concurrency test where a conflict, rebase, retry exhaustion,
  and final-convergence test is required.
- No compatibility fallback unless the human explicitly approved its purpose and
  lifetime.

## Validation

Use `rallar-testing` to select the focused tests, type-checks, and high-risk
proofs for the touched surface. Run
`npm run check:repo-style` and review warnings in changed production files. For
output that reaches the display cap, rerun with `--root` set to the smallest
directory containing changed production files. For public API or cross-runtime
changes, check both browser and server consumers. Write the command catalog
only as the AI Handoff Contract in `AGENTS.md` describes. For written or multi-slice work,
`adaptive-plan-execution` owns working-plan and proportional-validation judgment.

When authoritative mutation control flow changes, also run
`npm run check:repo-style:navigation-details` with the smallest useful repeated
`--root` scope and perform the manual 5/5 cold probe from the concrete
registration. The detailed report remains observational, while the changed-range
gate rejects new or worsened high-confidence registration-indirection and
unnamed-deferred-edge findings. Legitimate and unknown/manual classifications do
not block. Analyzer execution failure and a failed post-consolidation cold probe
are real validation failures.

For every construction-detail warning in changed production code, record its
path, rule, and symbol plus one human disposition: resolved throughout the
touched file or demonstrated false positive. The review rule is that silence or
a warning-only exit code is not a disposition. This review does not make every
optional warning globally blocking; touched-file standards closure remains the
completion rule.

## Affected Production Legacy

For written work that affects production, require a legacy baseline and exit criteria, a legacy
impact judgment for each capability slice, and a final complete code and legacy review. The
working plan owns when that review runs; this skill owns the code judgment. Trace every
changed production path from canonical entry to result and classify affected legacy as `removed`,
`minimized-boundary`, `resolved`, or `retained`. Unclassified affected legacy blocks code
completion. A retained item requires explicit authorized-maintainer approval and a durable registry
entry containing its path, symbol, purpose, consumer, unsafe-removal reason, minimization, owner,
tests, and review/removal condition. An issue or agent judgment does not replace that approval.
