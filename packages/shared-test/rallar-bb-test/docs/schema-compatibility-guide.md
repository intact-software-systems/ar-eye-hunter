# Rallar Black-box Test Schema Compatibility Guide

This guide is for AI prompt authors, external tools, and SPA surfaces that
generate or validate `rallar-bb-test` browser-agent recipes.

## Current Contract

The current recipe schema version is `1`.

Every recipe must include:

- `schemaVersion: 1`
- stable `recipeId` values
- stable `commandId` values for commands that should be easy to trace in
  reports, control-server events, and artifacts
- only fields accepted by `RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA`

Recipes without `schemaVersion: 1` are rejected, including inline recipes in
commands or distributed manifests at every nesting level. Author or regenerate
an explicit v1 recipe before dispatch. No automatic conversion or saved-recipe
migration is provided.

Unsupported explicit recipe versions fail schema validation. Distributed run
manifests also use `schemaVersion: 1` and should include explicit v1 inline
recipes.

## Minimal Recipe Example

```json
{
  "schemaVersion": 1,
  "recipeId": "compat-health-v1",
  "commands": [
    {
      "kind": "health",
      "commandId": "health-v1"
    }
  ]
}
```

## Distributed Inline Recipe Example

```json
{
  "schemaVersion": 1,
  "distributedRunId": "compat-distributed-health-v1",
  "controlRunId": "compat-distributed-health-v1",
  "displayName": "Compatibility health smoke",
  "group": {
    "applicationId": "rallar-server",
    "workspaceId": "default",
    "groupId": "bb-group"
  },
  "recipes": [
    {
      "recipeId": "health-all-agents-v1",
      "role": "all-agents",
      "recipe": {
        "schemaVersion": 1,
        "recipeId": "health-all-agents-v1",
        "commands": [
          {
            "kind": "health",
            "commandId": "distributed-health-v1"
          }
        ]
      },
      "variables": {}
    }
  ],
  "targetPolicy": {
    "mode": "all-online-group-members",
    "expectedParticipantCount": 1
  },
  "variables": {},
  "roleAssignments": [],
  "ackTimeoutMs": 5000,
  "barrier": { "enabled": false },
  "startMode": "manual",
  "groupAssertions": [],
  "metadata": {}
}
```

## Distributed Group Assertions Example

```json
{
  "schemaVersion": 1,
  "distributedRunId": "compat-group-assertions-v1",
  "controlRunId": "compat-group-assertions-v1",
  "displayName": "Compatibility group assertions",
  "group": {
    "applicationId": "rallar-server",
    "workspaceId": "default",
    "groupId": "bb-group"
  },
  "recipes": [
    {
      "recipeId": "probe-v1",
      "recipe": {
        "schemaVersion": 1,
        "recipeId": "probe-v1",
        "commands": [
          {
            "kind": "http.request",
            "commandId": "probe-read-v1",
            "request": {
              "method": "GET",
              "path": "/api/state/apps/rallar-server/workspaces/default/groups/bb-group"
            },
            "response": { "acceptedStatusCodes": [200] }
          }
        ]
      },
      "variables": {}
    }
  ],
  "targetPolicy": {
    "mode": "all-online-group-members",
    "expectedParticipantCount": 2
  },
  "variables": {},
  "roleAssignments": [],
  "groupAssertions": [
    {
      "groupAssertionId": "members-converge",
      "aggregate": "allEqual",
      "source": {
        "recipeId": "probe-v1",
        "commandId": "probe-read-v1",
        "path": "body.memberCount"
      }
    },
    {
      "groupAssertionId": "members-expected",
      "aggregate": "allMatch",
      "source": {
        "recipeId": "probe-v1",
        "commandId": "probe-read-v1",
        "path": "body.memberCount"
      },
      "predicate": { "operator": "equals", "expected": 2 }
    }
  ],
  "ackTimeoutMs": 5000,
  "barrier": { "enabled": false },
  "startMode": "manual",
  "metadata": {}
}
```

## Validation Flow

Use the lightweight schema validator before staging or executing generated
JSON:

- Recipes: `validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, value)`
- Distributed manifests: `decodeDistributedRunManifest(value)`, which runs
  `RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA` and returns the schema
  issues as its Left, or, once the schema holds, the manifest contract issues

Treat validation errors as blocking failures. Catalog schema results report
`valid` or `invalid`; they do not expose a legacy status or compatibility warning.

## Golden Corpus

The stable v1 corpus lives at:

`packages/shared-test/rallar-bb-test/fixtures/schema/v1/golden-compatibility-corpus.json`

It contains valid and invalid examples for primitive commands, nested
`loop`/`parallel`, `wait`/`assert`, distributed manifests with inline recipes
(including a `groupAssertions` manifest exercising every aggregate plus
invalid missing-predicate, unknown-aggregate, and empty-count cases), and
representative AI-generated recipes. Schema changes should update this corpus
deliberately, not incidentally.

Run the focused compatibility checks with:

```text
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
```

## External Tool Rules

- Emit `schemaVersion: 1` for every recipe, including nested and inline recipes,
  and for every distributed manifest.
- Do not emit unknown top-level recipe fields.
- Put non-contract authoring hints under `metadata` when the schema allows it.
- Keep command IDs stable across repair prompts unless a command is split or
  removed.
- Prefer `room.*` or `app.*` test topics for live WS traffic. Avoid `rallar.*`
  because it is reserved for system traffic.
- Validate generated JSON before handing it to the SPA, control server, or
  browser agents.

## Upgrade Note Template

Use this template whenever the recipe or distributed manifest contract changes.

```text
Title:
Date:
Owner:

Change type:
- Compatible optional addition
- Compatible documentation clarification
- Breaking schema change
- Runtime semantic change

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA
- Other:

Old shape:

New shape:

Migration:

Golden corpus updates:

Prompt/documentation updates:

Verification:
```

## Upgrade Notes

```text
Title: rtc.send.expect fails closed on the control-protocol path
Date: 2026-08-11
Owner: rallar-bb-test distributed assertion parity plan, workstream D0

Change type:
- Breaking schema change (removal of a silently ignored optional field)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (rtc.send branch)
- validateRallarBlackBoxTestCommand rtc.send allowlist

Old shape:
rtc.send accepted an optional `expect` field. No agent runtime ever read it,
so a control-dispatched recipe carrying it validated green while asserting
nothing.

New shape:
rtc.send rejects `expect` at schema validation and control-protocol
validateKeys ("rtc.send has unsupported field: expect."). The TypeScript
field remains for the in-process black-box-runner adapter, which bypasses
network validation and records runner-side expectations.

Migration:
Remove `expect` from distributed rtc.send commands; move authoring hints
into `metadata`. Delivery expectations belong in `wait`/`assert` commands.

Golden corpus updates:
Added invalid recipe case `rtc-send-expect-rejected`.

Prompt/documentation updates:
rtc.send capability metadata no longer lists `expect`; capability
description no longer mentions recorded expectations.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-control-protocol.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-rtc-send-expect-fail-closed.test.ts
```

