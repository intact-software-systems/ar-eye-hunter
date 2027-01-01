# Governance Gate navigation map

```repository-navigation-v1
{
  "version": 1,
  "entry": {
    "path": "scripts/governance-gate.mjs",
    "symbol": "runGovernanceGateCommand"
  },
  "results": [
    {
      "path": "scripts/governance-gate.mjs",
      "symbol": "printResults"
    }
  ],
  "failures": [
    {
      "path": "scripts/governance-gate/run-governance-gate.mjs",
      "symbol": "toFailureSummary"
    }
  ]
}
```

[scripts/governance-gate.mjs#runGovernanceGateCommand](../governance-gate.mjs#runGovernanceGateCommand)
is the canonical local entry. It validates the repository argument, delegates execution, and emits
ordered phase results, bounded retained-legacy advisory output, or bounded phase-specific failure
output.

## Control-flow families

- [governance-gate-phases.mjs#governanceGatePhases](./governance-gate-phases.mjs#governanceGatePhases)
  owns eight read-only package-command boundaries: changed repository structure, repository code
  style, retained production legacy, transaction writes, direct writes, changed-file formatting, the
  decision record, and new database migrations. Retained legacy, direct writes, changed-file formatting, the decision record and the migrations expose successful output: retained legacy
  because its heuristic candidates are an advisory review surface, direct writes because its census of the direct-write registry and the
  entries that differ from the base branch are what a reviewer compares the pull request's
  statement of writes outside AppInbox with, changed-file formatting because it lists the changed
  files that were already unformatted and so do not fail, the migrations because they name what a stated reason is to cover. Missing or empty commands fail before any
  phase starts. Test suites, plan or PR evidence lifecycles, governance mutations, Git mutation, mutable
  output paths, and package commands that call the network themselves (`gh`, `curl`, `wget`, or a URL) are
  rejected as gate phases. That guard reads the package command only, not what its script goes on to run.
- [run-governance-gate.mjs#runGovernanceGate](./run-governance-gate.mjs#runGovernanceGate) runs
  those independent read-only phases concurrently so the local path stays bounded by the slowest
  focused suite instead of their sum. It preserves at most 32,000 characters of each phase's successful
  output and points truncated output to the direct command. Failure diagnostics
  retain their existing bounded final-line summary.
- [scripts/governance-gate.mjs#printResults](../governance-gate.mjs#printResults) is the result and
  exit owner. Any non-zero phase makes the gate non-zero; successful sibling output cannot hide the
  failing owner.

`npm run check:governance-gate` is the local command. Mirrored semantic and workflow contract tests
live under `packages/tests/repo/governance-gate/` and run with `npm run test:governance-gate`.
`.github/workflows/governance-gate.yml` installs dependencies and a pinned `shfmt`, and invokes only the
local command. The changed-file formatting phase,
[check-changed-format.mjs#runChangedFormatCheck](../check-changed-format.mjs#runChangedFormatCheck), runs dprint
on the changed files, and on the merge base's versions of the unformatted ones with the merge base's own
`dprint.json`. dprint downloads the plugins those two files pin when its cache lacks them, so this phase can reach
the network. dprint failing to run fails the phase. `npm run check:changed-format -- --fix` formats exactly the
files that fail; the gate never runs it.
The decision-record phase,
[check-decision-records.ts#runDecisionRecordCheck](../decision-records/check-decision-records.ts#runDecisionRecordCheck),
joins the branch with `origin/main` in memory and fails on an id with two entries there, on a new entry outside a
titled file of its own, on an entry that is gone or has lost its text, and on a changed line of a closed index. `npm run check:decision-records -- --move` moves such entries; the gate never runs it.
The migrations phase, [check-migrations.ts#runMigrationCheck](../migration-check/check-migrations.ts#runMigrationCheck), fails on a migration that is
not on `origin/main` yet and would break the build before it, and on a change of one that is. It shares its judge with the undo of an API rollout
([the rule](../../docs/rallar-alm-upgrade-rule.md#a-migration-keeps-the-build-before-it-working)).
The branch workflow runs that reusable job beside its broad Release Gate and requires both in its result. The Release Gate
remains the sole owner of broad build and test validation.
