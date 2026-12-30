# Rallar Group Formation Architecture

This document describes how a Rallar group forms: the authoritative formation lifecycle a group
moves through, the policy document that drives it, how admission, the manager role, the activation
criterion, and pre-activation data gating enforce that policy server-side, what the read surface
exposes, and which black-box recipes verify each behaviour. The choice to ship this layer,
and the alternatives it refuses, are summarized in `docs/architecture.md`.
`docs/rallar-group-lifecycle-cutover-runbook.md` covers deploying it:
the layer ships as a hard cutover, and durable rows written before it cannot be decoded after it.

The property that makes the whole layer safe to ship is this: **a group created without a
`lifecyclePolicy` is the `optimistic` preset, which is exactly the behaviour groups had before the
layer existed.** Formation collapses to zero length, the group is active at creation, admission
stays open, and application data flows. Every other preset is a departure from that default. A
create that omits the policy stores the `optimistic` document, so every enforcement point below reads
a stored policy.

## Intent And Observation

A group answers three independent questions, owned by three independent layers:

| Layer                    | Question                                          | Where it lives                                                                          |
| ------------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Business lifecycle       | Does the group exist as a business object?        | `Group.status`: `active` / `archived` / `deleted`                                       |
| Formation intent         | What is the group supposed to be doing right now? | `Group.lifecycleState` plus the formation fields on the aggregate, driven by the policy |
| Connectivity observation | How connected is the group actually?              | The readiness fraction, computed at read time and never stored                          |

Intent is authoritative. Every change to it is an AppInbox mutation with authorization, idempotency,
and typed rejections, exactly like every other group mutation. Observation is pure: the readiness
derivation (`packages/shared/api/group-lifecycle/activation-status/compute-group-formation-reading.ts`)
takes a planned overlay, RTT evidence, and a clock, and returns a fraction beside the evidence
watermark that fraction was counted from. It feeds the activation criterion, the formation view and
the status projection, and decides nothing itself. The watermark is nested rather than folded into
the readiness so publishing it stays a deliberate act: `GroupFormationView` serializes the readiness
straight to the wire, and a causal-ordering token has no business on that response.

The one place observation influences intent is deliberately narrow: the criterion evaluator may
_petition_ a transition by enqueueing a command. That command goes through AppInbox like any other:
the compute re-checks that the transition is legal from the group's current `lifecycleState`, and
the request id pins the decision to the epoch the petition observed, so a repeated decision is an
idempotent replay and a petition that lands after the group left the transition's source states is
a `lifecycle-transition-invalid` rejection. Compute checks the formation epoch and exact planned-layout identity again. A stale petition
cannot advance a later attempt. Readiness remains observation, never authority.

## Lifecycle States And Transitions

Formation intent has seven states. The eight application commands share one initiator policy:

| Command            | From                     | To                                             |
| ------------------ | ------------------------ | ---------------------------------------------- |
| `start`            | dormant                  | forming                                        |
| `plan`             | forming; planned         | planned (replan preserves epoch/electorate)    |
| `connect`          | planned; reconfiguring   | connecting; reconnecting                       |
| `activate`         | connecting; reconnecting | active                                         |
| `reconfigure`      | active                   | reconfiguring when held; active when apply     |
| `reset`            | any stage                | dormant, halted; clears layouts/attempt series |
| `pause` / `resume` | any stage                | same stage; halted / flowing transport         |

The internal `fail-formation` command lands by the attempt budget. An unexhausted failure follows the
table: connecting returns to forming, reconnecting returns to active with the accepted layout
retained, and only the forming landing arms bounded automatic retry. The attempt that spends the
budget parks the group in dormant instead (product decisions 35 and 37) — a closed lobby therefore
stays closed (product decision 38), no retry is armed, and only `reset` then `start` opens a new
series. The landing moves nothing else: transport stays as it was, because closing the valve is
`reset`'s (product decision 36). Other source states produce the typed
`lifecycle-transition-invalid` denial.

### The aggregate fields

Every group carries these required fields (`packages/shared/api/group-types.ts`), in every group
response and in every WS delta envelope:

- `lifecycleState` — `phased` formation creates the group `forming`; `immediate` formation creates
  it `active` (`create-initial-group-mutation.ts`).
- `formationEpoch` — a monotonic counter starting at `0`, advanced by stage changes. Idempotent plan, apply reconfigure and transport commands preserve it. Joins never advance it. Manager election and the formation timers key on it.
- `formationElectorate` — the active member principal ids pinned at the last epoch boundary.
  Creation pins `[creator]`; epoch boundaries re-pin it to the active roster read in the same mutation.
- `establishmentStartedAtEpochMs` — set on connect into connecting/reconnecting, cleared by
  failure/reset. Held planning stages do not start clocks or evaluate deadlines.
- `formationAttemptCount` — incremented by failure; activation and reset clear the series.
- `transportState` — flowing or halted independently of lifecycle stage.
- `acceptedLayoutIdentity` — the last accepted layout; reconfiguration preserves it until replacement.
- `memberPolicy` — the member tier of the lifecycle policy (`maxConcurrentEdgeSetups`, `transports`),
  resolved once at creation; the browser bounds its own concurrent RTC setups per group from it.
- `lastFormationOutcome` — `null` until the criterion first decides, then the recorded decision:
  `{ outcome: 'activated' | 'activated-degraded' | 'below-floor', observedRate, atEpochMs,
  formationEpoch }`. Operator activation records nothing; only criterion-commanded transitions do.

Every transition writes the aggregate under compare-and-set, bumps `snapshotVersion`, and emits a
`group-updated` event. Its payload is empty except for `reconfigure` and `reset`, which carry
`{ topologyReplanOrigin: 'commanded' }` so their topology follow-up is not held as automatic work.
There is no lifecycle-specific event type.

### Who may command a transition

`canCommandGroupLifecycleTransition` in
`packages/shared-server/rallar-system/group-state/policy/group-lifecycle-policy.ts`
decides in order: the actor must be an active member (`member-not-active`, or the blocked-member
denials), then the policy's `initiator` decides authority, then the transition must be
legal from the current state, and a `start` on a spent series is denied
`formation-attempts-exhausted`. The first two questions are `canCommandGroupAuthority` in the same
file — one initiator policy governs every application-facing group-authority command, so the
transport valve asks the same two and adds no third.

| `initiator`   | Who may command                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `any-member`  | An active owner or admin; any other active member → `forbidden-role`. The value's name is wider than its rule (see note below and [D1466](decisions/alm/d1466.md)). |
| `manager`     | A resolved lifecycle manager. No manager resolves → `lifecycle-manager-unavailable`; a non-manager → `forbidden-role`.                                              |
| `server-auto` | No principal, ever (`forbidden-role`), owner included. Among the presets only `drop-in-social` uses it, and its `immediate` formation never phases.                 |

Under `any-member` only an active owner or admin may issue a group-authority command; server-driven
formation and activation never pass through this gate (they carry an internal authority that bypasses
it), so automatic formation is unaffected. The enum value keeps the name `any-member` though its rule
is now owner/admin-only, and a group row stored before this change still carries that value and reads
under the same rule ([D1466](decisions/alm/d1466.md)).

`validateGroupLifecyclePolicy` rejects the `server-auto` combinations that could never advance:
`server-auto-requires-automatic-trigger` when a `phased` group's plan or connect trigger is
`manual`, and `server-auto-requires-automatic-activation` when its `activation.mode` is. Both are
the same deadlock — `server-auto` denies every principal, so a boundary only a principal could
cross is one the group would wait at forever. A `phased` `server-auto` policy whose triggers and
activation are all automatic is accepted, because the automation can advance it — unless its
`topology.replanning` is `commanded`, which `server-auto-cannot-command-replanning` rejects for the
same reason.

`fail-formation` has no HTTP route. The `formation-criterion` authority permits only activate/fail
with observed evidence. Retry plan/connect use `formation-automation`; topology publication cannot
borrow either authority.

### Held planning and dialing stages

Dormant and forming suppress topology planning; planned and reconfiguring hold the candidate without
dialing it. By stage, the layouts a room dials are: dormant, forming and planned, none; connecting, the planned layout;
active, the accepted and the planned layout, so an active room dials the edges of its published planned
layout before that layout is promoted; reconfiguring, the accepted layout only; reconnecting, both. Beside the
accepted layout a planned layout counts only while it dominates it: one the accepted layout has reached or passed is
neither dialled nor awaited, whatever the planned slot still holds. Connect freezes that exact candidate in connecting/reconnecting until activation, failure
or reset. Browser dial gates enforce these distinctions, including cold-cache/bootstrap paths.
Accepted traffic remains usable during reconfiguration; the separate transport valve can halt it.

The safety baseline is never phase-gated: membership mutations, presence, and WS connectivity work
in every state, including a group that never leaves `forming` (membership and presence:
`packages/tests/shared-server/rallar-system/group-state/group-lifecycle-safety-baseline.test.ts`; WS connectivity
while forming: the `openAliceWs` and `formingTopologyHydrationArrives` steps of
`api-v1-group-lifecycle-transitions` and the `…SendReachesAliceWhileForming` relays of
`api-v1-group-data-policy`). Phases gate establishment work and the app-visible `active` signal,
never the ability to be in the group.

### What a plan covers

A plan covers the sessions the group's `activeSessions` lists when its layout is computed, not its
members. `plan` computes no layout itself: it moves the stage and queues presence-summary work, and
the topology work that follows lays out the sessions the summary lists when that work runs
(`toTopologyPlanningGroup` in `canonical-topology-planning-input.ts`). A presence write answers
before the summary lists its session, so a session can answer `200` and still be missing from a
layout computed meanwhile. The caller waits for `activeSessions` before `plan`:
`rooms.waitForPresence` counts it, a join waits only for the caller's own session, and the member
list says nothing about presence. The formation view's `pendingPresenceSummaryWorkCount` counts the
summary work still queued.