```text
Title: wait gains an optional absent: true absence mode
Date: 2026-08-11
Owner: rallar-bb-test distributed assertion parity plan, workstream D1

Change type:
- Compatible optional addition (with a fail-closed rollout edge)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (wait branch)
- validateRallarBlackBoxTestCommand wait allowlist

Old shape:
wait matched only positively: it succeeded when an event matched and timed
out otherwise. Non-delivery could not be asserted.

New shape:
wait accepts optional absent: true. The agent holds the full wait window,
then scans the whole event buffer once; any match (buffered or new) fails
with RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED carrying the offending redacted
event, an empty scan succeeds with matched: false, absent: true. Only the
literal true is accepted. Semantics mirror the runner's expect.absent.

Migration:
No change for existing recipes. Recipes using absent: true dispatched to
agents built before this change fail closed at validateKeys with
"wait has unsupported field: absent." — intended behavior. World-fleet
manifests must not adopt absence waits until the D4 capability gate exists.

Golden corpus updates:
golden-composite-wait-assert-v1 gained an absent wait command
(golden-wait-absent-v1).

Prompt/documentation updates:
New "Prompt: Distributed Absence Wait" section; wait capability metadata
lists absent; schema-and-capabilities.md documents the hold-then-scan
semantics; composite-conformance matrix gained wait-absence-hold and
wait-absence-violated cases.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-control-protocol.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-wait-absence.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-composite-conformance.test.ts
```

```text
Title: assert gains gt, lt, between, length, matches, and JSON shape operators
Date: 2026-08-11
Owner: rallar-bb-test distributed assertion parity plan, workstream D2

Change type:
- Compatible optional addition (widened operator enum, fail-closed on old agents)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (assert operator enum)
- validateRallarBlackBoxTestCommand assert operator list

Old shape:
assert supported equals, notEquals, contains, exists, gte, lte with
JSON.stringify equality as the only comparison primitive.

New shape:
The operator enum adds gt, lt, between ([low, high] inclusive), length
(arrays/strings), matches (regular-expression source), matchesShape
(json-compare compatible), and matchesShapeComplete (compatible-complete;
arrays must be complete, so unexpected array elements fail). New numeric
operators follow runner-comparator parity and coerce with Number(). The
historical six operators keep their exact semantics and quirks.

Migration:
No change for existing recipes. Recipes using the new operators dispatched to
agents built before this change fail closed at operator validation —
intended. World-fleet manifests must not adopt the new operators before the
D4 capability gate.

Golden corpus updates:
golden-composite-wait-assert-v1 gained gt, between, matches, matchesShape,
and length examples; new invalid case assert-operator-unknown.

Prompt/documentation updates:
New "Prompt: Extended Assert Operators" section; assert capability
description updated; schema-and-capabilities.md documents operator
semantics; composite-conformance matrix gained assert-shape-complete-violated.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-assert-operators.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-composite-conformance.test.ts
```

```text
Title: loop gains until: 'first-success' polling with optional backoff
Date: 2026-08-11
Owner: rallar-bb-test distributed assertion parity plan, workstream D3

Change type:
- Compatible optional addition (fail-closed on old agents)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (loop branch)
- validateRallarBlackBoxTestCommand loop allowlist and field checks

Old shape:
loop aborted on the first child failure or, with continueOnFailure, ran every
iteration and still succeeded. Polling required hand-unrolled repetition.

New shape:
loop accepts until: 'first-success' plus optional backoffMultiplier (>= 1).
Attempts stop at their first failing child; the loop exits on the first
attempt where every child succeeds; between failed attempts the agent sleeps
intervalMs x backoffMultiplier^n; exhausted count/duration/deadline bounds
fail with RALLAR_BLACK_BOX_LOOP_UNTIL_EXHAUSTED carrying the attempt count
and last failing redacted child. continueOnFailure is rejected in until
mode; backoffMultiplier without until is rejected.

Migration:
No change for existing loops. Recipes using until dispatched to agents built
before this change fail closed at validateKeys — intended. World-fleet
manifests must not adopt until loops before the D4 capability gate.

Golden corpus updates:
golden-composite-wait-assert-v1 gained golden-loop-until-v1; new invalid
case loop-until-unknown-mode.

Prompt/documentation updates:
New "Prompt: Poll Until Convergence" section; loop capability metadata lists
until and backoffMultiplier; schema-and-capabilities.md documents polling
semantics; composite-conformance matrix gained loop-until-convergence and
loop-until-exhausted.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-loop-until.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-composite-conformance.test.ts
```

```text
Title: agents advertise assertion capabilities; staging gates on them
Date: 2026-08-11
Owner: rallar-bb-test distributed assertion parity plan, workstream D4

Change type:
- Compatible optional addition (identity metadata + staging preflight)

Affected schemas:
- RallarBlackBoxControlAgentCapabilities (new optional assertions block)
- Distributed target resolution (new missing-assertion-capability blocker)
- Control-server OpenAPI ControlAgentIdentity capabilities schema

Old shape:
Agent capability advertisement covered only the crdt block. Manifests using
D1-D3 features dispatched to old agents failed agent-side at validateKeys.

New shape:
Agents advertise assertions { absence, untilLoop, operators } populated from
the build's runtime feature set. resolveDistributedRunTargets and the
operator target rows scan inline recipes for absence waits, until loops, and
extended assert operators; a targeted agent that does not advertise a
required feature becomes a missing-assertion-capability blocker with a
named reason, failing staging instead of the run.

Migration:
No manifest changes required. World-fleet manifests may adopt the D1-D3
features once their fleets advertise the block; Hetzner rollouts advertise
it automatically after rebuild.

Golden corpus updates:
The golden distributed manifest's inline recipe gained an absence wait and
an until loop so manifest examples exercise the gated features.

Prompt/documentation updates:
distributed-run-contract.md documents the assertions block and the staging
gate; control-server OpenAPI describes the assertions capability schema.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-assertion-capability-gate.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-distributed-run.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
```

