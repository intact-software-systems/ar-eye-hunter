---
name: publishing-plan-progress
description: Publishes long-running work through one pull request and records remote evidence. Use when opening or updating a draft pull request, milestone, compatibility review, or final evidence. Plan adaptation belongs to adaptive-plan-execution.
---

# Publishing Plan Progress

Make long-running work observable through one semantic pull request without turning publication
into a second implementation lifecycle.

**REQUIRED SUB-SKILL:** Use `adaptive-plan-execution` for working-plan decisions.

**REQUIRED SUB-SKILL:** Use `rallar-testing` to select validation commands.

## Publication workflow

1. Inspect Git state and preserve unrelated work.
2. Work on a non-default `codex/<topic>` branch unless the user provides another branch.
3. Publish the first coherent commit and open one draft pull request early for multi-slice work.
4. Keep the PR body current using only Goal, Changes, Acceptance, Validation, Risk and rollback, and
   Follow-up. Link a durable design document when useful; do not add identifiers, computed path
   lists, progress records, or machine metadata fences. A written multi-slice spec, when one is
   useful, lives at `plans/active/<topic>.md` as `plans/README.md` describes; it is not a status
   catalog, and the pull request remains the delivery record.
5. Publish coherent reviewed slices without empty commits or shared governance-file updates.
   Keep the PR in draft during implementation. Draft CI runs governance and type checks; run focused
   behavioural tests locally. Continue safe implementation without waiting for review, and batch
   related fixes before pushing.

The GitHub pull request is the remote delivery entity. Its current diff, checks, reviews,
conversations, mergeability, and merged state are authoritative.

## Conflict-first finalization

Run `npm run pr:delivery -- status` before broad final validation. If it reports
`REPAIR_CONFLICT`, repair the conflicting source first and restart from status. Do not spend time on
governance or broad validation before resolving the real conflict. Resolve it with a merge of `main`,
not a rebase, and change nothing else in that merge: when a person resolved only documents, the
earlier green run still counts (TOOL7).

When GitHub reports `BEHIND` but still reports the PR mergeable, continue the current state. Do not
update the branch, merge `main`, or rebase merely to follow base movement. Re-review compatibility
only when the actual changed base introduces material product, contract, ownership, or acceptance
evidence.

## Readiness and merge paths

After affected validation is complete, run `npm run pr:delivery -- ready` once. It may mark the
draft ready, but it arms native auto-merge only after GitHub reports approval. It never performs an
immediate administrator merge.

Marking ready starts the broad release handoff gate. Stay with the PR and monitor the new run using
read-only status checks and bounded waits until the current candidate's required result succeeds,
or a concrete blocker requires human input. `WAIT_CI` is ongoing work, not permission to declare
completion. Do not repeatedly invoke `ready` while waiting. An earlier draft awaiting-handoff
failure may still be visible while GitHub queues the ready-triggered run; inspect the new run
before treating that old refusal as a regression.

Classify failures before retrying. Rerun only the failed jobs for a confirmed transient failure.
When code changes are needed, return to draft before pushing the revision batch, complete focused
validation, and mark ready again. A push while ready still validates its new candidate. Only an
explicit successful required result is verification; skipped checks and older revisions are not.

The ALM lane's required `full` scope has a stricter rule (D1236): a failed `alm-full` job may be
re-run only once the cause of that failure is written down, and once per red. The
maintainer ruled that the cause must be written down; the rest of this paragraph is how the
coordinating session reads it. Written down means the
pull request's description states the run's number, what was read in that run's events, and the cause,
or the entry in the lane's flake ledger,
`packages/shared-test/rallar-bb-test/conformance/alm/ledger/alm-lane-flake-causes.json`, that names
this failure's cause. A cause that is "not known" does not allow a re-run by itself. The ledger entry
follows in the same pull request's next push, or in the next plan update at the latest, as "Recording
a cause" in `packages/shared-test/rallar-bb-test/docs/alm-observation-artifact.md` describes. A pull
request's own regression is fixed, not re-run.

- With an available reviewer, request native review. After approval, run `ready` once so GitHub can
  own the merge without more human governance.
- Without an independent reviewer, report `AWAIT_REVIEW_OR_ADMIN_MERGE`. An authorized
  administrator may intentionally merge through GitHub without first disabling auto-merge.
- When the pull request finishes a written plan, delete that plan file in the pull request, and
  remove any line in `plans/README.md` or `docs/README.md` that names it as current work, before
  running `npm run pr:delivery -- ready`.
- `DONE` permits no post-merge governance work. Do not archive a plan, write a receipt, refresh
  evidence, or create a closure commit. Do not return after merge to delete the plan file.

## Sharing the runners and `main`

Several sessions work in this repository at once and share its runners.

- At most six broad gates run at a time. If six ready pull requests have a gate queued or running,
  stay in draft until one ends.
- Before a merge, test-merge the head with each ready pull request whose gate is running. If one
  would get a conflict, wait, or agree on the order with its session.
- Merge one pull request at a time, or a group of at most three green ones that were tested
  together. Check `main` before the next merge.
- Re-run the failed jobs of a red gate at most once, and only after the cause is written in the pull
  request's description.

## Follow-up issue handoff

Search for or create an issue only after evidence identifies material independent work or a human
decision outside the active outcome. An issue never makes dependent work complete. Link useful
follow-up issues in the PR; otherwise use `Follow-up: None`.

## Default branch commit and push permission

Never create, rewrite, or place a commit on `main`, `master`, or the local default branch without
just-in-time permission. Before every default-branch commit, keep changes uncommitted and state the
exact branch, operation, staged file list, staged diff summary, staged Git tree ID from
`git write-tree`, proposed message, and affected full commit IDs. Ask for permission immediately
before that exact operation; changed content, message, input, target, or conflict resolution
invalidates approval.

Never push `main`, `master`, or the remote default branch without separate just-in-time permission.
State the exact remote, destination ref and refspec, resolved full old and new commit IDs, and
whether the push is forced. Recheck immediately after approval and push only that range. Commit and
push approvals are independent. These gates do not apply to a non-default destination ref.

The one exception is the merge of a green, settled pull request through GitHub by a session the
maintainer has given that go-ahead. `AGENTS.md` defines green, settled and the other conditions.

A default-branch commit that changes `docs/app-inbox-direct-write-registry.md`, and a default-branch
push whose commit range changes it, also quote that file's whole diff in the permission request,
under its own heading, and say in words which entries were added, removed or given another class,
and whether any entry moved to approved, as `AGENTS.md` requires.

## Validation evidence

Report the exact commands that passed, failed, or were skipped and the current GitHub check state.
Require **Branch Release Gate** for affected PRs. Require **Run Hetzner Supported Distributed
Manifests** only when classified distributed risk or acceptance selects it. Do not copy workflow
run identities or content digests into the branch or PR body as governance inputs.

## Publication failure

If branch push or PR publication fails, preserve the work and report the exact authorization or
native action needed. Never claim unpublished work is published.