`connect` dials the layout it names. It fences the formation epoch and the layout's identity, not
the roster, so a session the group lists after that layout was computed has no edge in it. A replan
that lands while the group is still `planned` supersedes the layout, and the `connect` naming it is
refused `group-connect-planned-layout-superseded`. Once `connect` commits, `connecting` freezes the
layout and its edges alone decide activation. A session the layout leaves out has none of those
edges, so it does not hold activation back, and a layout that lists one session has no edges at all
and reads trivially ready. Under `auto` and `debounced` replanning the `active` group replans and
adds the session. Under `commanded` replanning (the `match` preset) the automatic replan is held, so
the session stays without an edge and the formation view reads `layoutStale: true` with
`remediation: 'awaiting-application'`. No automatic trigger repairs it: presence changes and RTT
reports are automatic-origin work, which is held before it is queued, or frozen by the planner when
it reaches it; the formation deadline acts only while the group is `connecting` or `reconnecting`;
and a drain, the one commanded-origin follow-up a session can cause, replans only for a relay of the
accepted layout. A relay's drain plans a layout over the listed sessions that are not draining,
which includes the left-out session, but that layout is accepted only under the `apply` landing;
under `hold` (the `match` preset) it stays a planned candidate and the room stays stale. The repair
is a lifecycle `reconfigure`, which replans over the listed sessions that are not draining, then a
`connect` of the layout it publishes. A hold-landing `reconfigure` advances the formation epoch,
which elects the manager again, so the `connect` can be refused `forbidden-role` to the principal
that sent the `reconfigure`; the principal the view then names in `managerPrincipalIds` sends it.
That hand-over is the code's path; no probe has run it. The contract is ruled in D1100
([`docs/decisions/alm/d962-onwards.md`](decisions/alm/d962-onwards.md#d1100)).

### Recipes

The lifecycle recipe covers explicit plan, publication, connect and activate, plus reconfiguration
and initiator denials. Managed scale recipes use the same publication-fenced lifecycle commands.

## The Policy Document

`GroupLifecyclePolicy` (`packages/shared/api/group-lifecycle/group-lifecycle-policy.ts`) has formation
and initiator choices plus six policy sections. Every field is required once normalized.

| Section         | Fields                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `formation`     | `'phased'` \| `'immediate'`                                                                                               |
| `initiator`     | `'manager'` \| `'any-member'` \| `'server-auto'`                                                                          |
| `manager`       | `selection`, `assignedPrincipalIds`, `count`, `succession`                                                                |
| `establishment` | `transports`, `maxConcurrentEdgeSetups`, `planTrigger`, `connectTrigger`                                                  |
| `activation`    | `mode`, `successRate`, `minimumViableRate`, `deadlineMs`, `maxFormationAttempts`, `strictConfirmation`                    |
| `admission`     | `mode`, `untilEpochMs`, `untilMemberCount` (`null` means the window does not apply)                                       |
| `topology`      | `replanning`, `reconfigureLanding`, `debounceWindowMs`, `maxReplanWaitMs`, `reshapeMinIntervalMs`, `reshapeMaxIntervalMs` |
| `data`          | `preActivationAppData`: `'allowed'` \| `'blocked-until-active'`                                                           |

`topology.reshapeMinIntervalMs` and `topology.reshapeMaxIntervalMs` bound the reshape gate of an
`active` room: what it holds, where it applies and how a hold is released are in
[the reshape gate section](rallar-convergent-state-and-rtc-topology.md#reshape-gate).

`topology.replanning` is enforced at two gates that take the planner's decision on the same stored
facts. The planner (`resolveTopologyPlanAction`) freezes automatic work for an `active` group whose
planned slot holds an active layout when the mode is `commanded` or the policy is unreadable. The
presence-summary enqueue (`resolveTopologyReplanEnqueue`) asks the planner the same question before
the work is queued and holds what it would freeze, so `pending` never reports a replan the policy
forbids and no frozen cycle is paid for. It never holds an inactive group's removal publication, a
delta that can still merge into a queued row, or the commanded-origin follow-ups of the lifecycle
`reconfigure` and `reset` commands. (The topology-inbox `reconfigure` route still enqueues its work
as automatic origin, so under `commanded` the planner freezes it; only the lifecycle `reconfigure`
replans on command.) Staleness follows product decision 11 by derivation (implementation decision
I27): the accepted layout is always a promoted planned layout, so the formation view reads it as
stale when its identity differs from the planned slot's or when the planned slot's stored
topology-input fingerprint differs from the authority's fingerprint computed at read time. The
fingerprint covers the present appointed director, so a director appointment after activation
moves it: a `commanded` group then reads `layoutStale` until a commanded replan roots the layout at
that director. It covers the dead-link
reports in force too, and a room that its policy or stage holds follows none: a layout planned with a
report before the room was held reads `layoutStale` until the next commanded replan.

The replan window (product decision 31, `resolveTopologyReplanWindow`) is decided on the same
consulted policy: `debounced` coalesces under the policy's `debounceWindowMs` and replans no later
than `maxReplanWaitMs` after the first change of a series; `auto` carries no policy window and keeps
the server's `topology.recompute.formationDebounceMs`, bounded by `topology.recompute.formationMaxWaitMs`
(D274), so it replans on the first opportunity after a change and a stream of changes cannot defer it
past that bound; `commanded` coalesces its commanded follow-ups under the policy window; a stage
outside the policy and an unreadable policy keep that bounded server window. The canonical
coalesced-work computation puts the series anchor (`windowOpenedAtEpochMs`) on every row, keeps it
through each merge, and restarts it for a successor row or revived terminal row. Readers require
that current shape directly; there is no predecessor-format decoder. A queued replan of a live
planned layout is floored at the layout's last write plus the queued-replan floor
`GROUP_MINIMUM_LAYOUT_AGE_MS` (1 000 ms), decided when the change is queued. The change that brings the present members up to the group's expected
member count — its `maxMembers`, or the consulted policy's `admission.untilMemberCount` when that
closes first — is due at once, and its series carries the `expected-members-arrived` reason so later
changes of that series no longer extend it (D288); the server's default bound is 4 500 ms. The change
that marks a present session draining is due at once in the same way, under the `session-draining`
reason, and its `session-draining` event carries `{ topologyReplanOrigin: 'commanded' }`, so it also passes the
hold of a group whose replanning policy is `commanded` (the `match` preset); the departure that follows stays
automatic work. The planner, its RTT pairs and its input fingerprint leave a draining session out
(`toTopologyPlanningGroup`), while authorization still counts it a member. A layout is delivered to
the sessions it names, so the draining session sees the layout without it only as the group's
`acceptedLayoutIdentity`; like every page whose named layout has not arrived (D1439), it keeps the layout it
holds and routes over it, here until it leaves
(`reconcileGroupSnapshotAcceptedLayout`, `isRoutedRoomLayoutOverlay`). RTT refreshes are the machinery's own work and are queued directly as
new rows, outside this window. A separate, longer age governs them: the RTT re-plan minimum layout
age `topology.planning.rttReplanMinimumLayoutAgeMs` (15 000 ms by default, the browser overlay
transition grace; `RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS`). An RTT refresh whose
topology inputs and presence are unchanged, and whose plan would replace an active layout younger
than that age, is held (`resolveRttReplanPromotion`): the work commits `held-young-layout`, the
stored layout and its fingerprint stay, and the criterion is petitioned with the stored layout. A
join, leave, leader, configuration or presence change promotes at once. A held refresh promotes at
the next RTT refinement, which the refinement gate allows no sooner than its 30 s interval floor.

The stage triggers (product decision 8, `establishment.planTrigger` and `connectTrigger`) ride the
durable formation timer, the same epoch-fenced outbox entry the deadline and retry legs use, and only
for `phased` groups (decision 17). The first entry into `forming` — creation of a phased group, or
`start` — arms a `plan` timer at the trigger's settle (`immediate` is due at once), consumed only
while the group is still at that formation epoch, where it submits the automation plan under
`formation-automation`. A plan that lands a candidate in a stage that holds one arms
the connect trigger's latch (`GroupConnectTriggerLatch`) with its settle
instant: `immediate` may connect as soon as the layout publishes, `after` from its settle on, when a
`connect` timer petitions the group's awaiting latches; `presence` from its fallback on, or sooner when its members hold live presence — the topology cycle
that every presence change reaches petitions the latch as satisfied — and `manual` arms nothing. A
re-plan behind a spent attempt latches regardless of trigger or formation mode, because it continues
a series the application already started. The `reconfigure` that opens `reconfiguring` arms the same
trigger, with one difference: it commands its own replan, so at arming time the planned slot still
holds the candidate it means to replace. Its latch names that candidate
(`supersedesLayoutIdentity`) and the petition refuses it, so the trigger dials the replan when it
publishes and never the layout the reconfigure replaced; a `plan` names nothing, because its own
replan may be skipped as unchanged and the standing candidate is then the one to dial. A deadline
that finds no live planned layout in a dialing stage fails that attempt at once, with no layout to
fence. A `forming` group's presence trigger plans through the same
cycle, under `formation-automation`.

`establishment.maxConcurrentEdgeSetups` reaches the browser as `Group.memberPolicy`, where each
member bounds the RTC setups it starts per group (product decision 18). `establishment.transports`
is carried the same way but read by nothing yet, and no server path reads either field.

### Presets

`group-lifecycle-policy-presets.ts` defines the four presets verbatim:

| Field                             | `optimistic` | `managed`               | `match`                        | `drop-in-social` |
| --------------------------------- | ------------ | ----------------------- | ------------------------------ | ---------------- |
| `formation`                       | `immediate`  | `phased`                | `phased`                       | `immediate`      |
| `manager.selection`               | `none`       | `creator`               | `elected-random-deterministic` | `none`           |
| `manager.count`                   | 1            | 1                       | 1                              | 1                |
| `manager.succession`              | `none`       | `next-by-selection`     | `next-by-selection`            | `none`           |
| `initiator`                       | `any-member` | `manager`               | `manager`                      | `server-auto`    |
| `establishment.transports`        | `rtc-and-ws` | `rtc-and-ws`            | `rtc-preferred`                | `rtc-and-ws`     |
| `maxConcurrentEdgeSetups`         | 64           | 32                      | 16                             | 64               |
| `activation.mode`                 | `manual`     | `threshold-or-deadline` | `threshold-or-deadline`        | `threshold`      |
| `activation.successRate`          | 0            | 0.95                    | 1                              | 0.8              |
| `activation.minimumViableRate`    | 0            | 0.5                     | 1                              | 0.25             |
| `activation.deadlineMs`           | 0            | 30 000                  | 20 000                         | 0                |
| `activation.maxFormationAttempts` | 1            | 3                       | 2                              | 5                |
| `admission.mode`                  | `open`       | `manager-approval`      | `closed`                       | `open`           |
| `admission.untilMemberCount`      | `null`       | `null`                  | `null`                         | 50               |
| `data.preActivationAppData`       | `allowed`    | `allowed`               | `blocked-until-active`         | `allowed`        |
| `establishment.planTrigger`       | `immediate`  | `manual`                | `manual`                       | `immediate`      |
| `establishment.connectTrigger`    | `immediate`  | `immediate`             | `manual`                       | `immediate`      |
| `topology.replanning`             | `auto`       | `debounced`             | `commanded`                    | `debounced`      |
| `topology.reconfigureLanding`     | `apply`      | `apply`                 | `hold`                         | `apply`          |
| `topology.debounceWindowMs`       | 500          | 500                     | 500                            | 500              |
| `topology.maxReplanWaitMs`        | 5 000        | 5 000                   | 5 000                          | 5 000            |
| `topology.reshapeMinIntervalMs`   | 15 000       | 15 000                  | 15 000                         | 15 000           |
| `topology.reshapeMaxIntervalMs`   | 60 000       | 60 000                  | 60 000                         | 60 000           |

`strictConfirmation` is `false` in every preset. Two preset facts are easy to misread:

- `match` elects `elected-random-deterministic`, not the design table's `elected-by-rank`, because
  no rank source exists (see [The Manager Role](#the-manager-role)). Its floor equals its success
  rate, which is how a caller asks for all-or-nothing: a planned edge that never reports holds the
  room back rather than letting it start degraded. That covers the sessions in the planned layout
  only. A listed session the layout leaves out has no edge to report, so it does not hold activation
  back, and under `commanded` replanning the room starts without it and keeps it out (see
  [What a plan covers](#what-a-plan-covers)).
- `drop-in-social`'s `activation.mode: 'threshold'` never evaluates. `immediate` formation creates
  the group `active`, `server-auto` denies every principal-commanded transition, and the criterion
  only runs in `connecting` or `reconnecting`. What the preset actually buys is the open-until-50
  admission window, which binds from creation.

### Absent policy

`CreateGroupRequest.lifecyclePolicy` is optional. When it is omitted the create command carries no
policy, the group is created `active`, and the create transaction writes
`createDefaultGroupLifecyclePolicy()` — the `optimistic` preset — to the policy store, so every later
reader gets `status: 'present'`. A group with no stored row at all (`status: 'absent'`) is not a
state the API produces; the mutation path, the admission path, the criterion evaluator and the
formation view fail it closed exactly like `corrupt`, and only the WS data gate (`'allowed'`) and
topology replanning (the preset's `auto`) read it as `optimistic`.
The equivalence is pinned once, not per tier: `api-v1-group-lifecycle-policy`
creates one group with `preset: 'optimistic'` and one with no policy and asserts the same formation
view and the same instant join for both.

### Normalization and clamping

Sparse input becomes a complete policy in `toNormalizedGroupLifecyclePolicy`, at the HTTP
request-to-command boundary (`group-mutation-command.ts`): the named preset — or the optimistic
default — supplies every omitted field, section by section, and every numeric field is clamped.
Clamping is silent and total, so no input produces an out-of-range document:

| Field                              | Range                         |
| ---------------------------------- | ----------------------------- |
| `manager.count`                    | 1 … 16                        |
| `maxConcurrentEdgeSetups`          | 1 … 256                       |
| `successRate`, `minimumViableRate` | 0 … 1 (non-finite → 0)        |
| `deadlineMs`                       | 0 … 600 000                   |
| `maxFormationAttempts`             | 1 … 16                        |
| `admission.untilEpochMs`           | 0 … `Number.MAX_SAFE_INTEGER` |
| `admission.untilMemberCount`       | 1 … 100 000                   |
| `topology.debounceWindowMs`        | 0 … 30 000                    |
| `topology.maxReplanWaitMs`         | 0 … 600 000                   |
| `topology.reshapeMinIntervalMs`    | 15 000 … 600 000              |
| `topology.reshapeMaxIntervalMs`    | 15 000 … 600 000              |
| trigger `settleMs`, `fallbackMs`   | 0 … 600 000                   |
| `presence` trigger `memberCount`   | 1 … 100 000                   |

Integers are truncated; a non-finite integer becomes the minimum.

### Validity

Contradictions between fields are a separate concern from clamping. `validateGroupLifecyclePolicy`
returns every issue at once as an `Either` and never throws:

| Issue code                                  | Rejects                                                          |
| ------------------------------------------- | ---------------------------------------------------------------- |
| `manager-initiator-without-manager`         | `initiator: manager` with `selection: none`                      |
| `manager-approval-without-manager`          | `admission.mode: manager-approval` with `selection: none`        |
| `assigned-selection-requires-principals`    | `selection: assigned` with an empty assigned list                |
| `manager-count-exceeds-assigned-principals` | `selection: assigned` with `count` over its non-empty list       |
| `viable-rate-above-success-rate`            | `minimumViableRate > successRate`                                |
| `threshold-mode-requires-positive-rate`     | a threshold mode with `successRate <= 0`                         |
| `deadline-mode-requires-positive-deadline`  | a deadline mode with `deadlineMs <= 0`                           |
| `strict-confirmation-unsupported`           | `strictConfirmation: true` (the ledger is not implemented)       |
| `server-auto-requires-automatic-trigger`    | `phased` + `server-auto` with a `manual` plan or connect trigger |
| `server-auto-requires-automatic-activation` | `phased` + `server-auto` with `activation.mode: manual`          |
| `server-auto-cannot-command-replanning`     | `topology.replanning: commanded` with `server-auto`              |
| `replan-window-exceeds-maximum-wait`        | `topology.debounceWindowMs > topology.maxReplanWaitMs`           |
| `reshape-minimum-interval-exceeds-maximum`  | `topology.reshapeMinIntervalMs > topology.reshapeMaxIntervalMs`  |

Transient zero-manager states are legal — an assigned manager who has not joined, or managers who
all left — because invite-and-accept recovers them; only permanently granterless or initiator-less
combinations are invalid.

On the wire the rejection is untyped by recorded decision: the create returns
`400 { type: 'api-mutation-failure', code: 'group-mutation-rejected' }` and nothing is
persisted (`strictConfirmationIsRejected`, `managerInitiatorWithoutManagerIsRejected`, and their
`404` read-backs in `api-v1-group-lifecycle-policy`). The issue codes exist only inside the mutation
compute and the policy repository. Typing this surface is an explicit deferred item.

### Storage

The policy is its own scoped document in the runtime-state namespace
`group-state:lifecycle-policies` (`group-state/persistence/group-lifecycle-policy-repository.ts`),
written in the group-create transaction beside the aggregate. The lifecycle enum and formation
fields — small, hot, read by every admission and activation decision — live on the aggregate so they
serialize with membership under compare-and-set; the policy is cold and near-static, so the residual
staleness of a separate read is tolerable.

There is no policy-update surface in v1. The document is written once at creation and every field is
effectively immutable.

A read has three outcomes: `absent`, `present`, or `corrupt` (identity mismatch, not an object, or no
longer coherent under `validateGroupLifecyclePolicy`). Every current group has a stored row; an
`absent` row fails closed like `corrupt` everywhere except the WS data gate and topology replanning.
`corrupt` fails closed at every consumer: a transition is rejected, a join or grant is rejected, the
data gate blocks, the criterion evaluator returns no command, and the formation view resolves no
managers. An unreadable stored policy never reads as permissive.

## Admission

Admission is a consent-and-timing overlay on the existing join gate. `joinMode` remains the
credential — how a principal proves entitlement (`open`, `invite-only`, `code`) — and
`canJoinGroup` in `group-state/policy/group-membership-admission-policy.ts` still runs first with its business-status guard, blocked-member
denials, and `maxMembers` cap. Only a join that passes it reaches the admission decision.

### The decision

`computeGroupAdmissionDecision` (`packages/shared/api/group-lifecycle/compute-group-admission-decision.ts`)
is pure over the admission policy, the lifecycle state, the active member count, whether the
principal holds an unexpired invite, and the clock. It decides in a fixed order:

1. `untilEpochMs` reached → deny `group-admission-deadline-passed`.
2. `untilMemberCount` reached (`activeMemberCount >= untilMemberCount`) → deny
   `group-admission-capacity-reached`.
3. `mode: open` → admit.
4. `mode: closed` → admit while `forming`, otherwise deny `group-admission-closed`.
5. `mode: manager-approval` → admit if invited, otherwise park.

The windows are decided first because they degrade any mode to closed once they pass.

### Binding phases

Admission binds on entry to the phase it names, not on activation, which is what keeps a group that
never activates honest about its limits:

| Mode or window                     | Binds                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------- |
| `manager-approval`                 | every state, from creation                                                        |
| `untilEpochMs`, `untilMemberCount` | every state, from creation                                                        |
| `closed`                           | every state except `forming`: the roster freezes when establishment begins, and a |
|                                    | below-floor return to `forming` re-opens the lobby, but the attempt that spends   |
|                                    | the budget lands in `dormant`, where it stays closed (product decision 38)        |

`api-v1-group-admission-windows` pins each row: `untilMemberCount: 1` on a `phased` group that never
activates denies the second join (`capacityWindowBindsWithoutActivation`); a leave under the window
re-opens it (`leaveReopensTheCapacityWindow`); an elapsed `untilEpochMs` denies
(`deadlineWindowClosesJoins`) and an open one admits; `closed` admits while forming
(`closedAdmitsWhileForming`), denies during establishment and after activation, and keeps denying
once the spent series parks (`theSpentSeriesKeepsTheLobbyClosed`). `api-v1-match-preset` pins the
same `closed` behaviour composed with the rest of the match preset, down to
`exhaustionKeepsTheClosedLobbyClosed`.

### `pending`: the consent-mirror of `invited`

Membership completion is two consents. An `invited` row is the group's consent waiting for the
principal's; a `pending` row is the principal's consent waiting for the group's. `pending` is the
sixth `GroupMemberStatus` (`'invited' | 'pending' | 'active' | 'left' | 'removed' | 'banned'`),
with `joined: null`, never client-suppliable, computed only by the admission decision. Parking emits
`member-admission-requested`.

Because every existing `status === 'active'` filter excludes it, a pending member cannot connect
presence, send room messages, count toward `activeMemberCount` or the admission windows, enter the
formation electorate, or resolve as a manager. Their read visibility is the invite tier: a full
snapshot read is denied `group-policy-denied` with `details.visibility: 'invite'`
(`pendingReadVisibilityIsLimited`).

**Both join surfaces take the same decision.** The join route and self-upsert activation
(`PUT …/members/{self}` with `status: 'active'`) both resolve through `resolveAdmittedMemberStatus`
(`compute-group-admission-mutation.ts`), so parking cannot be bypassed by switching endpoints. A
parked joiner's response is `200` with a redacted snapshot. A mutation answers every caller who is not an active member
so (`toMembershipScopedGroupSnapshot`, applied in `to-group-state-response.ts`): the aggregate facts with
`ownerPrincipalId`, and at most their own row. There are no sessions, grants, electorate or guest invitation;
`metadata` holds the directory listing setting at most; a stamp the caller did not write keeps its time and names the
service as its actor; and `invitedByPrincipalId` is null. A repeated accepted request (the same request id) returns its
original answer. Presence differs: a new connect by such a caller is `400` `group-mutation-rejected`; a repeated
accepted connect, a heartbeat or a drain answers the `403` of `canReadGroupSnapshot`; a leave and a disconnect stay
`200`.

**An invite bypasses parking only.** An unexpired invite is the group's consent, so acceptance
lands `active` under `manager-approval` — but the windows and `closed` still bind on accept:
`acceptGroupInvite` runs through `computeJoin`, whose `resolveAdmittedMemberStatus` derives `invited`
from the unexpired `invited` row, and `computeGroupAdmissionDecision` checks the windows and `closed`
before it consults the invite. (The explicit `invited: true` re-check,
`assertGroupAdmissionWindowsOpen`, runs on grant and on governance activation.) Inviting a pending
principal moves their row to `invited`, so their accept admits instead of re-parking.

**An already-active member never re-enters admission.** `computeJoin` returns a no-op for an active
row before the decision runs, and self re-upsert resolves admission only when the existing row is
not already active, so re-assertion can never demote an active member to `pending` or window-deny
them. Governance activation of another principal re-checks the windows explicitly under the same
not-already-active guard.

### Grant and decline

`POST …/admissions/{principalId}/grant/requests/{requestId}` and `…/decline/…` are manager-only:
`canDecideGroupAdmission` requires an active actor and resolves the lifecycle managers with the same
pure function the transitions use. Governance is not widened on the admission routes — an owner who
is not a manager gets `forbidden-role` (`nonManagerGrantIsForbidden`), a zero-manager group gets
`lifecycle-manager-unavailable` (`nobodyCanGrantWithZeroManagers`), and a pending member trying to
grant themselves is not active (`member-not-active`, `pendingMemberCannotGrantThemselves`).
Governance keeps its own surface instead: an active owner or admin upserting another principal's
membership to `active` (`PUT …/members/{principalId}`) moves a `pending` row to `active` under
`canGovernGroupMember`, with the cap and the windows re-checked — the same grant, expressed through
the existing governance route.

A grant is the group's consent landing second, in a fresh AppInbox attempt: the `maxMembers` cap
and the admission windows are re-checked at grant time rather than trusted from the parking-time
decision, and the row moves
`pending → active` with a `member-joined` event whose payload names the admitted principal
(`grantEmitsMemberJoined`). Granting a row that is not pending is rejected; granting an already
active row is a no-op. A decline mirrors invite revocation: the row lands `left` with
`member-left`, so the principal may request again (`declinedPrincipalMayRequestAgain`); `banned`
remains the keep-out tool. There is no pending TTL.

**Zero-manager recovery is governance's own consent channel.** A `managed`-preset group overridden
to `manager.selection: 'assigned'` whose assigned manager has not joined parks every join and can
grant none of them; the owner invites the parked
principal, the principal accepts, and the manager resolves (`joinParksWithZeroManagers` through
`recoveredManagerResolvesInTheView` in `api-v1-group-admission-approval`).

**A pending admission survives epoch advances by construction.** Transitions write the aggregate and
never touch member rows, and the pending row records no epoch because it is a consent, not a
formation fact. Grant authorization is evaluated at grant time against the current electorate and
epoch. The approval recipe parks a join in `forming`, drives `plan` then `connect` and an automatic
single-member activation, asserts the row is still `pending`, then grants it in the later
epoch (`pendingAdmissionSurvivedTwoEpochAdvances`, `grantLandsInTheLaterEpoch`). A join while
`active` parks too (`joinWhileActiveParksPending`).

## The Manager Role

A manager is a client role with different authorizations, enforced server-side at mutation
boundaries. It is never a distributed-systems coordinator, it holds no lease, and its liveness is
membership, not heartbeats. The session-scoped browser work delegate (`appointDirector`) is a
different thing and is unchanged.

### Resolution

`resolveGroupLifecycleManagers` (`packages/shared/api/group-lifecycle/resolve-group-lifecycle-managers.ts`)
is pure over the manager policy, the owner, the recorded `formationElectorate`, the
`formationEpoch`, the scoped group key, and the set of currently active principal ids. Every replica
answers identically without coordination. It ranks, then applies succession:

| `selection`                    | Ranking                                                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `none`                         | empty                                                                                                                                                        |
| `creator`                      | the owner first, then the epoch-pinned election ranking of the electorate without the owner — so succession continues into it                                |
| `assigned`                     | `assignedPrincipalIds` in declared order; `count` takes from it                                                                                              |
| `elected-random-deterministic` | the electorate sorted by descending `rendezvousScore('epoch:<formationEpoch>', principalId, groupKey)` — highest score first, ties by ascending principal id |
| `elected-by-rank`              | empty — the rank source is `null` everywhere in v1, so it resolves zero managers rather than guessing                                                        |

Succession is operation order, not a mechanism: `next-by-selection` filters the ranking to active
members _before_ taking `count`, so successors fill; `none` takes `count` first and filters after,
so departures leave holes, never successors. A departed manager simply stops matching the active
filter — departure needs zero extra writes.

### The epoch-pinned electorate

Election ranks the recorded electorate, never live membership, because a deterministic hash over
live members would elect a different manager as people join — exactly while the manager is who must
trigger establishment. The electorate is re-pinned only by accepted transitions. One consequence is
deliberate: a `phased` group's epoch-0 electorate is `[creator]`, so elected selection collapses to
the creator for the first establishment (`electionResolvesTheCreator` in `api-v1-match-preset`);
genuine election begins at the first epoch advance, when the electorate is the members present.

### What manager absence blocks

Manager absence blocks only manager-assigned actions — `initiator: manager` transitions and
admission decisions (grant and decline) — never group safety. `api-v1-group-manager-succession`
pins the role under an `assigned` policy: the non-manager owner is denied (`forbidden-role`), the
assigned manager
establishes, removing the manager passes duty to the next assigned member who completes the phase,
a manager leaving mid-establishment passes duty the same way, a group whose sole manager left
mid-establishment shows `managerPrincipalIds: []` and denies `activate` with
`lifecycle-manager-unavailable` while joins still work, and joining the assigned member restores the
manager.

## Readiness And The Activation Criterion

### Readiness

`computeGroupFormationReading` returns `readiness: { plannedEdgeCount, observedEdgeCount, observedRate }`
beside the `evidenceWatermark` it counted.
Planned edges are the undirected edges of the stored overlay's `nextHopsBySessionId`, skipping
self-hops. An edge is observed when an RTT measurement between its endpoints — in either direction —
has `createdAtEpochMs` within the evidence freshness window, `DEFAULT_FORMATION_EVIDENCE_FRESHNESS_MS`
= 60 000 ms (a server default, not a policy knob). The rate is observed ÷ planned.

Zero planned edges is trivially ready (rate `1`): a single-member group, whose plan has no edges,
activates per its criterion without waiting on establishment (`singleMemberMeshAutoActivates`,
`singleMemberClosedGroupActivates`). A removed stored plan also has zero edges, which is why the
damped edge-trigger below refuses to petition from one. The formation view reports rate `1` when no
plan is stored at all. A layout that leaves out a session the group lists reads ready on its own
edges only, so a one-session layout of a two-session group reads rate `1` as well
([What a plan covers](#what-a-plan-covers)).

Evidence is the RTT measurement set the planning authority reads for the group's active sessions:
`RtcRttRepository.listMeasurementsForSessionIds` over the runtime-state repository, whichever SQL
backend (PGlite in memory or Postgres) backs it; the process-global RTT repository is only the
fallback for a server composed without an `rttRepository`, which api-v1 never is. Only planned edges
count, so evidence accepted for another room the pair shares is
ignored unless that edge is also planned here. After activation, live `readiness` legitimately
decays toward `0` as evidence ages past the window; the durable truth is `lastFormationOutcome`.

### The criterion

`evaluateGroupActivationCriterion` (`evaluate-group-activation-criterion.ts`) is pure over the
activation section, the observed rate, `establishmentStartedAtEpochMs`, `formationAttemptCount`, and
the clock, and decides in this order:

1. `mode: manual` → `wait`. Activation is then an operator command.
2. A threshold mode (`threshold`, `threshold-or-deadline`) with `observedRate >= successRate` →
   `activate`.
3. No deadline mode (`deadline`, `threshold-or-deadline`), or no establishment anchor → `wait`.
4. Before the deadline (`establishmentStartedAtEpochMs + deadlineMs`) → `wait`.
5. At or after it: `observedRate >= successRate` → `activate`; `>= minimumViableRate` →
   `activate-degraded`; below the floor → `below-floor`.

Two rates rather than one: at or above `successRate` the group activates, at or above
`minimumViableRate` at the deadline it activates degraded, and below the floor it does not activate
at all. A single rate cannot distinguish a group that is usably connected from one that is not —
`activate-degraded` at 5% would declare a group active that cannot carry the application's data.
Setting the floor equal to the success rate asks for all-or-nothing.

Below the floor, initial connecting returns to forming, records the observed outcome, increments
attempt count, and arms a retry while under the policy budget. Backoff is
`min(5 000 × attemptCount, 60 000)`. Reconnecting failure returns active and arms no retry:
replanning policy, not failure, decides whether a new reconfiguration should begin. The attempt that
spends the budget lands in dormant from either stage instead, arming nothing, and a reset is what
begins another series.

### Durable initial retry handoff

The retry timer submits `planGroupLayout` through the automation AppInbox authority. Its accepted
transaction writes the group, receipt, and `GroupConnectTriggerLatch` together with immediate
durable intent work. Latches are server-private in `group-state:connect-trigger-latches`, keyed by
full GroupRef, formation epoch and deterministic source-command generation. They remain
`awaiting-publication` until a matching connect commits; submission never consumes them.

If no plan exists, the initial work acknowledges but intent remains. Every accepted planned
publication atomically writes a group-scoped publication wake. This wake discovers current
epoch latches after commit, closing the race where publication prepared before latch creation but
the initial intent check ran before publication committed. Publication work identity includes its
canonical source execution ID—including the coalescing generation—and exact layout, using source
audit timestamps so crash replay is immutable while later generations remain distinct.

The worker reads current group, latch and planned identity, then petitions exact connect through
AppInbox. A superseding publication yields a new command identity. The connect write consumes the
latch by CAS in the same transaction as the group and planned-layout guards, event, receipt and
outbox. A failed guard or later write rolls everything back. Reset/epoch movement invalidates old
latches; an old publication wake cannot revive one. No public request carries trigger authority.

### One evaluator, two producers

`computeFormationCriterionCommand`
(`packages/shared-server/rallar-system/topology/replay/work/compute-formation-criterion-command.ts`)
is the single evaluation function: it returns `null` unless the group is `connecting` or
`reconnecting`, reads the policy (absent or corrupt → `null`),
derives readiness from the supplied plan and evidence, evaluates the criterion, and returns the
command it asks for — `activateGroup` with `observedRate` and a `degraded` flag, or
`failGroupFormation` with `observedRate` — or `null`. Two producers call it.

**The evidence leg** is the RTC topology work handler (`create-rtc-topology-work-handler.ts`).
After every topology work item commits — a published layout, an unchanged or frozen plan, a held
RTT replan (`held-young-layout`), or a fingerprint skip, for group-revision, RTT-refresh,
reshape-due and dead-link-report work alike — it petitions the criterion with the
planned row the commit made durable and the authority's evidence, then the stage trigger and the
activation-status observer. A reshape-due row that completes without planning
(`skipped-reshape-settled`) does not petition it. It costs nothing while no work arrives; RTT-refresh items the refinement
gate defers reach the criterion only through the damped edge-trigger below.

**The threshold edge-trigger.** RTT-refresh work whose replan the refinement gate defers
(`RtcRttRefinementGate`: a replan only when accumulated Vivaldi movement crosses the delta threshold
and the per-group interval floor has elapsed — 5 ms and 30 s by default, overridable with
`RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS` and `RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS`)
does not compute a plan, so it would not petition — and under a
burst of reports the measurement that carries the group across its threshold is exactly the one
deferred. `createDeferredCriterionPetitioner` closes that gap: a deferred item for a `connecting` or
`reconnecting` group with an active stored plan petitions at most once per
`formationCriterion.deferred.minIntervalMs` (1 000 ms, set in api-v1's system installers) per group, process-locally; damped
requests arm one trailing timer per group, because the crossing measurement lives at the burst's
tail by construction. The trailing petition re-reads the stored plan and petitions only if it is
still active; it is best-effort and only warns on failure. Both dialing stages can petition; held reconfiguring cannot. A removed stored plan never petitions,
since its empty edge set would read as trivially complete.

**The time leg** exists because deadline expiry generates no evidence. The transitions arm it
themselves (`computeFormationTimerEntries` in `formation-timer-outbox-entry.ts`), in the same
AppInbox transaction: entering `connecting` or `reconnecting` under a deadline mode writes one
`FORMATION_TIMER` app-outbox entry due at `now + deadlineMs`; a below-floor return with attempts
remaining writes one `retry` entry due after the backoff. Entries are inserted with
`dequeueAudit.nextTs` at their due time, so every queue backend holds them invisible until then —
native scheduling, no polling or requeue loop — and each carries the post-transition
`formationEpoch`. The consumer (`create-formation-timer-work-handler.ts`) throws if an entry is not
yet due (clock-skew defence; the retry release walks it forward), drops it if the group is gone or
its epoch moved on, and then: a `retry` entry for a `forming` group submits `planGroupLayout`
under `formation-automation` authority; a `deadline` entry for a `connecting` or `reconnecting`
group reads the planning authority and the stored plan and runs the same evaluation function. A
deadline that finds no live planned layout has nothing to fence and no readiness to measure, so it
fails that attempt at once with `expectedLayout: null` rather than retrying the durable entry
without bound.

**Racing producers replay instead of double-transitioning.** Criterion request ids pin decision,
epoch and exact layout. Compute rejects stale epochs and superseded layouts before a transition;
matching duplicate commands replay the durable receipt. Retry generation derives from its source
plan command, and connect identity additionally names the current planned layout.

The deadline is the correctness backstop: whatever the evidence leg misses, the deadline evaluation
decides. Under bursty evidence the edge-trigger moves activation from "at the next deadline
evaluation" to "within about a second of crossing the threshold"; it does not replace the deadline.

### Recipes

`api-v1-group-formation-criterion` pins both legs: a single-member `threshold` group auto-activates
from the trivially ready zero-edge plan its own establishment planning pass produces, with no RTT
evidence involved (epoch 3 after plan/connect/activate, `outcome: 'activated'`, rate 1); a `deadline` group with
`minimumViableRate: 1`, one attempt and two presence-connected members fails below the floor at its
3 s deadline and parks the spent series (`dormant`, attempt count 1, `outcome: 'below-floor'`, rate 0,
condition `failed`); a two-attempt twin replans, redials and parks only after its second failed dial
(`automaticRetryExhaustsOnlyAfterSecondFailedDial`); a `deadline` group with floor 0 and
two presence-connected members activates degraded at the deadline; and a `threshold-or-deadline`
group with two presence-connected members holds at `observedEdgeCount: 0` until a single RTT report
over WS on its planned edge activates it (`thresholdActivatesOnObservation`). The managed
burst tiers (below) pin threshold activation under an all-pairs RTT burst at 20 and 50 sessions.

## RTT Evidence And The Reporting Degree Limit

Readiness only counts evidence the server accepted. RTT acceptance (`rtc-rtt-measurement-policy.ts`)
rejects a report whose pair is not a reporting edge for every shared active group or whose
acceptance would put either endpoint over the reporting degree limit. Planning filters stored
measurements through the same reporting-edge policy before it uses them.

Both must agree on the limit, per group. Before the managed burst tiers existed, acceptance used the
server-wide default (`5`) while planning honoured a group's configured topology `degreeLimit`, so a
group configured above the default planned edges whose evidence was never stored and readiness
stalled. Today acceptance resolves the limit exactly as the read-side planning filter does. The
durable AppInbox RTT mutation composed in
`apps/api-v1/src/composition/create-api-v1-topology-services.ts` — the path api-v1 takes for every
report on every SQL backend, because its system-topic installer always declares the durable topology
repositories — resolves the group's effective topology configuration under the server reporting
option (`readRttReportingDegreeLimit`). API-v1 has one current path: the RTC-RTT system-topic
installer decodes the message and enqueues the durable mutation; the AppInbox handler reads the
candidate groups and their current topology policy inputs. A configured
`RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT` wins. Lower-level compositions that omit that server option
fall back to each group's effective `degreeLimit`. A report whose endpoints both hold live sessions
in several groups is accepted under the largest resolved limit. Managed burst environments must
raise both the topology degree and the server RTT-reporting degree when the plan needs more than the
default five reporting peers. `docs/rallar-rtc-rtt-reporting.md` owns the wider reporting flow.

## Pre-Activation Data Gating

`data.preActivationAppData: 'blocked-until-active'` gates WS-relayed, room-scoped application data
until activation has accepted a layout. Accepted traffic can continue through reconfiguration
while transport is flowing. A halted transport blocks application data under every data policy;
CRDT remains exempt. The browser has no data-policy gate of its own for RTC: room sends go only to
the peers of the room's authoritative transport target and stop while transport is halted, and no
lane is dialed before `connect`.

The room authorizer (`rallar-system/websocket/ws-topic-room-authorizer.ts`, composed in
`apps/api-v1/src/services/ws-topic-room-authorizer.ts`) supplies the value lazily: it reads the
policy only in dormant, forming, planned, or connecting stages while transport is flowing;
active and accepted-layout reconfiguration stages pay no policy read. An
absent policy is `allowed` (main parity); a corrupt one is `blocked-until-active` (fail closed).

Successful built-in authorization retains its current durable audience for the unchanged room
target's live fanout. The router does not reconstruct that audience from the local snapshot cache.
The publisher rechecks session expiry and target/exclusion identity after awaited handlers, and the
live transport intersects the result with currently open local sockets. An empty authorized audience
stays empty; transformed proxy targets use their own target resolution. The frame stays unchanged,
delivery stays live-only, and no liveness-filtered durable projection is observed in the monotonic
canonical cache. Generic custom authorizers may instead leave audience ownership with their resolver.

The CRDT live topics `room.crdt` and `app.crdt` are exempt by name at the authorizer. CRDT `update`
envelopes are never relayed by the topic — they enter the AppInbox append path and fan out from its
commit — while the peer sync envelopes (`sync-request`, `sync-response`, `catch-up-response`) are
relayed live, so the exemption lets CRDT sync traffic flow before activation; collaborative documents
are lobby-phase workspace, not the competitive pre-match traffic the gate exists to hold back. Unchanged: presence (an HTTP mutation, never a WS topic), durable state-sync and
`overlay.topology` output, and the signaling and `rtt` ingress topics. API-v1 installs the durable
topology AppOutbox owner, signaling, RTC-RTT, CRDT, and then the user-topic router; state-sync
and topology have no WebSocket ingress installers. Recognized state-sync input is rejected before
user routing. Committed `WS_OUTBOX` state and fixed-recipient topology messages reach current
sessions through QueueBox/pub-sub delivery or durable topology replay, outside the pre-activation
user-topic gate.

On the wire the denial is the generic NACK: the room authorizer maps every policy denial to reason
`unauthorized`, and the `group-data-blocked-until-active` code never leaves the server — it appears
only in the authorizer's rejection log line. No HTTP route supplies `preActivationAppData` to
`canSendGroupMessage`, so no HTTP response carries it either; it exists only in the
`GroupPolicyReasonCode` vocabulary. `api-v1-group-data-policy` pins the gate end to end: a
`room.match` send before activation is NACKed `unauthorized` and never reaches the other member, a
`room.crdt` sync request flows while blocked, `allowed` groups and groups whose policy omits the
`data` section (normalized to `allowed`) relay during `forming`
(`allowedSendReachesAliceWhileForming`, `defaultDataSendReachesAliceWhileForming`), and a fresh
`room.match` send flows once the manager activates the blocked group (`activatedSendReachesAlice`).
The allowed group remains forming throughout pause, presence/membership round trips, and resume:
relay succeeds before halt, is absent while halted, and succeeds again after resume.
The authorizer's absent-policy branch has no recipe pin and no API path reaches it, because a create
that omits the policy stores the `optimistic` document; `ws-topic-room-authorizer.test.ts` pins it
directly. `api-v1-match-preset` pins the
lobby NACK and the post-activation flow composed with the rest of the preset;
`api-v1-drop-in-social-preset` pins data flowing from birth.

## The Observed Activation Status

A group answers two independent questions about its connectivity, and product decision 30 keeps them
apart because they have different owners. `condition` says what the group's connectivity _is_;
`remediation` says what would _fix_ it. Only the first is stored.

`condition` is persisted on the group and pushed (product decision 3), because a band like `degraded`
is not a function of the current read: it exists only once a clock has watched the coverage hold.
`remediation` stays derived at read (I40) — its inputs are transient, a queued replan drains and a
temporary override expires, and neither of those writes a status, so a stored value would be stale
far more often than right.

### What is stored

`GroupActivationStatus` is written whole, because every field is decided by one reading and
publishing the band without the coverage, basis and instant it came from is what makes a status
untruthful about its lag:

| Field                         | Meaning                                                                                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `condition`                   | the band: `inactive`, `initialising`, `active`, `degraded`, `failed`                                                                                                          |
| `coverageRate`                | the fraction the band was computed from                                                                                                                                       |
| `coverageBasisLayoutIdentity` | the layout the coverage was measured against — the accepted one when one exists, otherwise the frozen candidate being dialed                                                  |
| `formationEpoch`              | the epoch the status was computed under, which is not always the group's current one                                                                                          |
| `evidenceWatermark`           | the newest evidence the reading counted, or `null` when it counted none                                                                                                       |
| `publishedAtEpochMs`          | when this band was published. A reading that re-observes the band already on the row writes nothing, so this is the instant of the last _change_, not of the last observation |

The basis identity and the epoch together name a causal series (product decision 33), and
`isSameGroupActivationSeries` is the one predicate that decides it — the writer's guards and the
formation view all ask it, so neither half can be dropped from one of them. A write must strictly
advance the watermark **within** one series; a petition carrying an equal or older watermark is a
typed drop rather than a rejection, because it is a duplicate observation, not an error. A status
whose series is not the group's current one is not compared against at all — the formation view
falls back to the read-time computation rather than publishing a band about a layout the group has
moved past. Both halves matter: a hold-landing `reconfigure` from `active` advances the epoch while
retaining the accepted layout identity, so a basis comparison alone would carry the spent series'
band into the live one.

### Who writes it

Two producers submit the same `updateGroupActivationStatus` command, and both go through AppInbox like
every other mutation: the compute re-reads state, drops a non-advancing watermark, and no-ops an
unchanged band. That compute-side no-op is the cluster-race backstop, not the primary damper — a
steady group never reaches it, because the reading resolves to `none` and submits no command at
all.

- **The evidence leg** rides the topology work cycle rather than widening the criterion's
  establishment guard. Widening that guard is what would turn an `active` group's zero criterion
  evaluations per minute into one per accepted RTT mutation; riding the cycle instead inherits the
  dampers already sitting between evidence and this point — the RTT refinement gate and the input
  fingerprint skip — so the status costs no new evaluation rate of its own.
- **The durable clocks** own what evidence cannot say. `resolveGroupActivationStatusAction` decides
  which by computing the band twice, with the dwell satisfied and without. When the two answers agree
  it publishes immediately — or resolves to `none` when that band is already on the row. When they
  disagree the coverage implies a band only a clock may confirm, so it publishes nothing and arms a
  clock at `GROUP_ACTIVATION_STATUS_DWELL_MS` (3 s); a group already holding that band resolves to
  `none` instead, so it does not re-arm a dwell every cycle.
  Publishing the undwelled band there would report the group healthier than the evidence says while
  the dwell is still running. A second clock arms at `GROUP_ACTIVATION_EVIDENCE_EXPIRY_MS` (30 s),
  because a decay that _is_ the absence of evidence can never arrive as evidence — and it is
  self-terminating, arming again only while a status and a watermark are both present, so a group
  that has published its decay stops paying for the clock. `none` is therefore not free: it publishes
  nothing, but the cycle it belongs to still arms that durable row.

Neither clock needs polling or an in-process timer. Both are `APP_OUTBOX` rows inserted with
`dequeueAudit.nextTs` at their due time, so the queue's own visibility filter keeps them invisible
until then and the arming node may die without losing the wake-up. Their key is the causal series
plus, for a dwell, the band it exists to confirm — which makes a second arming inside one dwell a
duplicate rather than a reset. That is deliberate: a dwell measures how long a band has held
_continuously_, so a reading that re-observes the same band must not push the deadline out, and N
cluster nodes observing the same dip write one row rather than N.

### Band stability

Bands would otherwise flap at their edges under evidence that sits on a threshold.
`resolveGroupActivationCoverageWithHysteresis` relaxes only the _held_ band's threshold, by
`GROUP_ACTIVATION_HYSTERESIS_WIDTH` (0.05), and clamps the relaxation so a width wider than the band
cannot invert it. Exit therefore sits one width below entry, and the group has to actually leave the
band rather than jitter across its boundary.

Every accepted write emits `group-activation-status-changed`; an unchanged band emits nothing, which
is what keeps a healthy group quiet on the event stream.

## Read Surface

### Group snapshot

Every group response — point reads, lists, mutation responses, and the WS `GroupStateDeltaEnvelope`
— carries the mandatory formation and transport fields, plus the nullable `activationStatus` written
by the projection above. Browser room operations expose all eight commands through
`rallar.rooms.formation(room)` and `RallarRoomSession.formation`
(`packages/shared-web/browser/rooms/formation/create-room-formation.ts`), with the explicit layout
wait of product decision 16 and the status projection documented in `docs/rallar-api-reference.md`;
browser dial/data enforcement uses the authoritative group and layout state.

### The formation view

`GET /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/formation`
(`apps/api-v1/src/routes/group-formation-view-read.ts`, registered beside the topology routes)
returns `GroupFormationView`: authoritative intent beside derived observation, enough for an
application to explain the group to a user. Everything derived is computed at the read and stored
nowhere, so no field can go stale between writes; the fields the stored policy answers —
`managerPrincipalIds`, `maxFormationAttempts`, both status axes and the coverage basis — fail closed
together when that policy is unreadable.

| Field                                                                                                                | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `groupRef`                                                                                                           | the route path's `{ applicationId, workspaceId, groupId }`, echoed so the view names the group it describes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `lifecycleState`, `formationEpoch`, `formationAttemptCount`, `lastFormationOutcome`, `establishmentStartedAtEpochMs` | the aggregate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `readiness`                                                                                                          | computed at read time from the stored plan and the authority's evidence; `{ 0, 0, 1 }` when no plan is stored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `managerPrincipalIds`                                                                                                | `resolveGroupLifecycleManagers` at read time over the active roster; `[]` when the policy is corrupt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `layoutStale`                                                                                                        | product decision 11's latched half, derived (I27): the accepted identity differs from the planned slot's, or the planned slot's stored topology-input fingerprint differs from the authority's computed at read time; `false` without an accepted layout                                                                                                                                                                                                                                                                                                                                                       |
| `pending`                                                                                                            | the transient half: a group-revision replan the queue will still attempt, waiting or executing. The coalesced head row answers first. When the head is not pending, the room's current coalesced rows answer, a replan parked behind a settled head among them, with the earliest due time and that row's own `generation`. Failing those, a per-command row (explicit reconfigure, topology-config write) answers with `dueAtEpochMs` and `generation` `null`, as an undecodable head does. Otherwise `null`. RTT-refresh work is not reported, and neither is a row other than the head that does not decode |
| `heldReshape`                                                                                                        | the room's stored reshape gate, read once beside the planning authority: `null` unless the stage follows the replanning policy (`active`) and the record wants a reason; otherwise the stored reasons and the instant the gate opens, by the bounds the planning authority read (the default preset's when the policy is absent or unreadable). It does not fail closed with the policy.                                                                                                                                                                                                                       |
| `pendingPresenceSummaryWorkCount`                                                                                    | one count, read after the planning authority, of the group's presence-summary work rows the queue will still attempt (`NEW`, `RETRY` or `RESERVED`, unexpired); the summary row is written in the transaction of the revision it follows, so `0` means no presence-summary work of a write up to `causalRevision` is still queued; the deltas that work wrote may still be in delivery. A row that exhausted its attempts or expired is not counted.                                                                                                                                                           |
| `maxFormationAttempts`                                                                                               | the stored policy's attempt budget (product decision 39), so the count above has a denominator and `formation-attempts-exhausted` is explainable; `null` when the policy is corrupt                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `condition`, `remediation`                                                                                           | the two axes of product decision 30: `condition` is the stored one whenever the status still names this coverage basis and the read-time computation otherwise, `remediation` is always derived here from the queued replan and the stored policy (I40)                                                                                                                                                                                                                                                                                                                                                        |
| `coverageBasisLayoutIdentity`                                                                                        | the layout the condition is measured against: the accepted one whenever one exists, and before first activation the frozen candidate being dialed in `connecting`; `null` otherwise and whenever the policy is corrupt                                                                                                                                                                                                                                                                                                                                                                                         |
| `causalRevision`                                                                                                     | the group's causal revision of the planning authority's snapshot, the one `layoutStale` and `condition` are derived from; `pending` and the planned and accepted slots come from a topology read made beside it, so this is not a version of `pending`                                                                                                                                                                                                                                                                                                                                                         |

Like the other group reads, the route applies full-visibility authorization — active members only,
so a pending member cannot read it — when strict read authorization is enabled
(`stateApi.strictReadAuthorization`, env `RALLAR_STATE_STRICT_READ_AUTH`), which the `prod-*`
configuration profiles and the black-box runner's `prod-in-memory` profile turn on; without it
`/api/state/*` is authenticated but not membership-filtered.

### Events

Lifecycle transitions emit `group-updated` (empty payload, except `{ topologyReplanOrigin: 'commanded' }`
on `reconfigure` and `reset`); an accepted activation-status
write emits `group-activation-status-changed`. The admission-specific event is
`member-admission-requested`. Every `member-*` event names the member it is about in
`payload.principalId` — a manager's grant emits `member-joined` with the manager as `actor` and the
admitted member in the payload — and `ownership-transferred` carries `fromPrincipalId` and
`toPrincipalId`. The HTTP event routes and the `groupStateEvent` WS topic deliver them.

### Routes and their failures

| Route                                                              | Body                                                                                   | Success                         |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------- |
| `POST …/groups/requests/{requestId}` with `lifecyclePolicy`        | `GroupLifecyclePolicyInput`                                                            | `201` snapshot                  |
| `POST …/groups/{groupId}/lifecycle/{command}/requests/{requestId}` | actor/audit fields; connect requires epoch + exact layout; reconfigure accepts landing | `200` snapshot                  |
| `POST …/admissions/{principalId}/grant/requests/{requestId}`       | `GrantGroupAdmissionRequest`                                                           | `200` snapshot, member `active` |
| `POST …/admissions/{principalId}/decline/requests/{requestId}`     | `DeclineGroupAdmissionRequest`                                                         | `200` snapshot, member `left`   |
| `GET …/groups/{groupId}/formation`                                 | —                                                                                      | `200 GroupFormationView`        |

The lifecycle command segment is one of `plan`, `connect`, `activate`, `reconfigure`, `pause`,
`resume`, `reset`, or `start`. The retired establishment URLs are not mounted.
Reconfigure accepts omitted or null `landing` as the stored-policy default. It rejects a supplied
`expectedFormationEpoch`: that nullable fence belongs to the internal command, not the public body.

On the mutation routes, policy denials are typed `403 { type: 'api-mutation-failure', code, status }`
with the `GroupPolicyReasonCode` (`forbidden-role`, `lifecycle-manager-unavailable`,
`lifecycle-transition-invalid`, `group-admission-closed`, `group-admission-deadline-passed`,
`group-admission-capacity-reached`, `member-not-active`, `formation-attempts-exhausted`, …). A
`connect` whose fence misses is instead a `409` with `group-connect-stale-epoch`,
`group-connect-no-planned-layout` or `group-connect-planned-layout-superseded`. The read routes use their route
family's plain `{ error, code, message, … }` error shape instead, with the same codes.
Policy-validity rejections at creation are the generic `400 group-mutation-rejected`. Over WS,
every policy denial is the generic NACK reason `unauthorized`.

## Verification Model

### Unit matrices

The pure core is pinned in `packages/tests/shared/`: `group-lifecycle-policy.test.ts`
(normalization, clamps, the validity matrix including the `none` + `manager` deadlock),
`group-lifecycle-transitions.test.ts`, `group-activation-criterion.test.ts`,
`group-formation-reading.test.ts`, `group-admission-decision.test.ts`, and
`group-lifecycle-managers.test.ts`. The server side is pinned in `packages/tests/shared-server/`:
`rallar-system/group-state/policy/group-policy.test.ts`,
`rallar-system/group-state/policy/group-create-lifecycle-policy.test.ts`,
`rallar-system/group-state/persistence/group-lifecycle-policy-repository.test.ts`,
`rallar-system/group-state/group-lifecycle-command-policy.test.ts`,
`rallar-system/group-state/group-lifecycle-safety-baseline.test.ts`,
`rallar-system/group-state/mutation/group-lifecycle-mutation.test.ts`,
`rallar-system/group-state/mutation/group-admission-mutation.test.ts`,
`rallar-system/topology/replay/work/rtc-topology-work-handler.test.ts` (the
damped edge-trigger; the criterion, formation timer and durable retry latch have focused semantic tests), and
`rallar-system/topology/planning/group-topology-planning-service.test.ts` (the FORMING gate). The
data gate is pinned in `apps/api-v1/test/services/ws-topic-room-authorizer.test.ts`.

### Recipes and profiles

Every recipe exercising lifecycle behaviour names the policy it tests. The sixteen core single-server
recipes live in `packages/shared-test/black-box-runner/tests/api-v1/` and sit in the
`api-v1-black-box` and `api-v1-black-box-recipes` profiles of `recipe-matrix.json`, so the memory
backend runs them in the fast loop and the Postgres CI job runs them in its base phase:

| Recipe                                     | Pins                                                                                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api-v1-group-lifecycle-policy`            | a preset with overrides is accepted; absent ≡ explicit `optimistic`; the two validity `400`s                                                                                                                                   |
| `api-v1-group-lifecycle-transitions`       | the explicit lifecycle HTTP commands and their epoch advances (`fail-formation` is criterion-only and pinned by the criterion, windows, and match recipes), FORMING holds planning, non-manager and illegal-transition denials |
| `api-v1-group-formation-criterion`         | threshold, deadline, degraded, and evidence-driven activation                                                                                                                                                                  |
| `api-v1-group-manager-succession`          | assigned managers, succession on removal and on leave, the zero-manager fallback                                                                                                                                               |
| `api-v1-group-admission-approval`          | parking, grant, decline, re-request, zero-manager recovery, epoch survival, park while active                                                                                                                                  |
| `api-v1-group-admission-windows`           | the binding phases of capacity, deadline, and `closed`                                                                                                                                                                         |
| `api-v1-group-connect-fence`               | a second member's arrival replans the published layout; `connect` naming a stale epoch or the replaced layout is refused with its own `409` and moves nothing, and naming the current plan dials it                            |
| `api-v1-group-data-policy`                 | the data gate, the CRDT exemption, `allowed` and default-group flows, post-activation flow, and the forming allowed-group transport valve                                                                                      |
| `api-v1-match-preset`                      | the composed `match` preset, including all-or-nothing failure and lobby re-opening                                                                                                                                             |
| `api-v1-drop-in-social-preset`             | the composed `drop-in-social` preset                                                                                                                                                                                           |
| `api-v1-automatic-formation-triggers`      | the `after` plan and connect triggers advancing a `phased` group with no application command, and a commanded replan dialing the layout it produced rather than the one it replaced                                            |
| `api-v1-presence-formation-trigger`        | the `presence` trigger: a group holds in `forming` on one live member and plans and dials itself as the second arrives                                                                                                         |
| `api-v1-commanded-replanning`              | `commanded` replanning holds the automatic replan, `layoutStale` latches, and promotion after `connect`/`activate` clears the obligation                                                                                       |
| `api-v1-debounced-replanning`              | the replanning window: due time extends with a change inside it, stops extending at the maximum wait, and one replan carries the burst's last presence revision                                                                |
| `api-v1-reconfiguration-fails`             | a reconnection below the floor returns the group to `active` with the accepted layout identity byte-identical across the failure                                                                                               |
| `api-v1-group-status-lifecycle`            | the stored condition walking `inactive → initialising → active → failed`, read off the group row rather than the view's fallback                                                                                               |
| `api-v1-activation-clock-decay`            | the evidence-expiry clock decays a published status once its only observation ages out                                                                                                                                         |
| `api-v1-group-activation-partial-coverage` | the dwell-held `degraded` band from partial coverage, on the row and in the view                                                                                                                                               |
| `api-v1-reconfigure-landing-concurrency`   | two concurrent `apply`-landing reconfigures settle on exactly one                                                                                                                                                              |
| `api-v1-group-lifecycle-command-race`      | concurrent `plan` from two members advances the epoch once                                                                                                                                                                     |
| `api-v1-activation-command-race`           | activation racing a latecomer join leaves the lobby closed                                                                                                                                                                     |
| `api-v1-group-admission-decision-race`     | concurrent grant and decline settle on one outcome                                                                                                                                                                             |

A recipe sits in exactly one of the profiles a single Postgres CI job runs: the job runs the base
profile and then the cluster profile against the same servers under one run id, and a recipe in
both replays its request ids with fresh login sessions and self-conflicts on idempotency.

Three lifecycle recipes run only in `api-v1-black-box-cluster` against three nodes:
`api-v1-group-lifecycle-cluster-ws`, `api-v1-group-lifecycle-stage-metrics` and
`api-v1-group-reconnect-across-stages`.

### Acceptance scenarios

The formation workstream named **twenty-six** acceptance scenarios, and that list is the denominator
this table keeps. Recording only what is covered would make the denominator invisible, so every
scenario has a row here whether or not anything pins it yet, and
`packages/tests/repo/rallar-group-documentation.test.ts` checks that the unpinned count below matches
the rows marked unpinned.

| Scenario                   | Pinned by                                                                                                                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `held-layout`              | `api-v1-group-lifecycle-transitions` (`topologyHeldWhileForming`, `managerPlans*`, `acceptedLayoutPromotedAfterActivate`)                                                                                                                    |
| `discovery-holds-dials`    | `packages/tests/shared/services/group-dial/webrtc-group-dial-policy.test.ts` for the stage and provenance gates, and `full-stack-live-rtc-lifecycle-acceptance.spec.ts` end to end in three browsers                                         |
| `connect-names-its-layout` | `packages/tests/shared/expected-layout-fence.test.ts` and `packages/tests/shared-server/rallar-system/group-state/mutation/group-lifecycle-mutation.test.ts`; `api-v1-group-connect-fence` drives two of the three `409`s off a real replan  |
| `connect-trigger-handoff`  | `api-v1-automatic-formation-triggers` (the commanded replan is dialed, never the candidate it replaced)                                                                                                                                      |
| `dialing-layout-frozen`    | `api-v1-automatic-formation-triggers` and `packages/tests/shared-server/rallar-system/group-state/mutation/group-planned-layout-promotion.test.ts`                                                                                           |
| `apply-landing`            | `packages/tests/shared-server/rallar-system/group-state/mutation/group-planned-layout-promotion.test.ts`; the restart-convergence half is unpinned                                                                                           |
| `held-reconfiguration`     | `api-v1-commanded-replanning` (the hold landing keeps the accepted layout while the replan is dialed)                                                                                                                                        |
| `reconfiguration-fails`    | `api-v1-reconfiguration-fails` (a reconnection misses the floor, the group returns to `active`, and the accepted layout identity is byte-identical across the failure)                                                                       |
| `pause-resume`             | `api-v1-group-data-policy` (the transport valve) and `api-v1-group-lifecycle-transitions`                                                                                                                                                    |
| `reconfigure-while-halted` | `api-v1-group-lifecycle-transitions` (`pauseBeforeHoldReconfiguration` through `reactivateGroup`)                                                                                                                                            |
| `commanded-replanning`     | `api-v1-commanded-replanning`                                                                                                                                                                                                                |
| `debounced-replanning`     | `api-v1-debounced-replanning`                                                                                                                                                                                                                |
| `pacing-sweep`             | unpinned — the headless parallelism sweep over `maxConcurrentEdgeSetups` is not built                                                                                                                                                        |
| `status-lifecycle`         | `api-v1-group-status-lifecycle` (the condition walks `inactive → initialising → active → failed`, read off the group row)                                                                                                                    |
| `status-convergence`       | `packages/tests/shared-server/rallar-system/group-state/mutation/group-activation-status-convergence.test.ts` — not expressible as a recipe, because two interleaved writers cannot be sequenced from outside the server                     |
| `status-on-connect`        | `full-stack-live-rtc-lifecycle-acceptance.spec.ts` ("reports ready only after the accepted layout arrived") for the browser barrier; `api-v1-group-state-reconnect-resync` pins the server half                                              |
| `stale-petition-fenced`    | `packages/tests/shared/expected-layout-fence.test.ts` and `packages/tests/shared-server/rallar-system/group-state/mutation/group-formation-fence-service-read.test.ts`                                                                       |
| `automatic-progression`    | `api-v1-automatic-formation-triggers` (`after`) and `api-v1-presence-formation-trigger` (`presence`); no recipe covers `immediate`                                                                                                           |
| `reset-to-dormant`         | `api-v1-group-lifecycle-transitions` (`resetPausedLifecycleSeries`, `startResetLifecycleSeries`)                                                                                                                                             |
| `exhaustion-is-terminal`   | `api-v1-match-preset` (both attempts spent, parked in `dormant`, lobby still closed) and `api-v1-group-formation-criterion`                                                                                                                  |
| `attempt-series-resets`    | `api-v1-group-formation-criterion` (`automaticRetryExhaustsOnlyAfterSecondFailedDial`) and `api-v1-reconfiguration-fails`, which activates to zero and then spends one of two attempts                                                       |
| `member-progress`          | `packages/tests/shared-web/rtc-room-transport-state.test.ts` for the precedence ladder, including `idle` while no layout exists, and `full-stack-live-rtc-lifecycle-acceptance.spec.ts` for the monotonic fraction a reopened member reports |
| `reset-tears-down`         | `full-stack-live-rtc-lifecycle-acceptance.spec.ts` ("drops every lane on reset and dials again on the next series")                                                                                                                          |
| `reset-no-stale-hydration` | `full-stack-live-rtc-lifecycle-acceptance.spec.ts` ("hydrates a dormant group without resurrecting its layouts")                                                                                                                             |
| `start-rebuilds-unchanged` | `api-v1-group-lifecycle-transitions` (`startResetLifecycleSeries` re-plans an unchanged member set)                                                                                                                                          |
| `absent-policy-parity`     | `api-v1-group-lifecycle-policy` (absent policy is byte-identical to an explicit `optimistic`)                                                                                                                                                |

**1 scenarios are unpinned** today: `pacing-sweep`, which needs a headless parallelism sweep over
`maxConcurrentEdgeSetups` that is not built. No server-side gap remains that a recipe could close.

One row still names a half that is unpinned inside an otherwise covered scenario:
`apply-landing`'s restart-convergence leg, which is pinned where the decision is made — the pure
function — and not where a restarted server would exercise it.

The five browser-only scenarios (`discovery-holds-dials`, `member-progress`, `status-on-connect`,
`reset-tears-down`, `reset-no-stale-hydration`) are pinned by
`full-stack-live-rtc-lifecycle-acceptance.spec.ts`, a three-browser lane
(`npm run test:rallar:full-stack:memory:live-rtc-3:lifecycle` or its `postgres` twin).
Release Gate's app browser lane runs the reopening readiness scenario and retains its sample trace;
the other four scenarios remain opt-in.

Reopening advances presence. With managed topology, automatic layout publications and the delayed
activation-status observation can therefore advance the group revision while lanes reconnect.
The readiness proof partitions the complete trace at those revision boundaries, checks unchanged
accepted identity and a nondecreasing fraction inside every window, rejects backwards revisions,
and requires the final window to reach one. An interrupted earlier window need not be complete;
none of its samples or failures is discarded. The single-window validator still rejects mixed
revisions. Its semantic regressions live in
`packages/tests/rallar-black-box/live-rtc-readiness-progress.test.ts`.

The count in this paragraph is checked against the table itself, so it cannot drift as rows change.

`connect-names-its-layout`'s third code, `no-planned-layout`, has no recipe by construction rather
than by omission. It needs a planned slot no topology work has written: the forming stage's
follow-ups store a `removed` tombstone there, which the fence reads as
`planned-layout-superseded`, and the one empty-slot window — between a plan that precedes every
follow-up and that plan's own publication — is the topology worker's to close, so no recipe can
hold it open. `packages/tests/shared/expected-layout-fence.test.ts` owns the code.

### Scale tiers

`api-v1-group-formation-managed-burst-medium` (N=20) and `-large` (N=50) are runner-process WS
clients, not browsers: 20 or 50 identities join a `preset: 'managed'` group with `admission.mode:
'open'`, the creator-manager establishes, readiness holds at zero observed edges, an all-pairs RTT
burst covers every planned mesh edge, and activation fires only at threshold (`outcome:
'activated'`). Their deadlines sit at the 600 s clamp while the activation poll is bounded to 60 s
(N=20) and 90 s (N=50) at a one-second cadence, which is what pins the edge-trigger structurally:
activation has to come from evidence, not from the deadline evaluation.

Both tiers sit outside the base profile, in the `api-v1-black-box-formation-large` profile that the
**API v1 Formation Gate** workflow (`api-v1-formation-gate.yml`) runs on server-touching pull requests, beside the optimistic
large tier, because a synthetic worst-case burst cannot share a server with recipes asserting a
clean evidence counter: on a shared Postgres runner the burst produced one contention-driven
terminal mutation failure, which broke the unrelated `api-v1-admin-operations` recipe asserting
the server-global `atomicCompletionFailures` counter is zero.

The optimistic baseline tiers (`api-v1-group-formation-burst-small|medium|large` at 6/20/50) and
`-churn-large` carry `preset: 'optimistic'` and are the formation-burst scenario; the
`api-v1-black-box` profile holds small and medium.

### The mutation-path gate

Every change to the join path, the transition commands, or the criterion machinery is a mutation-path
change and runs `npm run test:api-v1:black-box:postgres:medium-scale` unweakened, per the repository
rule in `docs/rallar-convergent-state-and-rtc-topology.md`.

### Observed limits

Recorded at the scale tiers and not fixed, because real heartbeat-cadence reporting hits neither:

- Planned mesh edges grow linearly, not quadratically: the planner builds the mesh by k-insert
  (`K_INSERT_MC`: in canonical member order each session after the first attaches to its
  `meshParamK` best-ranked already-inserted members under the degree limit; `meshParamK` defaults
  to `2`, and configuration requires it below the degree limit, because a mesh whose `meshParamK`
  equals the limit cannot be planned), so the plan carries 2N − 3 edges — 37 at 20 sessions and 97
  at 50. The tiers still exercise planning, acceptance, and readiness bookkeeping at those session
  counts, and all-pairs _reporting_ remains the coverage guarantee.
- An all-pairs RTT burst can exhaust the 20-attempt optimistic retry schedule of one RTT mutation
  under 19-writer endpoint contention.
- Before the edge-trigger landed, threshold activation under bursty evidence waited for the
  deadline evaluation because the evidence-leg petition rode the refinement gate's debounce. The
  edge-trigger closes that for `connecting` and `reconnecting` groups; the deadline remains the backstop.

## Not In V1

Deliberately not built, each recorded in the control-plane plan's deferred list or found while
writing this document:

- **Typed policy-validity rejections over HTTP.** Every incoherent create is the generic
  `400 group-mutation-rejected`; the issue codes never reach the response as typed fields.
- **Typed WS NACK reasons.** Every policy denial over WS is `unauthorized`; the admission codes are
  typed on HTTP only, and the data-gate code reaches no wire at all.
- **Per-edge confirm-or-fail establishment.** `strictConfirmation: true` is rejected at creation.
  The `match` preset therefore has no per-edge audit trail — a disputed session has "we were at
  94%" rather than "edge (A, B) never confirmed at T" — and no server-controlled establishment
  ordering.
- **A continuously pushed coverage fraction.** The stored `coverageRate` does reach consumers — it
  is a field of `activationStatus`, which every group response and delta carries — but only when a
  status change publishes it. A reader wanting the fraction between status changes polls the
  formation view (product decision 40).
- **The `elected-by-rank` rank source.** The selection is in the vocabulary and resolves zero
  managers; `resolveGroupLifecycleManagers` already takes `rankByPrincipalId`, so the remaining work
  is a `GroupMember` rank field, its join plumbing, and switching the `match` preset back.
- **A policy-update surface.** The document is written once at creation; per-field mutability
  declarations land with the first update surface.
- **Enforcement of `establishment.transports`.** It rides `Group.memberPolicy` and is read by
  nothing. The in-flight bound is enforced by the browser for the setups it starts; setups accepted
  from a peer's signaling are not paced.
- **A pending-admission TTL.** Parked rows persist until granted, declined, withdrawn, or governed.
- **Distributed (Hetzner) lifecycle artifacts.** The recipes above are api-v1 black-box recipes
  against the real server; the distributed lane carries no lifecycle manifest.

## Source Map

- `packages/shared/api/group-lifecycle/`: the policy contract and issue codes
  (`group-lifecycle-policy.ts`), presets (`group-lifecycle-policy-presets.ts`), normalization and
  clamps (`to-normalized-group-lifecycle-policy.ts`), validity
  (`validate-group-lifecycle-policy.ts`), the transition table
  (`group-lifecycle-transitions.ts`), the admission decision
  (`compute-group-admission-decision.ts`), the reading that carries the readiness fraction beside
  its evidence watermark
  (`packages/shared/api/group-lifecycle/activation-status/compute-group-formation-reading.ts`), the
  criterion and backoff (`evaluate-group-activation-criterion.ts`), manager resolution
  (`resolve-group-lifecycle-managers.ts`), and the view contract (`group-formation-view.ts`).
- `packages/shared/api/group-types.ts` and `group-policy-types.ts`: the aggregate fields, the
  `pending` member status, event types, and the `GroupPolicyReasonCode` vocabulary.
- `packages/shared-server/rallar-system/group-state/policy/group-membership-admission-policy.ts`:
  `canJoinGroup` and `canDecideGroupAdmission`.
- `packages/shared-server/rallar-system/group-state/policy/group-lifecycle-policy.ts`:
  `canCommandGroupLifecycleTransition`.
- `packages/shared-server/rallar-system/group-state/policy/group-message-policy.ts`:
  `canSendGroupMessage`.
- `packages/shared-server/rallar-system/group-state/mutation/aggregate/compute-lifecycle-transition.ts`:
  the transition compute, electorate re-pin, outcome recording, and timer arming.
- `packages/shared-server/rallar-system/group-state/mutation/membership/compute-group-admission-mutation.ts`
  and `compute-group-membership-mutation.ts`: the landing status, grant, decline, and both join
  surfaces.
- `packages/shared-server/rallar-system/group-state/formation-timer-outbox-entry.ts` and
  `group-formation-mutation-command.ts`: the `FORMATION_TIMER` entries and the idempotent criterion
  commands.
- `packages/shared/api/group-lifecycle/activation-status/`: the observed status — the band and its
  remediation (`compute-group-activation-condition.ts`), the reading
  (`compute-group-formation-reading.ts`), the stored record (`group-activation-status.ts`), the
  write-or-arm decision (`resolve-group-activation-status-action.ts`) and band stability
  (`group-activation-coverage-hysteresis.ts`).
- `packages/shared-server/rallar-system/topology/replay/work/group-activation-status-observer.ts`,
  `create-activation-status-clock-work-handler.ts`,
  `packages/shared-server/rallar-system/group-state/activation-status-clock-outbox-entry.ts`,
  `to-update-group-activation-status-command.ts` and
  `mutation/aggregate/compute-update-group-activation-status.ts`: the evidence leg, the two durable
  clocks, the idempotent command and the convergent write.
- `packages/shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts`:
  policy storage and the absent/present/corrupt read.
- `packages/shared-server/rallar-system/topology/replay/work/compute-formation-criterion-command.ts`,
  `formation-criterion-observer.ts`, `create-rtc-topology-work-handler.ts`,
  `create-formation-timer-work-handler.ts`: the evaluator, the evidence-leg petition and the damped
  edge-trigger, the planning work handler that calls them, and the time leg.
- `packages/shared-server/rallar-system/topology/planning/resolve-rtt-replan-promotion.ts` and
  `topology/replay/work/compute-rtc-topology-work.ts`: the RTT re-plan hold and the
  `held-young-layout` work decision; `topology/replay/work/rtc-topology-work-timing.ts`: the
  recompute's timing line, built only with timing on.
- `packages/shared/api/group-lifecycle/resolve-group-topology-work-disposition.ts` and
  `packages/shared-server/rallar-system/topology/planning/resolve-topology-plan-action.ts`: the
  per-stage planning gate (FORMING suppression, dialing freeze, replanning hold) and its enqueue twin.
- `packages/shared-server/rallar-system/rtc-rtt/policy/rtc-rtt-measurement-policy.ts`,
  `apps/api-v1/src/composition/create-api-v1-topology-services.ts`,
  `packages/shared-server/rallar-system/rtc-rtt/topic/install-rtc-rtt-system-topic.ts`: RTT
  acceptance and the per-group reporting degree limit.
- `packages/shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts` and
  `apps/api-v1/src/services/ws-topic-room-authorizer.ts`: the data gate and the CRDT exemption.
- `apps/api-v1/src/group-state/register-group-lifecycle-routes.ts`,
  `register-group-admission-routes.ts`, `apps/api-v1/src/routes/group-formation-view-read.ts`, and
  `apps/api-v1/resources/api-v1-openapi.yaml`: the HTTP surface.
- `packages/shared-test/black-box-runner/tests/api-v1/`: the recipes named above, with profile
  placement in `packages/shared-test/black-box-runner/recipe-matrix.json`.