```text
Title: Distributed manifests gain coordinator-evaluated groupAssertions
Date: 2026-08-13
Owner: rallar-bb-test distributed assertion parity plan (D6)

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA

Old shape:
Distributed run manifests could only express per-agent recipe evidence;
cross-agent invariants ("we all agree", "no agent saw it") were checked by
humans reading artifacts.

New shape:
An optional manifest-level groupAssertions array beside targetPolicy/barrier,
evaluated coordinator-side by the control-server rollup after every
dispatched recipe result completed. Aggregates: allMatch, noneMatch,
countMatching (count.equals/gte/lte), allEqual (deepEqualJson: key-order
insensitive, array-order sensitive), allEqualWithin (absolute tolerance).
Typed sources { recipeId, commandId, path }; predicates reuse
assert/assert-value-operators.ts; scope.role narrows participants and
minParticipants is the only explicit relaxation of the participant set
frozen at target resolution. Missing, duplicate, unresolved, or undecodable
evidence fails by default. Failure codes
RALLAR_BB_DISTRIBUTED_GROUP_ASSERTION_FAILED /
_EVIDENCE_MISSING / _NO_PARTICIPANTS carry redacted per-agent value tables
into failures.json and the artifact analyzer. Correctness-only in v1: no
performance/SLO aggregate may fail a run.

Migration:
None for existing manifests; the field is optional. A manifest that uses
groupAssertions requires a control server built from this change — older
servers reject the unknown field at manifest validation (fail closed).
Agents are unchanged and the agent capability gate does not apply.

Golden corpus updates:
Added golden-distributed-group-assertions-v1 (every aggregate) plus invalid
group-assertion-missing-predicate, group-assertion-unknown-aggregate, and
group-assertion-count-without-bounds cases.

Prompt/documentation updates:
distributed-run-contract.md gained the Group Assertions contract;
schema-and-capabilities.md documents the three-vocabulary comparison
boundary (sameJsonValue vs json-compare vs deepEqualJson);
ai-recipe-prompt-guide.md gained a Group Assertions prompt; the Hetzner
failure-triage and artifact-analysis references name the new codes.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-group-assertion-conformance.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-distributed-run.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
cd apps/rallar-black-box-control-server && bunx tsc -p tsconfig.json --noEmit && bun test
```

```text
Title: Control agent identities and capability blocks decode strictly
Date: 2026-09-17
Owner: ALM S1 Task 9h batch B6b

Change type:
- Breaking schema change (no old-data loading)

Affected schemas:
- RallarBlackBoxControlAgentIdentity (sessionLabel and updatedAtEpochMs required)
- RallarBlackBoxControlAgentCapabilities (assertions block required)
- Control register and heartbeat envelopes

Old shape:
The capability decoder read an absent or malformed assertions block as an agent
that predates assertion advertisement, filled a missing operators list with an
empty one, and dropped unknown CRDT transports. The identity decoder read an
unreadable capability block as no capabilities and a missing location precision
as exact.

New shape:
decodeControlAgentCapabilities returns a Left for a missing or malformed crdt,
assertions or messaging block and for unknown transports, operators or
carriers. decodeControlAgentIdentity returns a Left for a missing sessionLabel
or updatedAtEpochMs, a present but unreadable fact, or a location without a
precision, and the control protocol rejects a register or heartbeat envelope
that carries such an identity or none at all. An agent leaves a configured fleet
location that does not decode out of its identity and reports it as a
rallar.bb.control.identity_invalid diagnostic.

Migration:
Rebuild agents from this checkout; every current agent build writes the full
identity and capability blocks. Agents built before assertion advertisement
can no longer register.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md and distributed-run-contract.md describe the
required identity facts and the rejected envelopes.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-control-protocol.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-assertion-capability-gate.test.ts
cd apps/rallar-black-box-control-server && bunx tsc -p tsconfig.json --noEmit && bun test
```

```text
Title: Distributed manifests write every author setting; unread settings are removed
Date: 2026-09-17
Owner: ALM S1 Task 9h batches B6b and B6b2

Change type:
- Breaking schema change (no old-data loading)

Affected schemas:
- RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA
- RallarBlackBoxDistributedRunManifest and its selection, target policy,
  role assignment, barrier and start variants

Old shape:
controlRunId, variables, roleAssignments, ackTimeoutMs, barrier, startMode,
groupAssertions, metadata, each recipe selection's variables and required,
each role assignment's recipeIds, required and variables, and
roleAssignmentPolicy.orderBy were optional, and readers filled defaults for
them. An absent ackTimeoutMs meant no ACK deadline. The manifest also carried
secretRefs (manifest level and per recipe selection),
targetPolicy.includeOfflineExpectedAgents and artifactPolicy, which no reader
ever acted on.

New shape:
Every author setting above is required. The target policy is a union on mode
(agentIds only on selected-agents, roles only on role-map), the barrier is
{ enabled: false } or { enabled: true, timeoutMs }, and only a scheduled start
carries startDeadlineEpochMs. secretRefs, includeOfflineExpectedAgents and
artifactPolicy are gone: the schema rejects each as "Unexpected property.".
decodeDistributedRunManifest is the JSON entry point.

Migration:
Regenerate checked-in manifests with
apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts and
write-world-fleet-distributed-manifests.ts. Hand-authored manifests write the
required settings and drop the three removed ones. A persisted control snapshot
or artifact bundle whose manifest does not decode is rejected.

Golden corpus updates:
Every valid and invalid manifest case writes the full contract, so each invalid
case fails only for the defect it pins. Added invalid missing-author-setting
and removed-artifact-policy-setting cases.

Prompt/documentation updates:
distributed-run-contract.md lists the required and optional fields;
ai-recipe-prompt-guide.md asks for explicit settings and points at
decodeDistributedRunManifest; this guide's examples follow the contract.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-distributed-run.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/rallar-black-box/hetzner-distributed-manifests.test.ts packages/tests/rallar-black-box/world-fleet-distributed-manifests.test.ts
cd apps/rallar-black-box-control-server && bunx tsc -p tsconfig.json --noEmit && bun test
```

