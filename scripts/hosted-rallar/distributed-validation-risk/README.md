# Distributed validation risk navigation map

```repository-navigation-v1
{
  "version": 1,
  "entry": {
    "path": "scripts/hosted-rallar/distributed-validation-risk.mjs",
    "symbol": "runDistributedValidationRiskCommand"
  },
  "results": [
    {
      "path": "scripts/hosted-rallar/distributed-validation-risk/distributed-validation-risk.mjs",
      "symbol": "classifyDistributedValidationRisk"
    },
    {
      "path": "scripts/hosted-rallar/distributed-validation-risk/distributed-validation-result.mjs",
      "symbol": "validateDistributedValidationResult"
    }
  ],
  "failures": [
    {
      "path": "scripts/hosted-rallar/distributed-validation-risk.mjs",
      "symbol": "toError"
    }
  ]
}
```

[scripts/hosted-rallar/distributed-validation-risk.mjs#runDistributedValidationRiskCommand](../distributed-validation-risk.mjs#runDistributedValidationRiskCommand)
is the only command entry. It exposes two direct operations:

- `select` reads the exact Git range, then calls
  [distributed-validation-risk.mjs#classifyDistributedValidationRisk](./distributed-validation-risk.mjs#classifyDistributedValidationRisk).
  The pure classifier checks both endpoints of copies and renames, selects known distributed-risk
  families, and selects fail-closed when changed-path input is malformed or ambiguous.
  `workflow_dispatch` is a direct operator override.
- `conclude` calls
  [distributed-validation-result.mjs#validateDistributedValidationResult](./distributed-validation-result.mjs#validateDistributedValidationResult)
  so an intentional no-risk skip is successful while classifier runtime failures and selected
  downstream failures remain visible. It then prints one sentence that says whether the manifests
  ran, the API was only rolled out, or nothing ran.

The selection decides about tests alone. Whether a push that selects none still brings the API to
its commit is a separate question, answered by `.github/actions/compare-running-build` from the
code the API runs (D1441), so a path is not added here to get code onto the API.

## Control-flow families

- Changed paths enter through
  [read-distributed-validation-input.mjs#readChangedPathRecords](./read-distributed-validation-input.mjs#readChangedPathRecords).
  The classifier owns explicit distributed protocol/controller/headless, realtime
  routing/topology, and deployment-runner path policy. It does not run or duplicate distributed
  recipes.
- The headless policy includes the complete `packages/shared-test/rallar-bb-test/` runtime and
  protocol owner, its shared browser-runtime and JSON-comparison dependencies, the deployed
  `worker:headless` command and script, and the controller/headless application roots. It also
  selects the exact package manifests and npm lockfile that installation
  and the deployed workspace command use. Adjacent `packages/shared-test` docs and test-data owners
  remain outside this cost boundary;
  the root is not otherwise treated as distributed risk. The deployment policy explicitly includes
  `.github/workflows/deploy-hetzner-controller.yml` and the three actions it connects, copies and
  rolls out through, in addition to the supported Hetzner runner
  workflows and controller scripts.
- Additional manually selected validation is stated semantically in the pull request and invoked
  through `workflow_dispatch`; no tracked plan record participates in automatic selection.
- `.github/workflows/hetzner-supported-distributed-manifests.yml` runs selection first, conditions
  the supported-manifest runner matrix on that decision and the shared preparation on it or on the
  API's own need, and converges every route through one always-visible result.

Mirrored semantic tests live under `packages/tests/repo/distributed-validation-risk/` and run with
`npm run test:distributed-validation-risk`.