```text
Title: Distributed manifest recipe selections and role assignments drop the required flag
Date: 2026-09-17
Owner: ALM S1 Task 9h batch B6b3

Change type:
- Breaking schema change (no old-data loading)

Affected schemas:
- RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA
- RallarBlackBoxDistributedRunRecipeSelection and
  RallarBlackBoxDistributedRoleAssignment
- DistributedRunRecipeProgressRow

Old shape:
Each recipe selection and role assignment carried a required boolean. It never
changed the verdict: the snapshot decoder checked it, recipe progress rows
copied it, and the Recipe Console Monitor showed it as a "Required" fact.

New shape:
Neither carries required, and every recipe selection and role assignment still
counts toward the verdict. The schema rejects the flag as "Unexpected
property."; recipe progress rows and the Monitor recipe rollup no longer carry
or show it.

Migration:
Regenerate checked-in manifests with
apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts and
write-world-fleet-distributed-manifests.ts. A hand-authored manifest, a
persisted control snapshot or an artifact bundle whose manifest still carries
the flag is rejected.

Golden corpus updates:
Valid and invalid manifest cases drop the flag. Added the invalid
removed-required-flag case.

Prompt/documentation updates:
distributed-run-contract.md and ai-recipe-prompt-guide.md no longer ask for the
flag; this guide's examples follow the contract.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-distributed-run.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/rallar-black-box/recipe-console-monitor-inspector-window.test.ts
npx tsx apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts --check
npx tsx apps/rallar-black-box/scripts/write-world-fleet-distributed-manifests.ts --check
cd apps/rallar-black-box-control-server && bunx tsc -p tsconfig.json --noEmit && bun test
```

```text
Title: messages.send names one peer by its lane role
Date: 2026-09-29
Owner: ALM S3c-ii Task 6

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- Other: RALLAR_BLACK_BOX_COMMAND_FIELDS['messages.send'] and the control validator

Old shape:
messages.send addressed its scope only; toPeerId was refused.

New shape:
messages.send may name toPeer: 'server' | 'receiver'. The page resolves the role at send time to the WS server's
peer id or to the room's one other live session; an unresolvable role fails with
RALLAR_BLACK_BOX_ALM_PEER_UNRESOLVED. A replay refuses toPeer. toPeerId stays refused.

Migration:
None: a recipe without toPeer is unchanged.

Golden corpus updates:
golden-all-primitive-commands-v1 gained messages-send-to-peer-v1; new invalid messages-send-unknown-peer-role case.

Prompt/documentation updates:
schema-and-capabilities.md "ALM Commands" describes toPeer and its failure.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
npx vitest run packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: director.relay.start no longer names a lane
Date: 2026-09-29
Owner: ALM S3c-ii

Change type:
- Breaking schema change (removal of an optional field the relay no longer reads)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (director.relay.start branch)
- Other: the control validator's director relay string fields

Old shape:
director.relay.start accepted an optional laneId, the realtime lane a relay sent its intents on.

New shape:
director.relay.start rejects laneId ("$.commands[0].laneId: Unexpected property."). A relay sends its intents
and sync requests on its typed command channel, addressed to the director, so no lane is named.

Migration:
Remove laneId from director.relay.start commands.

Golden corpus updates:
New invalid director-relay-start-lane-id case.

Prompt/documentation updates:
schema-and-capabilities.md lists no laneId for director.relay.start.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-schema.test.ts
```

```text
Title: rtc.connect may lower the volatile bound of the session it initialises
Date: 2026-09-29
Owner: ALM S3c-ii

Change type:
- Compatible optional addition

Affected schemas:
- Other: none; rallar is a free record in the recipe schema and the control validator

Old shape:
rtc.connect.rallar carried no volatile limits; every session read the production bound.

New shape:
rtc.connect.rallar.almVolatileLimits names maxAdmissions and maxBytes, each a positive integer. It is validated in
the page only: a malformed value fails that rtc.connect with a typed command failure, not at recipe validation. A
connect that names the field on a facade that is already connected has no effect until its next session.

Migration:
None: a connect without the field is unchanged, and the next connect without it restores the production bound.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field in its lane-only section.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-browser-rallar-runtime-bridge.test.ts
```

```text
Title: rtc.connect may lower the age and track limits of the volatile bound
Date: 2026-10-08
Owner: ALM V1a

Change type:
- Compatible optional addition

Affected schemas:
- Other: none; rallar is a free record in the recipe schema and the control validator

Old shape:
rtc.connect.rallar.almVolatileLimits named maxAdmissions and maxBytes, each a positive integer, and nothing else.

New shape:
rtc.connect.rallar.almVolatileLimits names maxAdmissions and maxBytes and may name maxAgeMs and maxTracks, each a
positive integer, and nothing else. The page reads an age or track limit the field leaves out as its constant. Any
other shape fails that rtc.connect with a typed command failure, not at recipe validation: "rallar.almVolatileLimits
must name maxAdmissions and maxBytes and may name maxAgeMs and maxTracks, each a positive integer."

Migration:
None: a two-field value reads as before, with the age and track limits at their constants.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the four limits in its lane-only section and the capacity-age and
capacity-tracks cells beside capacity.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-browser-rallar-runtime-bridge.test.ts
```

```text
Title: fault.inject may hold a transport carrier backpressured; stats and observations name congestion
Date: 2026-10-08
Owner: ALM V1b-i

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (fault.inject branch)
- validateRallarBlackBoxTestCommand fault.inject action

Old shape:
A transport fault.inject named action "drop", "not-ready" (ws only) or { delayMs }. A stats result carried rallar.alm
and no congestion block; a delivery observation named no refusal reason per attempt.

New shape:
A transport fault.inject may also name action "backpressure" on either carrier: the carrier reads its channel at its
high watermark for each matching origination it plans and each matching frame it submits, and each such read
consumes one of remaining. A browser
agent's stats result carries rallar.congestion { dropped, deferred, handedOver } beside rallar.alm while the page is
connected, and a delivery observation carries attemptRefusalReasons, the reason of every refused attempt row.

Migration:
None: existing recipes validate and read as before.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the action, the stats block, the observation field and the congestion cells.

Verification:
npx vitest run packages/tests/shared-test/alm-conformance-congestion.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: assert matches tests every member of a string array
Date: 2026-10-08
Owner: ALM V1b-i

Change type:
- Compatible widening of one operator's evaluation

Affected schemas:
- None: the assert operator enum is unchanged; assert/assert-value-operators.ts evaluates it

Old shape:
matches tested a string value; any other value, an array included, failed the assert.

New shape:
matches on an array passes when the array is non-empty and the pattern matches every member, each a string; a
string reads as before, and anything else still fails.

Migration:
None: an assert that matched an array always failed before.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md and ai-recipe-prompt-guide.md describe the array form.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-assert-operators.test.ts
```

```text
Title: stats.rallar.alm names its two pools and the ordering snapshots; the observation folds them
Date: 2026-10-08
Owner: ALM V1b-ii

Change type:
- Compatible addition to a result value; a stricter decode of recorded stats and drains

Affected schemas:
- None: the recipe schema and the control validator are unchanged; the stats result value, its decoder and the
  observation snapshot decoder change

Old shape:
stats.rallar.alm was { usage, limits, overloaded }, overloaded true at or over the count or byte limit. The
observation's ledger readings were { atEpochMs, agentId, usage, overloaded } and an inbound effect-drain named no
promoted count.

New shape:
stats.rallar.alm is { usage, own, inbound, limits, overloaded, orderingTracks }: own and inbound are the ledger's two
pools (D189), overloaded is true when the smallest next own send would be refused at the count or byte limit, and
orderingTracks is the sum of the latest ordering-tracks count each inbound store stated since the page's last close
(D191). A page answer missing any of them fails the stats command, naming each bad field. The observation's ledger
readings carry own, inbound and orderingTracks, its ledger fold maxInboundAdmissions, maxInboundBytes and
maxOrderingTracks, and each inbound direction promotedReleases, the sum of the drains' required promoted (D190).

Migration:
None for recipes. A recorded stats event or effect-drain from before this change no longer decodes and is skipped,
so re-reading an older artifact reports no-readings for its ledger and leaves its drains out.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the stats block and the fairness cells; alm-observation-artifact.md the folds;
runtime-diagnostic-contract.md the ordering-tracks storage event.

Verification:
npx vitest run packages/tests/shared-test/alm-conformance-fairness.test.ts packages/tests/shared-test/rallar-bb-runtime/stats.test.ts packages/tests/shared-test/alm-observation-ledger.test.ts packages/tests/shared-test/alm-observation-regime.test.ts
```

```text
Title: stats.rallar.congestion counts refused RTC hand-offs and the peak RTC queue
Date: 2026-10-14
Owner: ALM V1c step 2b

Change type:
- Compatible addition to a result value; a stricter decode of recorded stats

Affected schemas:
- None: the recipe schema and the control validator are unchanged; the stats result value and its decoder change

Old shape:
stats.rallar.congestion was { dropped, deferred, handedOver }. A hand-off the RTC carrier's rate limiter or open
circuit breaker refused, and the bytes its data channels held queued, reached no stats block.

New shape:
stats.rallar.congestion is { dropped, deferred, handedOver, rateLimited, circuitOpen, queuedBytesHighWater }:
rateLimited and circuitOpen count the messages of each hand-off the page's RTC carrier refused for that reason, from
its rtc-handoff-refusal outbound diagnostics, and queuedBytesHighWater is the most bytes an RTC data channel of the
page held queued when a submission read it, from its rtc-queued-bytes-high-water diagnostics. All three reset at the
page's close. A page answer missing any of them fails the stats command, naming each bad field.

Migration:
None for recipes. A recorded stats event from before this change no longer decodes and is skipped, so re-reading an
older artifact reports no-readings for its congestion.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the stats block; runtime-diagnostic-contract.md the two outbound diagnostics;
docs/rallar-api-reference.md the carrier's protections.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-runtime/stats.test.ts packages/tests/shared-test/rallar-browser-runtime/read-congestion-counters.test.ts packages/tests/shared/multicast/rtc-enqueue-protection.test.ts packages/tests/shared/multicast/web-rtc-overlay-backpressure.test.ts
```

```text
Title: rtc.connect may lower the publication stage limits of the session it initialises
Date: 2026-10-29
Owner: ALM QoS S1-ii

Change type:
- Compatible optional addition

Affected schemas:
- Other: none; rallar is a free record in the recipe schema and the control validator

Old shape:
rtc.connect.rallar carried no publication limits; every session's publication stage read the product limits.

New shape:
rtc.connect.rallar.almPublicationLimits names maxStreams, maxStagedValues and maxStagedBytes, each a positive safe
integer, and nothing else. It is validated in the page only: a malformed value fails that rtc.connect with every issue
decodeALPublicationStageLimits names, as path: message. Like almVolatileLimits it reaches only the session the
connect initialises next.

Migration:
None: a connect without the field keeps the product limits (AL_PUBLICATION_STAGE_LIMITS), and the next connect
without it restores them.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field in its lane-only section.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-browser-rallar-runtime-bridge.test.ts packages/tests/shared-test/rallar-browser-runtime/connection.test.ts
```

```text
Title: stats.rallar.alm carries the publication stage report; two publication diagnostics read as rows
Date: 2026-10-29
Owner: ALM QoS S1-ii

Change type:
- Compatible addition to a result value and to the outbound diagnostics; a stricter decode of recorded stats

Affected schemas:
- None: the recipe schema and the control validator are unchanged; the stats result value, its decoder and the
  distributed-run diagnostic rows change

Old shape:
stats.rallar.alm named no publication stage. The publication stage wrote only publication-opportunity, whose
distributed-run row read its topic as its message.

New shape:
stats.rallar.alm.publication is { lanes, streams, staged, stagedBytes, limits: { maxStreams, maxStagedValues,
maxStagedBytes }, counters: { staged, superseded, expired, refused, cancelled, admitted, deferred } } (D480). A page
answer without it, or with a bad field in it, fails the stats command, naming each bad field under publication. The
stage also writes one payload-free publication-staging outbound diagnostic per value outcome; a refused one is
recorded at warning severity, and the distributed-run rows read both publication kinds as readable messages.

Migration:
None for recipes. A recorded stats event from before this change no longer decodes and is skipped, so re-reading an
older artifact reports no-readings for its ledger.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the stats block; runtime-diagnostic-contract.md the two publication diagnostics;
alm-observation-artifact.md the ledger readings' decode.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-runtime/stats.test.ts packages/tests/shared-test/rallar-browser-runtime/publication-diagnostic-rows.test.ts packages/tests/shared-test/rallar-browser-runtime/payload-free-diagnostics.test.ts
```

```text
Title: wait.match may start its history at a command prefix and compare numbers with floors
Date: 2026-11-13
Owner: ALM lane determinism 2-ii, Task 3 (LD-8, LD-9)

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (wait.match)
- validateRallarBlackBoxTestCommand wait.match allowlist

Old shape:
wait.match could bound its history only by wall clock (sinceEpochMs) and compare payload values only for equality
(payloadFields, equals) or text containment (contains).

New shape:
wait.match.sinceCommandIdPrefix (string) starts the wait's history at the first event whose commandId starts with
it, else at the next event; beside an owner's history start, such as a barrier's, the later one wins. It needs a
history that has evicted nothing: once any event was evicted the wait fails with RALLAR_BLACK_BOX_HISTORY_UNAVAILABLE.
wait.match.payloadMinimums maps payload paths to floors: each path must reach
a number at or above its floor in the same event. A floor is a finite number or exactly one
{resultCache.<commandId>.<path>} reference, the timeoutFrom grammar; a reference naming no finite number fails the
wait with RALLAR_BLACK_BOX_WAIT_INVALID, and a reference to a released result with RALLAR_BLACK_BOX_RESULT_RELEASED.

Migration:
None; a recipe without either field means what it meant.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md gains "Wait History From A Command" and "Wait Numeric Floors".

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-wait-absence.test.ts packages/tests/shared-test/rallar-bb-test-wait-payload-fields.test.ts packages/tests/shared-test/rallar-bb-test-wait-result-reference.test.ts packages/tests/shared-test/rallar-bb-runtime/result-release.test.ts
```

```text
Title: an equals assert may compare two evidence paths
Date: 2026-11-13
Owner: ALM lane determinism 2-ii, Task 4 (LD-25)

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (assert)
- validateRallarBlackBoxTestCommand assert branch

Old shape:
assert.comparisonSource was accepted only with operator sameUniqueStringSet. equals took expected, and an equals
without expected was accepted although it could only fail.

New shape:
assert.operator equals with comparisonSource (and no expected) passes only when both paths exist and hold the same
JSON value; the result value carries comparisonActual and comparisonExists. equals now names exactly one of expected
or comparisonSource: control validation and the command schema reject an equals with neither. No other operator
takes a comparisonSource.

Migration:
A recipe without comparisonSource means what it meant. No recipe or manifest in the repository used equals with
neither expected nor comparisonSource. A control agent built before this change rejects equals with comparisonSource
at command validation; equals is a baseline operator, so the capability preflight does not gate the new form. An
agent and a recipe that uses the form ship together.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the equals assert operator.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-assert-operators.test.ts packages/tests/shared-test/rallar-bb-test-set-operator-admission.test.ts packages/tests/shared-test/rallar-bb-runtime/result-release.test.ts
```

```text
Title: a gte assert may compare two evidence paths
Date: 2026-11-15
Owner: ALM lane determinism 2-ii, Task 30

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA (assert)
- validateRallarBlackBoxTestCommand assert branch

Old shape:
assert.comparisonSource was accepted only with operators equals and sameUniqueStringSet. gte took an expected number.

New shape:
assert.operator gte with comparisonSource (and no expected) passes only when both paths exist, both hold numbers, and
the source's number is at or after the compared one; a non-number on either side fails without coercion. The result
value carries comparisonActual and comparisonExists. gte with both expected and comparisonSource is rejected.

Migration:
A recipe without comparisonSource means what it meant. A control agent built before this change rejects gte with
comparisonSource at command validation; gte is a baseline operator, so the capability preflight does not gate the new
form. An agent and a recipe that uses the form ship together.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the gte comparison.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-assert-operators.test.ts packages/tests/shared-test/rallar-bb-test-set-operator-admission.test.ts
```

```text
Title: stats.rallar.alm.publication carries the publication figures
Date: 2026-11-16
Owner: ALM publication figures

Change type:
- Compatible addition to a result value; a stricter decode of recorded stats

Affected schemas:
- None: the recipe schema and the control validator are unchanged; the stats result value and its decoder change

Old shape:
stats.rallar.alm.publication was { lanes, streams, staged, stagedBytes, limits, counters } and named no figures.

New shape:
stats.rallar.alm.publication also carries figures: { selectionAgeMs, selectionToAdmissionMs, drainMessagesPercent,
drainBytesPercent, submittedOpportunities, missedOpportunities, unrecordedSamples }, the first four bounded histograms
(D651). A page answer without figures, with a histogram on bounds other than the stage declares, or with a bad
histogram field, fails the stats command, naming each bad field under publication.figures.

Migration:
None for recipes. A recorded stats event from before this change no longer decodes and is skipped, so re-reading an
older artifact reports no-readings for its ledger. A page and a harness that read figures ship together.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the figures; alm-observation-artifact.md the ledger readings' decode.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-runtime/stats.test.ts
```

```text
Title: fault.inject may name a seeded loss or a seeded jitter
Date: 2026-11-18
Owner: ALM platform fault steps

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (fault.inject branch)
- validateRallarBlackBoxTestCommand fault.inject action

Old shape:
A transport fault.inject named action "drop", "not-ready" (ws only), "backpressure", { delayMs } (ws only) or
{ rewrite } (rtc only).

New shape:
A transport fault.inject may also name { loss: { ratio, seed } } on either carrier, which drops the share ratio (above
0, at most 1) of the matching frames, or { jitter: { minDelayMs, maxDelayMs, seed } } on ws, which delays every
matching frame by a whole number of milliseconds within its bounds (D667). The seed alone decides which frames and how
long. remaining counts the frames the fault acted on.

Migration:
None: existing recipes validate and read as before. Two validation messages now name loss and jitter among the
actions.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes both actions and how the carriers differ.

Verification:
npx vitest run packages/tests/shared-test/alm-seeded-fault-contract.test.ts packages/tests/shared/transport-faults
```

```text
Title: a transport fault.inject result says what its fault acted on
Date: 2026-11-18
Owner: ALM fault proofs

Change type:
- Compatible addition to a result value (fail-closed on a runtime provider that answers no counts)

Affected schemas:
- RallarBlackBoxTestFaultInjectResultValue (the fault.inject command result)
- BlackBoxRallarRuntime.injectFault (the page runtime's answer)

Old shape:
fault.inject returned { faultId, injected: true } on every carrier, and the page runtime's injectFault answered nothing.
No recipe could read what a fault did.

New shape:
A transport fault.inject (ws or rtc) returns { faultId, injected: true, acted }, where acted is
{ drop, delay, rewrite, "not-ready", backpressure }: how many frames the fault of that faultId has acted on so far, read
after the injection. A storage or product-socket fault.inject returns { faultId, injected: true } as before. The page
runtime's injectFault answers the counts for a transport fault and null for the two others.

Migration:
None for recipes. A browser Rallar runtime provider must answer the counts from injectFault for a transport fault: an
answer without them fails the command as an invalid runtime result.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes acted and how a recipe asserts a floor on a release.

Verification:
npx vitest run packages/tests/shared/transport-faults/to-transport-fault-acted-counts.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts packages/tests/shared-test/rallar-browser-runtime/messaging.test.ts
```

```text
Title: messages.received may claim that a payload field ascends
Date: 2026-11-18
Owner: ALM fault proofs

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (messages.received branch)
- validateRallarBlackBoxTestCommand messages.received
- RallarBlackBoxTestMessagesReceivedResultValue

Old shape:
messages.received named connection, typeId, msgId, count, absent and windowMs, and reported a count and each copy's
identity. No recipe could claim the order in which copies arrived.

New shape:
messages.received may also name ascendingBy, a field of each copy's payload. The command then also requires that field
to be a finite number in every matched copy and to ascend strictly in arrival order; its result and diagnostic carry
ascending (boolean). A met count with a failed order ends RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_ASCENDING. A blank
ascendingBy is refused by the schema and by command validation; ascendingBy beside absent: true by command validation.

Migration:
None: a command that names no ascendingBy validates, runs and reports as before.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the claim and its failure code.

Verification:
npx vitest run packages/tests/shared-test/alm-received-order-contract.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: messages.received may bound a presence count by its progress
Date: 2026-11-23
Owner: ALM conformance lane

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (messages.received branch)
- validateRallarBlackBoxTestCommand messages.received
- RallarBlackBoxTestMessagesReceivedResultValue

Old shape:
messages.received ended a presence count only when its count was met or its windowMs closed, so a recipe whose copies
arrive at a runner-dependent pace had to size windowMs for the slowest runner and waited out that whole window when
the copies stopped.

New shape:
messages.received may also name stallMs, a positive integer of milliseconds. A presence count then also fails once
stallMs passes with no new copy since the command started or since its latest copy, with
RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_RECEIVED and a message that names the stall window; its result and diagnostic
carry stall: { stallMs, stalled }. A stallMs that is not a positive
integer is refused by the schema and by command validation; stallMs beside absent: true by command validation.

Migration:
None: a command that names no stallMs validates, runs and reports as before.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the stall window.

Verification:
npx vitest run packages/tests/shared-test/alm-received-stall-contract.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: a loop child may carry the agent's clock as {loop.atEpochMs}
Date: 2026-11-26
Owner: ALM publication workload family

Change type:
- Runtime semantic change (a new loop placeholder; an agent built before it leaves the text in place)

Affected schemas:
- None: the recipe schema and the control validator are unchanged; a placeholder is text in any string of a loop child

Old shape:
A loop wrote {loop.index}, {loop.iteration}, {loop.elapsedMs} and {loop.commandIndex} into the strings of a child
command. No placeholder was an absolute time, so a child could not carry the moment it was sent.

New shape:
A loop also writes {loop.atEpochMs}: the agent's clock in epoch milliseconds when the child is resolved, from the same
clock read as {loop.elapsedMs}. A string that is exactly the placeholder becomes that number; inside a longer string
it is written as text. A wait.timeoutFrom reference is still keyed only by the first four placeholders.

Migration:
None for existing recipes. An agent built before this change does not know the placeholder and leaves the literal
text {loop.atEpochMs} in the child command, with no validation issue and no failure. A recipe that reads the stamp as
a number must therefore check on the receiving side that it is one.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md lists the placeholder and names the four a wait.timeoutFrom reference accepts;
ai-recipe-prompt-guide.md lists it for paced send loops.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-runtime/loop-epoch-placeholder.test.ts
```

```text
Title: messages.received may read the age of the copies it matched
Date: 2026-11-26
Owner: ALM publication workload family

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (messages.received branch)
- validateRallarBlackBoxTestCommand messages.received
- RallarBlackBoxTestMessagesReceivedResultValue

Old shape:
messages.received named connection, typeId, msgId, count, absent, ascendingBy, stallMs and windowMs. Its result named
each matched copy's identity and dropped the instant the agent recorded it, so no recipe could read how old a copy was
when it arrived.

New shape:
messages.received may also name ageFrom, a top-level field of each copy's payload that holds the epoch in milliseconds
at which the copy was sent. Its result and diagnostic then carry sampleAge: { from, ageMs, unrecordedSamples }. ageMs
is a bounded histogram on AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS with one sample per matched copy, the agent's clock when
its event log recorded the copy less the number at that field. A copy with no finite number there, or stamped after it
arrived, counts in unrecordedSamples and is never clamped, so ageMs.count + unrecordedSamples equals observed. The
reading fails no count. A blank ageFrom is refused by the schema and by command validation; ageFrom beside
absent: true by command validation.

Migration:
None: a command that names no ageFrom validates, runs and reports as before, with no sampleAge. A recipe that names
ageFrom dispatched to an agent built before this change is refused at command validation as an unsupported field. A
sender built before {loop.atEpochMs} leaves that text in the payload, which this reading counts as unrecorded.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the reading, its two clocks and what it leaves unrecorded; the messages.received
capability description names ageFrom and sampleAge.

Verification:
npx vitest run packages/tests/shared-test/alm-received-sample-age-contract.test.ts packages/tests/shared-test/alm-received-sample-age.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: the observation's inbound direction counts promoted deliveries
Date: 2026-11-27
Owner: ALM conformance lane

Change type:
- Runtime semantic change (a derived observation field renamed; what it counts widened)

Affected schemas:
- None: the recipe schema and the control validator are unchanged; the observation artifact's inbound direction
  changes

Old shape:
Each measured inbound direction named promotedReleases, the sum of the drains' promoted: the buffered releases its
batches ran right after their predecessor (D190).

New shape:
Each measured inbound direction names promotedDeliveries, the same sum, which now counts every delivery its batches
ran by hand-on, a buffered release or an in-order delivery, because a delivery of the same track completed earlier
in that batch and the track's next slot named it (D190, D785). effect-drain.promoted keeps its name and type.

Migration:
None for recipes. A reader of an observation artifact written before this change finds the old name,
promotedReleases.

Golden corpus updates:
None.

Prompt/documentation updates:
alm-observation-artifact.md describes promotedDeliveries; runtime-diagnostic-contract.md what promoted counts;
schema-and-capabilities.md the buffered-track cell's promoted wait.

Verification:
npx vitest run packages/tests/shared-test/alm-observation-regime.test.ts
```

```text
Title: messages.send may observe the refusal of its call
Date: 2026-11-27
Owner: ALM conformance lane

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (messages.send branch)
- validateRallarBlackBoxTestCommand messages.send
- RallarBlackBoxTestMessagesCallRefusalResultValue

Old shape:
A messages.send whose call the product refused with a validation error failed the command with
RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT, and only the error's name and message crossed the page boundary, so no
recipe could read which issue the product refused the send with.

New shape:
messages.send may name observe: 'call-refused', its only value. The product's validation refusal of the call is then
the command's value, { handleId, carrier, callRefusal: [{ path, code }] }, every issue in the product's order and
without its message text; such a send opens no handle. A call that opens a handle fails the command with
RALLAR_BLACK_BOX_ALM_SEND_NOT_REFUSED; any other failure fails it as it fails an ordinary send. Another value is
refused by the schema, by command validation and by the page; observe beside replayOnCarrier by command validation
and by the page.

Migration:
None: a send that names no observe validates, runs and reports as before. A recipe that names observe dispatched to
an agent built before this change is refused at command validation as an unsupported field.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field, its value and its failures; the messages.send capability description
names observe call-refused.

Verification:
npx vitest run packages/tests/shared-test/alm-send-call-refusal-command.test.ts packages/tests/shared-test/rallar-browser-runtime/call-refusal-witness.test.ts packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts
```

```text
Title: clock.offset measures an agent's clock, and clockFrom puts stamps and ages on the API's
Date: 2026-12-22
Owner: ALM publication workload family

Change type:
- Compatible optional addition (a new command kind and an optional field on two commands)

Affected schemas:
- RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA and RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (clock.offset, loop and
  messages.received branches)
- validateRallarBlackBoxTestCommand clock.offset, loop and messages.received
- RallarBlackBoxTestMessagesReceivedResultValue (sampleAge.clock)

Old shape:
{loop.atEpochMs} was the sending agent's clock and messages.received read an age as the receiving agent's clock less
that stamp, so between two machines every age held their offset, and an agent behind the sender recorded none.

New shape:
clock.offset, with no field of its own, returns { reference, offsetMs, uncertaintyMs, measuredAtEpochMs } from
several GET /api/time, or fails with no value. A loop and a
messages.received with ageFrom may name its commandId as clockFrom: the loop's {loop.atEpochMs} and the count's
arrivals are then on the API's clock, and sampleAge holds clock: { toleranceMs, zeroedSamples, lowestAgeMs }. A blank clockFrom is refused by the schema and by command validation; clockFrom without ageFrom on a
messages.received by command validation. A clockFrom that names no measured offset fails the command that names it.

Migration:
None: a recipe that names neither validates, runs and reports as before, with no sampleAge.clock. A recipe that uses
them dispatched to an agent built before this change is refused at command validation.

Golden corpus updates:
The corpus holds one clock.offset, as it holds every command kind.

Prompt/documentation updates:
schema-and-capabilities.md describes the command, the field and the ages recorded as 0; the capability descriptions
name them.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-clock packages/tests/shared-test/alm-publication-workload/publication-workload-clock.test.ts packages/tests/shared-test/rallar-bb-test-schema.test.ts
```

```text
Title: fault.inject may withhold what the product socket receives
Date: 2026-12-23
Owner: ALM conformance lane

Change type:
- Compatible optional addition

Affected schemas:
- RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA (fault.inject, product-socket branch)
- validateRallarBlackBoxTestCommand fault.inject

Old shape:
A fault.inject on the product-socket carrier took action close or reopen. No fault could lose a frame a page receives.

New shape:
The product-socket carrier also takes action { withholdReceived: <text> }, which keeps every frame the product socket
receives that contains the text from the page, and action receive-all, which ends it. A withheld frame is never
handed over. The text must be non-empty; any other field in the object is refused.

Migration:
None: close and reopen validate and run as before. A recipe that names a new action dispatched to an agent built
before this change is refused at command validation.

Golden corpus updates:
golden-compatibility-corpus.json holds a product-socket withhold beside the product-socket close.

Prompt/documentation updates:
schema-and-capabilities.md describes both actions; the fault.inject capability description names them.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts packages/tests/shared-test/rallar-browser-runtime/product-socket-receive-fault.test.ts packages/tests/shared-test/rallar-browser-runtime/messaging.test.ts
```

```text
Title: messages.received states an ordered copy's sequence
Date: 2026-12-22
Owner: ALM conformance lane

Change type:
- Compatible optional addition (an optional field on each entry of a result value)

Affected schemas:
- RallarBlackBoxTestMessagesReceivedResultValue (received[].seq)

Old shape:
received[] held { msgId, traceId, corrId, transport }, so a recipe could claim an order only by a field its own payload
carried.

New shape:
received[] also holds seq, the copy's sequence on its sender's track, for a message its sender ordered; it is absent for
any other. A received message event's data states it after payload. A seq that is no number fails the command as an
invalid runtime result.

Migration:
None: a recipe that does not read received[].seq runs and reports as before.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field and the event's key order.

Verification:
npx vitest run packages/tests/shared-test/rallar-bb-test-alm-commands.test.ts packages/tests/shared-test/rallar-browser-runtime/messaging.test.ts packages/tests/shared-test/alm-conformance-ordered-track-rate-gap-request.test.ts
```

```text
Title: a page states a message's own deadline and may rejoin after its server clock ended
Date: 2026-12-24
Owner: ALM severe-environment profile

Change type:
- Compatible optional addition (a field on two page events, a page-validated connect field and its diagnostics)

Affected schemas:
- None: the recipe schema and the control validator treat rtc.connect.rallar as a free record, and no result value
  changes

Old shape:
No page event carried a message's deadline. A page that only received stayed away once its server clock ended its
connection.

New shape:
A typed received message event's data states expiresAtMs after seq and before traceId and corrId, and
rallar.browser.messages.send_completed states it last. rtc.connect.rallar.rejoin may be 'after-suspension' or 'none'.

Migration:
None: a connect that names no rejoin, or none, runs and reports as before. An agent built before this change ignores
the field.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field, the rallar.browser.rejoin diagnostics and the event's key order.

Verification:
npx vitest run packages/tests/shared-test/rallar-browser-runtime/rejoin-after-suspension.test.ts packages/tests/shared-test/rallar-browser-runtime/messaging.test.ts packages/tests/shared-test/rallar-browser-runtime/delivery.test.ts
```

```text
Title: a connect may ask again for its room join, and comes back from a page hidden meanwhile
Date: 2027-01-01
Owner: rallar-bb-test hosted runs of 50 to 100 players

Change type:
- Compatible optional addition (a page-validated connect field, a field of five page events and one diagnostic)

Affected schemas:
- None: the recipe schema and the control validator treat rtc.connect.rallar as a free record, and no result value
  changes

Old shape:
A connect asked for its room join once. A connect with rejoin 'after-suspension' failed when its page was hidden
meanwhile.

New shape:
rtc.connect.rallar.roomJoinAttempts may be a whole number of at least 1. The room-join phase events of a connect state
data.roomJoin { answered503, askedAgain, durationMs }, as do rallar.browser.rejoin.attempt_failed and completed. With rejoin 'after-suspension' a connect that failed on a page
hidden or offline meanwhile states rallar.browser.rejoin.connect_interrupted and ends connected once the page is back.

Migration:
None: a connect that names neither field asks once and fails as before. An agent built before this change ignores the
new one.

Golden corpus updates:
None.

Prompt/documentation updates:
schema-and-capabilities.md describes the field, data.roomJoin and the new diagnostic.

Verification:
npx vitest run packages/tests/shared-test/rallar-browser-runtime/room-join-attempts.test.ts packages/tests/shared-test/rallar-browser-runtime/rejoin-after-suspension.test.ts
```
