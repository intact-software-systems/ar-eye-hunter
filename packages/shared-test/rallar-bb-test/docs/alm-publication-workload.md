# ALM publication workload family

The family lives in `conformance/alm/publication-workload/`. One point of it is one or more rooms of
one shape, all run at once: in each room one or more publishers each send paced `live` publications
and every other agent subscribes, but for the members a granted topic excludes. A run of a point gives a figures record: what the point asked
for, beside what the run observed, with the ages of the delivered samples of each subscriber, of
each room and of the point. The family builds recipes and reads results. It starts no browser and
holds no manifest; a caller puts the recipes into a distributed run.

## A point

`PublicationWorkloadParameters` has no default: a caller states every field.
`validatePublicationWorkloadParameters` returns every issue of a point, each under its `$.field`
path. A field reports the first bound it breaks; each group, under `$.groups[n]`, `publication`,
`loss`, `churn`, `topic`, `lateness`, `topology` and `clock` report every issue of their own validators. A bound stated against another field is checked
only when that field holds its own bound; a group with an issue of its own is held to no rule among
the groups.

| Field                      | Bound                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `groups`                   | One or more valid group references, no two alike, all in one application and workspace: the rooms of the point.                                                                |
| `participantCount`         | A whole number from 2 to 100: the agents of each room.                                                                                                                         |
| `publisherCount`           | A whole number of at least 1 and at most `participantCount - 1`: the agents of each room that publish. Every other agent subscribes.                                           |
| `carrier`                  | `ws`, `rtc` or `rtc-with-ws-fallback`.                                                                                                                                         |
| `publishIntervalMs`        | A positive whole number of milliseconds. Not longer than `publication.cadenceMs` only under the rules of a point at or above the cadence (below).                              |
| `windowMs`                 | A positive multiple of `publishIntervalMs`; the frame count `windowMs / publishIntervalMs` is at most 2,000.                                                                   |
| `publication`              | An `ALPublicationPolicy` that `validateALPublicationPolicy` passes.                                                                                                            |
| `payloadBytes`             | A whole number of UTF-8 bytes: at least the payload with no filler, at most 65,536 and at most `publication.drain.bytes`.                                                      |
| `ttlMs`                    | A positive whole number of milliseconds.                                                                                                                                       |
| `minReceiveRatio`          | A share above 0 and at most 1.                                                                                                                                                 |
| `minSendSuccessRatio`      | A share above 0 and at most 1: the share of its frames each publisher's publication stage must hand to a carrier.                                                              |
| `readyTimeoutMs`           | A positive whole number of milliseconds: the setup's allowance.                                                                                                                |
| `arrival`                  | `{ kind: 'together' }`, or `{ kind: 'waves', size, intervalMs, roomJoinAttempts }`, three positive whole numbers: when the subscribers connect (below).                        |
| `loss`                     | `{ kind: 'none' }`, or `{ kind: 'seeded', ratio, seed }`: a ratio and a seed the platform's seeded loss accepts, the ratio below 1.                                            |
| `churn`                    | `{ kind: 'none' }`, or `{ kind: 'cycles', of, churnersPerRoom, cycleCount, presentMs, absentMs }`: the subscribers that leave and return, `of` `membership` or `subscription`. |
| `topic`                    | `{ kind: 'room' }`, or `{ kind: 'granted', unsubscribedHolderCount, nonHolderCount }`: the topic the publishers send on.                                                       |
| `lateness`                 | `{ kind: 'not-measured' }`, or `{ kind: 'measured' }`: whether each publisher's page records the ALM diagnostics the record reads its boundaries from.                         |
| `subscriberAlmDiagnostics` | `false`, `'admissions'` or `true`: what a subscriber's page, a churner's too, logs of its ALM work.                                                                            |
| `topology`                 | `{ kind: 'not-checked' }`, or `{ kind: 'stated', effective, layout }`: the room's effective topology config and its accepted layout's kind (`star`, `tree`, `mesh`).           |
| `clock`                    | `{ kind: 'own' }`, or `{ kind: 'api-time' }`: the clock the frames' stamps and their ages are read on, each agent's own or the API's.                                          |

Every room has the same shape, so a point has `groups.length x participantCount` agents, and at
most 100: more is `agent-count-above-limit` at `$.groups`, checked when `participantCount` holds its
own bound. A group that repeats an earlier one is `duplicate-group`, and one outside the first
group's application and workspace is `group-outside-first-scope`, each at `$.groups[n]`: a run signs
every one of its agents into one application and workspace. That scope is the first group's
`applicationId` and `workspaceId` alone, so a later group is held to it when those two are valid,
whatever the first group's own `groupId` is.

A point states its loss; no loss is the stated value `{ kind: 'none' }`, never an absent field,
and a point with it builds the commands it built before the field existed. A seeded loss names the
seed that repeats it, so the record of a run holds what repeats the run. Its issues, each checked
only where the fields it depends on hold their own bounds:

| Code                       | Path           | When                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-loss`             | `$.loss`       | The loss is of neither kind.                                                                                                                                                                                                                                                                                                                                  |
| `invalid-seeded-loss`      | `$.loss`       | One issue for each sentence of the platform's `validateSeededTransportFaultAction`: the platform owns what can be injected.                                                                                                                                                                                                                                   |
| `loss-ratio-not-below-one` | `$.loss.ratio` | The ratio is 1. No frame then leaves a publisher: that is a hold, not a loss.                                                                                                                                                                                                                                                                                 |
| `loss-drops-no-frame`      | `$.loss`       | The seed's first `minAcceptedSends` draws all pass, so nothing makes the recipe's assert that the fault acted sure to pass: only a publisher's first `minAcceptedSends` frames are sure to be written. Over `rtc`, which draws for every send to every next hop, the rule is stricter than the assert needs. Needs the frame count and `minSendSuccessRatio`. |
| `loss-leaves-no-frame`     | `$.loss`       | On `ws`, the seed drops every frame, so a subscriber expects none. Needs the frame count.                                                                                                                                                                                                                                                                     |

A point states its churn the same way: no churn is `{ kind: 'none' }`, never an absent field, and a
point with it builds the commands it built before the field existed. Under `{ kind: 'cycles' }`,
`churnersPerRoom` subscribers of each room, once the window opens, each run `cycleCount` cycles: stay
`presentMs`, leave, stay away `absentMs`, return. What they leave is `of`: `membership` leaves the room
and rejoins it, `subscription` ends the churner's election on a granted topic and takes it again,
while the churner stays in the room. A membership churn point states `of: 'membership'` and builds byte
for byte the commands it built before `of` existed. A room's other subscribers stay through the
window. Churn and loss are independent: a point may hold both. Every churn issue is under
`$.churn`, each checked only where the fields it depends on hold their own bounds:

| Code                                     | Path                      | When                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `invalid-churn`                          | `$.churn`                 | The churn is of neither kind.                                                                                                                                                                                                                          |
| `invalid-churn-of`                       | `$.churn.of`              | `of` is neither `membership` nor `subscription`.                                                                                                                                                                                                       |
| `subscription-churn-needs-granted-topic` | `$.churn.of`              | `of` is `subscription` on the room topic, which holds no election to end.                                                                                                                                                                              |
| `invalid-churners-per-room`              | `$.churn.churnersPerRoom` | Not a whole number of at least 1.                                                                                                                                                                                                                      |
| `churners-leave-no-stable-subscriber`    | `$.churn.churnersPerRoom` | More than the room's subscribers less one, `participantCount - publisherCount - 1` less on a granted topic the members it excludes: at least one subscriber of a room stays, as a witness of what churn costs the members who stay. Needs both counts. |
| `invalid-cycle-count`                    | `$.churn.cycleCount`      | Not a whole number of at least 1.                                                                                                                                                                                                                      |
| `invalid-present-ms`                     | `$.churn.presentMs`       | Not a positive whole number of milliseconds.                                                                                                                                                                                                           |
| `invalid-absent-ms`                      | `$.churn.absentMs`        | Not a positive whole number of milliseconds.                                                                                                                                                                                                           |
| `churn-outside-window`                   | `$.churn`                 | `cycleCount x (presentMs + absentMs)` is not below `windowMs`, so the last rejoin would start after the window. Needs the window and the three cycle fields. The rejoins themselves take longer, so this is the floor, not the timeline.               |

A point states its topic the same way: the room's members topic is `{ kind: 'room' }`, never an
absent field, and a point with it builds byte for byte the commands it built before the field
existed. `{ kind: 'granted', unsubscribedHolderCount, nonHolderCount }` sends on the family's own
granted topic, `room.publication-workload.granted`, which the local full-stack API server and the
API-v1 black-box runner declare beside the lane's (`RALLAR_GRANTED_WS_TOPICS_JSON`): a server grants
a topic over WS only if it declared it at start. They declare it with `fanout: 'live-only'`, where the
lane's topic is `outbox`: a server refuses a live publication on an outbox topic `unsupported` (D482),
and the first `ws` run of `granted-subscription-churn-ws` with `outbox` had its publisher's 90 frames
each refused so, and no subscriber got one. Of each room's members that do not publish,
`unsubscribedHolderCount` hold `subscribe` and never subscribe, `nonHolderCount` hold no grant, and
the rest hold `subscribe` and subscribe. The plan's `subscriberCount` counts only those, and its
`unsubscribedHolderCount` and `nonHolderCount` are the counts the topic states (both 0 on the room
topic). On a granted topic `logicalFanoutMessages` counts the subscribers alone as recipients, where
the room topic counts every other member. Its issues:

| Code                                  | Path                              | When                                                                                                                                                                                              |
| ------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-topic`                       | `$.topic`                         | The topic is of neither kind.                                                                                                                                                                     |
| `invalid-unsubscribed-holder-count`   | `$.topic.unsubscribedHolderCount` | Not a whole number of at least 0.                                                                                                                                                                 |
| `invalid-non-holder-count`            | `$.topic.nonHolderCount`          | Not a whole number of at least 0.                                                                                                                                                                 |
| `topic-leaves-no-subscriber`          | `$.topic`                         | The two counts together are not below `participantCount - publisherCount`, so no member of a room subscribes and the delivery gates hold no one. Needs both counts and the room's.                |
| `granted-topic-with-membership-churn` | `$.topic`                         | The point also churns membership. A churner's election ends with the connection it leaves, so its rejoin would need an election of its own; churn of the election itself is `of: 'subscription'`. |

`subscriberAlmDiagnostics` is what the subscribers' connects state as `almDiagnostics`. `'admissions'` logs every
inbound admission row and no other ALM row, which is all the verdict needs to prove a frame overtaken ("The
verdict"). It is also load on the pages whose ages the point measures. Any other value is
`invalid-subscriber-alm-diagnostics` at `$.subscriberAlmDiagnostics`.

`arrival` says when a room's subscribers connect once its group exists. Under `together` all do at once, and each asks
for its room join once. Under `waves` they connect `size` at a time, each wave `intervalMs` after the one before it, and
each request of a join may be asked `roomJoinAttempts` times while the server answers 503 (`rallar.roomJoinAttempts` in
`schema-and-capabilities.md`). Each wave is a role of its own, `...-subscriber-wave-<n>`, and its recipe waits before the
connect. The `connected` barrier's timeout grows by the last wave's delay and nothing else changes, so the window and its
gates are the same. Churners are in no wave. A bad value is `invalid-arrival` at its field.

A point states its lateness the same way: `{ kind: 'not-measured' }`, never an absent field, and a
point with it builds byte for byte the commands it built before the field existed.
`{ kind: 'measured' }` turns ALM diagnostics on on every publisher's page, the joining publishers'
too, and the record then reads each page's staging and opportunity diagnostics ("The boundaries"
below). A point whose `publishIntervalMs` is not longer than `publication.cadenceMs` offers at or
above the cadence: the stage hands on the newest value of a stream at each opportunity, so it
admits fewer frames than it is offered, by how late its boundaries run. Such a point must measure
its lateness, retain one value and have no loss and no churn. Its issues, each checked only where
the fields it depends on hold their own bounds (the interval and the cadence for all of them, and
`retainNewest` for its own):

| Code                                        | Path                         | When                                                                                                                                                              |
| ------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-lateness`                          | `$.lateness`                 | The lateness is of neither kind.                                                                                                                                  |
| `offer-at-or-above-cadence-unmeasured`      | `$.publishIntervalMs`        | The point offers at or above the cadence and does not measure its lateness: what its stage admits then depends on a lateness nothing would read.                  |
| `offer-at-or-above-cadence-retains-several` | `$.publication.retainNewest` | The point offers at or above the cadence and retains more than one value: an opportunity would hand on several, and the boundaries would not count frames.        |
| `offer-at-or-above-cadence-with-loss`       | `$.loss`                     | The point offers at or above the cadence under a seeded loss: the seed's draws assume every offered frame is handed on, so the plan's lost frames would not hold. |
| `offer-at-or-above-cadence-with-churn`      | `$.churn`                    | The point offers at or above the cadence and churns: a churner's owed frames assume every offered frame is handed on.                                             |

A granted topic is allowed at or above the cadence. A point below the cadence may measure its
lateness too; its plan and its gates are those of the point that does not.

A point states its topology the same way. `{ kind: 'not-checked' }` adds no command: the room runs on
whatever its API plans. `{ kind: 'stated', effective, layout }` sets nothing either; the room's owner
reads what the API gives the room and its run fails where that is not what the point states ("What a
run does" below). `invalid-topology` at `$.topology` is a topology of neither kind,
`invalid-topology-effective` at `$.topology.effective` a stated config that is not the five fields
of an effective config, which no answer of the API could match, and `invalid-topology-layout` at
`$.topology.layout` a stated layout that is no layout kind. `stated-topology-with-churn` at
`$.topology` is a stated topology in a point that churns, of membership or of subscription: the
owner's layout read stands between the `setup-complete` barrier and its first frame, and a churner's
cycles start at that barrier with its first stretch counted from there. Whether the stated config plans the
room's size as the stated layout is the API's planning rule and no rule of the family: the owner's
read of the settled room answers it in the run.

A point states its clock the same way. `{ kind: 'own' }` adds no command: a stamp is the publisher's
clock and an arrival the subscriber's, which are one clock only on one machine. On `{ kind: 'api-time' }`
every publisher and subscriber measures its own clock against the API's before it signs in, the stamps are written on the
API's clock and each arrival is put on it before its age is taken ("The clock of an age" below).
`invalid-clock` at `$.clock` is a clock of neither kind, and `api-time-with-churn` at `$.clock` a point on
the API's clock that churns: the frames a churner is owed are split by the loop children's and the
churner's own command times, which stay on each agent's own clock. The hosted
points of manifests 25 to 37 state `api-time`: their agents run on more than one machine. The local points
state `own`, except `granted-one-room`, which is manifest 25's point.

The interval, the window and the frame count are one publisher's: every publisher of a point sends
`frameCount` frames. The rate is the integer interval, so `configuredRateHz`
(`1000 / publishIntervalMs`) is never rounded. A threshold is the smallest whole count whose share
reaches its ratio: 57 of 60 at 0.95. A publisher's threshold is a share of its own frames. A
subscriber's is a share of the frames of all the room's publishers together, since it counts them
together: with two publishers of 60 frames, 114 of 120. Under a seeded loss on `ws`, the plan's
`expectedLostFrames` is the number of the seed's first `frameCount` draws below the ratio, read from
the platform's own `SeededTransportFaultDraws`, and a subscriber expects
`(expectedAdmissions - expectedLostFrames) x publisherCount`. Seed 7 at 0.25 drops sequence numbers
1, 2, 8, 12, 15, 21, 23, 24, 25, 29, 38, 39, 42, 43, 53, 54, 57 and 60 of 60 frames: 18 lost, 42
expected, 40 of them at 0.95. On `rtc` and `rtc-with-ws-fallback` `expectedLostFrames` is 0: a
refused frame is sent again. Below the cadence `expectedAdmissions` stays `frameCount` under any
loss, since the stage counts `admitted` when it hands a value on, before any carrier writes it.

At or above the cadence the plan's `offer` is `at-or-above-cadence` and it expects nothing that
depends on lateness. `expectedAdmissions` is the grid's count,
`ceil((frameCount - 1) x publishIntervalMs / cadenceMs) + 1`: the opportunities a stage whose
boundaries sat on the cadence's grid from the first send would run for sends exactly one interval
apart, 301 for 600 frames 50 ms apart at a 100 ms cadence and 300 for 300 frames at it. A run's
count is neither bounded by it nor under it: the lateness of its boundaries lowers what it admits,
and its sends' own durations, which lengthen the loop, raise it. Nothing is gated on it. `minAcceptedSends` and `minExpectedInboundMessages` are 1, `expectedInboundMessages`
is `expectedAdmissions x publisherCount`, and `maxInboundMessages`, a subscriber's ceiling, is
every frame the room's publishers offered, `frameCount x publisherCount`. `minStagedSends` is the
smallest count of `frameCount` that reaches `minSendSuccessRatio`, 570 of 600 at 0.95. Below the
cadence `maxInboundMessages` is `expectedInboundMessages` and every other figure keeps its value.

Each frame's payload is `{ seq, sentAtEpochMs, pad }`. `payloadBytes` is its serialised size at the
last sequence number; an earlier frame is smaller by the digits its sequence number lacks.
`payloadBytes <= publication.drain.bytes` is necessary, not sufficient: the stage charges the whole
message envelope against the drain budget. One run of the `one-room` local point charged about
1.5 KiB for a 256-byte payload (`drainBytesPercent` of 2.27 on a 65,536-byte budget). That is an
observation of that run, not a contract: no test pins it.

## What a run does

`createPublicationWorkloadRecipes(parameters)` returns `{ rooms: [{ group, roles }] }` with one room
per group of the point, in the groups' order, or every validation issue as its left
(`RallarValidationIssue[]`). A role is `{ kind, role, recipe, agentCount }`: its `kind` is
`publisher`, `subscriber` or `excluded`, its `role` is `publisher`, `joining-publisher`, `subscriber`,
`churning-subscriber`, `unsubscribed-holder` or `non-holder`, and `agentCount` is how many agents of
the room run its recipe. A room's roles come in this order: the publisher that writes the group (one
agent), the joining publishers (`publisherCount - 1` agents, absent for one publisher), the
subscribers that stay (the plan's `stableSubscriberCount`), the churning subscribers
(`churningSubscriberCount`, absent with no churn), and on a granted topic the unsubscribed holders and
the non-holders (the plan's counts, each absent at 0). Both excluded roles are of `kind` `excluded`:
their commands and their connection carry the prefix `publication-workload-excluded`. A churner's `kind` is `subscriber`: its commands and its connection carry the subscriber's
prefix, and only its `role` and its recipe say that it churns. Which agent runs which
recipe is not the family's to say, since it holds no manifest: the caller's role-map manifest gives
each recipe to its agents.

Every room runs the same commands in its own group. A recipe's `recipeId` is
`publication-workload-room-<n>-<role>`, with `n` the room's place
among the groups counted from 1, and its `name` carries the same number. Nothing else carries the
room: command ids, connection names and barrier ids are the same in every room. So every room's
results are read by the same command ids, and all rooms meet at the same four barriers and start
their windows together. It also means that an agent that fails before a barrier fails the agents of
every room there, not only its own room's, and that an agent that stalls holds every room at the
next barrier until that barrier times out.

Every role first runs the cohort setup the scale family also uses (`conformance/alm/cohort/`): sign
in, the first publisher's group, the connects, the audience wait, an accepted RTC layout that stays
stable, and the `setup-complete` barrier. A joining publisher joins the group as a subscriber does,
once a peer exists, under the first publisher's command ids and connection name. The setup is the
same for all three carriers. A `ws` point is therefore WS sends in a room that has also formed its
RTC layout; the conformance lane's `ws` cells connect on `messages.ws` and open no RTC lane.

On a granted topic every connect hears the topic as granted (`messageSelector: { topicId, access:
'granted' }`), the publishers send on it, and between the cohort's gathering and its settling every
role runs a stretch of its own:

1. The publisher that writes the group grants, once every member's connect passed the `connected`
   barrier, each agent of the room that holds a grant: `publish` to itself and to every joining
   publisher, `subscribe` to every subscriber and every unsubscribed holder, nothing to a
   non-holder. A publisher needs `publish` alone: it counts no frame, so it does not subscribe, and
   its page refuses its own send `no-publish-grant` until its snapshot holds the grant. Each grant
   is one request, `publication-workload-publisher-grant-agent-<k>`, since every grantee is then an
   active member. The publisher names its own principal `{auth.clientId}`; every other agent is
   named by its place `k` in the room, counted from 1 in the order the roles hand their agents out,
   as the placeholder `{principal:agent-<k>}`. A principal exists only once its agent's user does,
   and no recipe can learn one during the run, so a run resolves the placeholders before it starts.
   A manifest names each one by the agent that runs that place: the role-map entry
   (`createPublicationWorkloadManifestEntry`, `apps/rallar-black-box/src/hetzner/`) hands the agents
   out in the roles' order and re-keys `{principal:agent-<k>}` to `{principal:<agentId>}` with
   `resolvePublicationWorkloadPrincipals`. The run's materializer
   (`scripts/hosted-rallar/actions/materialize-hetzner-run-manifest.mjs`) then replaces each from a
   `--principals` file of agent id to principal id
   (`resolve-hetzner-run-manifest-principals.mjs`). It refuses a manifest that names a principal
   when no file is given, a file that lacks a named agent or gives one a blank principal or one
   holding `{`, and any materialized manifest that still holds `{principal:`. A caller that cannot
   name every agent's principal before the run cannot run a granted point.
2. Every role meets at the `grants-written` barrier, whose timeout holds the publisher's requests,
   then reads the room's head (`<prefix>-grants-read`) and waits until its page applied it
   (`<prefix>-grants-applied`), the lane's applied-head wait: the page's snapshot then holds every
   grant. A publisher's page freezes a frame's RTC audience to the sessions its snapshot grants
   `subscribe`, and a subscriber's page delivers only a frame its own snapshot grants it.
3. A subscriber elects its connection, `messages.subscribe` under the id `publication-workload`,
   until the election is `active` (`publication-workload-subscriber-subscribe`). The settling's
   `setup-complete` barrier that follows opens the window only once every subscriber's election is
   active. A grant and an election replan nothing, so the settling sees the layout the gathering
   left.
4. An excluded member's connect turns its page's ALM diagnostics on, and it proves so with
   `publication-workload-excluded-diagnostics-on`, a wait on its connect's `rallar-connect` phase
   stating `almDiagnostics: true`: its gates read those diagnostics, and a page without them would
   pass the gates having recorded nothing. The subscribers' pages, whose ages the point measures,
   record what `subscriberAlmDiagnostics` states, and the publishers' keep them off unless the
   point measures its lateness.

The owner of a point that states its topology, the publisher that writes the group, reads it twice
with its own session, each read one `http.request` with `assert`s on the answer's body:

1. Right after its own connect and before the `group-created` barrier, so before any member joins:
   `GET .../groups/<group>/topology/config` (`publication-workload-publisher-topology-config`), whose
   `effective` must hold every stated field with its stated value
   (`publication-workload-publisher-assert-topology-config`, operator `matchesShapeComplete`, which
   does not read the order of the answer's fields). A field the answer holds beside the stated ones
   is tolerated: a new field of the server's config is caught by the app's typed literal of the
   defaults and by the test that pins it to the server's. A setting another run left on the API or a
   config another caller wrote for the room fails the owner here, and every member then fails at the
   `group-created` barrier as soon as the control server sees the owner's failure. Every role's
   `group-created` barrier waits this read's timeout longer.
2. Right after the `setup-complete` barrier and before its first frame, and before the loss is
   armed: `GET .../groups/<group>/topology` (`publication-workload-publisher-topology-view`). Its
   `config.effective` is held to the stated config again
   (`publication-workload-publisher-assert-topology-view-config`), so a config written since the
   first read fails here, and its `acceptedSnapshot.topology` must be the stated layout
   (`publication-workload-publisher-assert-topology-layout`). The `complete` barrier's timeout holds
   this read with the window.

A joining publisher reads neither. The local `one-room` point states the API's defaults and a
star, which is what they plan for its three sessions (a tree starts at five), so that point's
browser run executes the three asserts. No workflow runs that spec: only a developer's own
`npm run test:rallar:full-stack:memory:publication-workload` does ("The local points" below). Run on the in-memory API with 15 agents: on the API's
defaults every assert passed with a tree; with `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51` on the API the
owner failed at the first config assert before any member was let in, the error naming the expected
and the read config, and every member failed at the `group-created` barrier.

Every publisher and subscriber of a point on the API's clock runs one `clock.offset` first, before its
sign-in (`<prefix>-clock`, 15 s at most), whose value is the agent's offset with its uncertainty. The publish
loop and the count name it as `clockFrom`. An agent that gets no offset fails at that command, so it
joins no room and records no age. A member a granted topic excludes stamps no frame and ages none, so it
measures none. Every role's `group-created` barrier, an excluded member's too, waits that command's timeout
longer. Each publisher measures again after the `complete` barrier and each subscriber after its count
(`<prefix>-clock-after`), before their gates. That second measurement is for the record alone: it runs as the
one child of a loop with `continueOnFailure`, so a reading that fails is recorded and fails no recipe, and no
command takes its offset. A `clockFrom` could not name it: it cannot name a `clock.offset` inside a loop.

A publisher of a point that measures its lateness, the joining ones too, connects with ALM
diagnostics on and proves it with `publication-workload-publisher-diagnostics-on`, the same wait
under the publisher's prefix, between the cohort's gathering and its settling: on a granted topic
after its page applied the grants, on the room topic right after the audience wait. Its recipe asks
for a `full` event history, as a subscriber's does, since the record reads the page's diagnostics.

Each publisher then runs:

1. Under a seeded loss, `publication-workload-publisher-loss-arm`: a `fault.inject` of fault id
   `publication-workload-loss` on `ws` for a `ws` point and on `rtc` otherwise, matching the frame
   type, with `action: { loss: { ratio, seed } }` and `remaining: 'until-cleared'`.
2. A `loop` of one `messages.send` per frame, `publishIntervalMs` apart, with `purpose: 'live'`, the
   point's publication policy, carrier and `ttlMs`.
3. A pause of `publication.cadenceMs + ttlMs`. After it the stage holds no frame of the window, so
   its counters are final, and no frame of the window is still resubmitted. A long lifetime
   lengthens every run by that much.
4. Under a seeded loss, `publication-workload-publisher-loss-release`: the same fault with
   `remaining: 0`, whose result's `acted` counts are the fault's totals.
5. `stats`, then the `complete` barrier, whose timeout holds every command of the window, the two
   fault steps included.
6. Its gate: below the cadence `publication-workload-publisher-assert-accepted-sends`, the stage's
   `admitted` counter at least `minAcceptedSends`; at or above it
   `publication-workload-publisher-assert-staged-sends`, the stage's `staged` counter at least
   `minStagedSends`, since what the stage admits there depends on its lateness. Under a seeded loss,
   then `publication-workload-publisher-assert-loss-acted`: the release's `acted.drop` is at least 1.

A subscriber waits at the `complete` barrier and then runs:

1. `messages.received` for the frame type, with `count: minExpectedInboundMessages`,
   `ageFrom: 'sentAtEpochMs'` and a window of `ttlMs`. The count is by frame type, so it takes the
   frames of every publisher together: a subscriber can reach it though one publisher delivered
   little.
2. Its gates: no message without an age, as many ages as messages, and no more messages than the
   plan's `maxInboundMessages`: below the cadence the room's publishers' frames together, less those
   a `ws` loss drops; at or above it every frame they offered, while the count asks for one. A
   subscriber arms no fault.
3. `stats`.

An excluded member waits at the `complete` barrier, reads its `stats`, and then answers its gates
over its page's whole history, each an `absent` wait of no length:

1. `publication-workload-excluded-no-copy-ws` and `-no-copy-rtc`: no copy of the frame type on its
   inbound log, on `rallar.browser.ws.message` or `rallar.browser.messages.rtc.message`.
2. `publication-workload-excluded-no-dispatch-<disposition>`, one for each of `ordering-retry`,
   `ordering-completed`, `consumer-unavailable`, `port-retry`, `port-threw` and `port-returned`: no
   ALM inbound `dispatch-decision` for the frame type with that disposition. The page records each
   of them only for a frame whose plan delivers it here, after the plan's `localDelivery` check, on
   the way to the application's port; a frame it only forwards ends `local-disabled` or records no
   dispatch at all.

The first gate fails a breach the harness's own listeners see: the connect's WS subscription logs a
WS copy whatever the election, so over `ws` a frame the server sent to a member outside the
intersection is logged. The second fails a breach no listener sees: over RTC the harness hears a
granted topic only through an election, so a page with no election has no listener of it, and a copy
the product delivered there would log nothing; but its plan would still take the dispatch toward the
application, which the page's ALM diagnostics record. Counting logged copies alone would prove
nothing over RTC. Either gate holds only while the page records its events: a page whose history
evicted any fails the spec's page check, and the diagnostics wait proves they are on. A product that
delivered a frame to the application by a path that takes no inbound dispatch would pass the second
gate: the gate reads the one path the inbound runtime has.

An unsubscribed holder runs with ALM diagnostics on and, over RTC, is in each frame's frozen audience,
so it admits every frame. If the layout makes it a relay toward a subscriber, its diagnostic cost
sits on that subscriber's path, and the subscriber's ages measure it too. The record does not hold
the layout; a run's own `rallar.browser.formation.ready` events do. A layout is the server's choice
per run: of the six `rtc` runs of the two granted points below, the unsubscribed holder sat on a
subscriber's path in one (`granted-one-room`, run 3), relaying to the non-holder, which relayed to
both subscribers, and was a leaf in the other five; the non-holder relayed toward a subscriber in
three. A relay admits and forwards every frame whether or not it holds a grant.

A churning subscriber runs the subscriber's setup, its connect saying `leaveRoomOnClose: true`, and
then, after the `setup-complete` barrier, `cycleCount` cycles under the ids
`publication-workload-subscriber-cycle-<k>-...`:

1. `present`, a pause of `presentMs`; `leave`, a `close` under the SDK timeout and a 1,000 ms margin;
   `absent`, a pause of `absentMs`.
2. `connect`, the setup's own member connect again, on the subscriber's connection: a room join with
   the restored session and its readiness.
3. `audience-ready`, the cohort's audience wait for every agent of the room, matched only on events
   since the cycle's `connect`: the setup's audience is still on the log, and a full count logged
   during the close is no rejoin. Every agent means every agent: in `six-agent-churn` a churner's
   wait also holds until the other churner has rejoined, so its `rejoinToReadyMs` partly measures
   the other's rejoin.
4. `layout-accepted`, the cohort's accepted-layout gate, whose end is the cycle's ready point.

The rejoin is the connect, the audience wait and the accepted-layout gate again, and no more. The
cohort's stable-layout wait is not part of a cycle: it sits out a re-plan, which in one run of
`six-agent-churn` took 17.1 s after the first rejoin and pushed the second cycle's leave past the
window's end, so that cycle met no frame after its rejoin. The ready point is the accepted layout,
not a stable one. No barrier stands in a cycle. It then waits at the `complete` barrier and counts
as a subscriber does, under the same three guards, with `count` the frames every publisher's loop is
sure to have submitted before its first leave, `floor(presentMs / publishIntervalMs)` each less those a `ws` loss drops among them, at
`minReceiveRatio`. With churn, the `complete` barrier's timeout, the same for every role of every
room, is the longer of the publisher's window and the churner's cycles summed from their own
timeouts. For the two cycles of 6 s and 3 s of `one-room-churn` that is 503.9 s, against the
publisher's 98.1 s for its 45 s window: each cycle's 9 s of pauses, its 46 s leave, its connect of 95 s and readiness of 46.95 s,
its 45 s audience wait and its 10 s gate. These are the allowances of the rejoins, not their
expected time.

A subscription churner runs a subscriber's setup on a granted topic: it is granted `subscribe` and
elects before the window, and its connect stays in the room. After the `setup-complete` barrier it
runs `cycleCount` cycles under `publication-workload-subscriber-cycle-<k>-...`:

1. `present`, a pause of `presentMs`; `leave`, a `messages.unsubscribe` of the election
   `publication-workload`, and `assert-lapsed`, that the release ended it `lapsed`; `absent`, a
   pause of `absentMs`.
2. `subscribe`, the setup's own subscribe until the election is `active`: a new token under the same
   id, since the old one lapsed. Its start is the cycle's return and its end the ready point.

No close, connect or layout wait stands in a subscription cycle, and no barrier. It then waits at the
`complete` barrier and counts as a membership churner does, the frames of its first stretch, before
its first unsubscribe: the page's connection never closes and its inbound log keeps every stretch,
so the count needed no change. Of the cycle's results, `toPublicationWorkloadChurnerCycleCommandIds`
names the unsubscribe as `leave` and the subscribe as both `rejoin` and `ready`.

Three facts of the runtime decide this shape. A headless worker's page closes without leaving the
room (`leaveRoomOnClose` is false there, and a close then only disconnects), and a connect's own
`rallar` block overrides the page's setting, so the churner's connects carry it. A close neither logs
out nor empties the runtime's event log: only a `reset` does, so the count after the last rejoin reads
the copies of every stretch, under the one connection name. And the cycles are unrolled, not a loop:
a loop resolves its placeholders at any depth of its children, so the accepted-layout gate's own
result reference `...:i{loop.iteration}:c1:...` inside a loop of cycles would name the outer loop's
iteration and the gate would read no result.

The subscriber's recipe asks for a `full` event history, because the count reads the page's whole
inbound log. A distributed manifest that names its own `eventHistory` replaces it, so a manifest of
the family names none. A barrier id is used once per control run, so each run needs a control run of
its own. A subscriber whose count fails stops there: its `received` value is recorded, its `stats`
is not. A publisher that fails in its window fails every other agent of the run, in every room, at
the `complete` barrier.

### An observed window

`createPublicationWorkloadRecipes(parameters)` builds a point's own run: its live frames, held to its
gates. `createPublicationWorkloadWindowRecipes(parameters, window)` builds the same rooms and roles with
the window stated beside the point. `{ kind: 'gated' }` is the point's own run, and
`publication-workload-pinned-recipes.test.ts` holds the recipes of the points of that time to the
hashes they had before a window could be stated, except the two whose size is a game's own frame. `{ kind: 'observed', commandIntervalMs, commandTtlMs }`
is for a run on a bad network, which must record its figures and not end on them. The window is no field
of a point: a point says what is sent and what is owed, and its manifest, its record and its verdict
are of a gated run only.

An observed window changes four things:

- **Each publisher sends two streams at once.** `publication-workload-publisher-streams` is a `parallel`
  of two groups, `live` with the loop `publication-workload-publisher-frames` and `command` with the loop
  `publication-workload-publisher-commands`. A command is `purpose: 'command'` of the type
  `room.publication-workload.command.v1`, every `commandIntervalMs`, with `ttlMs: commandTtlMs`. It states
  no reliability and no receipt, so it has the product's own for a command: at least once, receipted by its
  receivers. Its payload is built as a frame's is, `{ seq, sentAtEpochMs, pad }` of `payloadBytes`, with
  a sequence of its own. A child of a `parallel` runs under an id its parent extends, so the loops'
  results stand under `publication-workload-publisher-streams:g1:live:c1:publication-workload-publisher-frames`
  and `...:g2:command:c1:publication-workload-publisher-commands`.
- **Both loops end by the clock.** Each has `durationMs: windowMs` beside the count of its stream, and
  ends at whichever comes first. A loop pauses one interval after each send returns, so a send that waits
  makes it offer fewer messages: the loop's child results say how many it offered, and the count how
  many were scheduled. It reads the clock between iterations only, so a window ends up to one send later,
  10 s at most by the send's budget. Its timeout holds that send and a pause, so it cuts neither short.
  Only a page that stalls longer times a loop out; that fails the loop, not the `parallel`, whose own
  timeout is one `windowMs` later. A page that stalls past that one too does fail its run.
- **No figure of the window fails the run.** The publisher's gate and the subscriber's three guards are
  not there. The subscriber's `messages.received` asks for 0 frames, so it settles at once on what the
  log holds. What still ends a run is what is no figure: the whole setup, with its clock measurement and
  the asserts of a stated topology; the `complete` barrier; and the `stats` command.
- **Every page hears both types and keeps its whole event history**, publishers too, since each receives
  the others' messages. Each connect selects the family's topic and names the command's type beside the
  frame's. The publisher's drain is the cadence and the longer of the two lifetimes, so the last command
  has been receipted or has expired by its end.

`validatePublicationWorkloadWindow` states its issues; they come only for a point that has none of its own:

| Code                                           | Path                         | When                                                                                                                      |
| ---------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `invalid-window`                               | `$.window`                   | The window is of neither kind.                                                                                            |
| `invalid-command-interval-ms`                  | `$.window.commandIntervalMs` | Not a positive whole number of milliseconds.                                                                              |
| `window-not-multiple-of-command-interval`      | `$.window.commandIntervalMs` | `windowMs` is no multiple of it.                                                                                          |
| `send-count-above-limit`                       | `$.window.commandIntervalMs` | A publisher's frames and commands together are more than 2,000. The runtime holds each loop alone to that.                |
| `invalid-command-ttl-ms`                       | `$.window.commandTtlMs`      | Not a positive whole number of milliseconds.                                                                              |
| `payload-bytes-below-command-template-minimum` | `$.payloadBytes`             | Smaller than a command's payload with no filler at its widest sequence number, which can have more digits than a frame's. |
| `observed-window-above-loop-duration-limit`    | `$.windowMs`                 | More than 3,600,000 ms, the longest a loop may run by the clock.                                                          |
| `observed-window-with-loss`                    | `$.loss`                     | The point has a loss of its own: the network its agents meet is what the window observes.                                 |
| `observed-window-with-churn`                   | `$.churn`                    | The point churns: a rejoin that fails would end the run.                                                                  |
| `observed-window-with-granted-topic`           | `$.topic`                    | The point is on the granted topic: the members it excludes are there to be gated.                                         |

The record's and the verdict's decoders take a frame by its type, so they leave every command's arrival
out: a frame lost under a command's own number and sender stays lost. They do not judge an observed run:
the publisher's loop has another id there, so its figures cannot be read. The severe-environment run below reads its commands with decoders of its own.

### The severe-environment run

One run of the severe-environment profile is an observed window on a network that settles, turns bad and
recovers. It runs on the conformance lane's three pages behind the lane's two relays, with the API on
PostgreSQL. After it the run takes a few of the lane's own cells through the same condition ("The cells of a
run" below). `npm run db:up` starts the repository's own server:

```sh
npm run db:up
DATABASE_URL=postgresql://app:app@localhost:5432/appdb RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION=mobile-like \
    RALLAR_BLACK_BOX_ALM_SEVERE_CARRIER=ws npm run test:rallar:full-stack:postgres:alm-severe
```

`DATABASE_URL` names any PostgreSQL 16 server whose user may create databases. The run only connects to the
database it names: it creates one of its own there, migrates it, and drops it after Playwright has stopped
the API, also when the run failed or was stopped. All of that is outside the run's phases. So no run
reads what an earlier one left. Without the variable, or without an answer from the server, the command ends
before Playwright starts. A run that was killed outright leaves its database, `rallar_bb_alm_severe_<id>`; no
later run meets it, and nothing drops it but you.

There is no in-memory variant. That API runs its database in the one thread that also passes messages on, which
blocks it for about 50 ms after each receipted `command` and gave `ws` a long tail. With PostgreSQL in a process
of its own the block is 2 ms. The run file's `apiMode` is what the run's own API answers to an administrator's
`GET /api/admin/operations/system`, and not what the run was asked for. Even so, the 95th percentile of a `live`
message sent just after a `command` was 42 to 61 ms over `ws` on a healthy network (two runs), against 16 to 20
over `rtc` (one run). The cause is not known.

The condition is `good`, `mobile-like`, `poor`, `narrow` or `past-the-limit`. One whose longest round trip
a page of the build cannot connect within is refused before a page opens. Each states its message size, and
`narrow` has larger messages, so that a publisher's connection is offered slightly more than its cap:
measured without the cap, 1.02 to 1.05 times on `ws`, and 1.15 to 1.22 times for each link on `rtc`. On `ws` the page
that only receives has both publishers on one connection, so twice its cap. `RALLAR_BLACK_BOX_ALM_SEVERE_SEED` is 1 where unset. `RALLAR_BLACK_BOX_ALM_SEVERE_SETTLED_MS`,
`_BAD_MS` and `_RECOVERY_MS` shorten a phase for a trial of the profile itself. A run starts servers of its
own and takes none it finds running, since its record names their commit. A run that cannot read its own
commits (`git merge-base HEAD origin/main`) is refused before a page opens: figures compare only between
runs with one main commit.

Each run writes one JSON file to `RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR`, `tmp/alm-severe/runs` where
unset:

- **`<runId>.json`, `kind: 'run'`**, holds what was applied, what the relays carried in each phase, every
  measure with its limits, the branch commit and the main commit it holds, the model and count of the machine's
  processors, and the decoded record the
  measures were computed from. `standing` is `may-be-baseline`, or `trial` with every reason: the build
  cannot run a condition that is meant to be under its connection limit, a phase had another length, the
  checkout held uncommitted changes, or the API did not run on PostgreSQL.
  `cells` holds what became of each cell. The file is written after the stream, every cell in it still
  `not-run`, and again after each cell, so nothing that becomes of a cell can take the stream's record away.
- **`<runId>.refused.json`, `kind: 'refused-run'`**, is what a run leaves whose pages' logs do not settle a
  fact, or whose relays, counted over the whole run, do not show that it went through them. It holds every
  issue, the evidence without its event rows, and the path of the journal that has them. It holds no
  record and no measure, and its test fails with the first twenty issues.

A run whose page's recipe ends before both publishers have sent stops at once with that recipe's error,
and leaves no file.

What the figures say:

- **A message belongs to the time it was offered.** Its age, phase and slot count from when the loop began
  the send. A send whose command gave up after 10 s, or whose wait ended still `submitted`, is admitted
  when its page says it took the message in, however late; `admittedAtEpochMs` keeps that time.
- **`missing` accounts for every message that did not arrive**, row by row: `neverAdmitted` by the sender's
  page; `refused` by the receiver's page, per reason, with how many before the message's own deadline and
  the longest such lead; `keptBack`, which the receiver's page took in and did not hand over; and
  `noTrace` at the receiver. Each part says how many were sent during a stall, how many before any, and of
  the others the longest time since a stall had ended. The parts sum to the count. None names a cause: the
  channel sends a lost datagram again by itself, and no page logs that.
- **`untilNormal` is the time to the first ten seconds in a row that are normal**: the median age is at
  most 50 ms above the settled phase's median, every message offered arrived and no publisher that had one
  due was silent. A second in which nothing was due neither counts nor breaks the row. The settled 95th
  percentile is no reference: over `ws` a healthy network has a tail, which on the in-memory API hid 100 ms more
  on each message. The 50 ms hide a lasting delay smaller than about that. Over `rtc` and
  `rtc-with-ws-fallback` the figure may judge a mechanism. Over `ws` it is reported only, for both kinds, since
  its rule failed too often there on a healthy network (D1351); the summary marks it so.
- **The way back.** The player presses reconnect on a page that has given up when the network returns, and
  on one that gives up during the recovery phase as soon as it does. `triggeredReturns` says what brought
  the page back: only `trigger` credits the press, and `send` is a send that connected first. `beforeNetworkReturnedMs` says
  how long before the network returned each page gave up. One that gave up only later was still trying as
  the network returned, so its press is counted and never timed.
- **`retriesCharged`** counts the retries the sender's page charged when a receipt wait ended. It is no count of
  copies: a page whose channel is full holds the copy back and is charged all the same.
- **`spentReceipts`** counts the messages whose last receipt wait ran out, by the phase it ran out in and by
  carrier, from the pages' own counters. Over `rtc` or `ws` the sender then reports the message `failed`; over
  `rtc-with-ws-fallback` one that ran out on `rtc` goes on over `ws`. The pages do not name these messages, so
  `reachedEveryReceiverAtLeast` is a lowest number: each page's higher count of the two carriers, less every `command` that
  some receiver did not get. It takes no publisher to have relayed for the other. A phase whose count cannot be told,
  with a failed read in it or a new connect of a page that had a connection as it began, is `not-measured`.
- **`linkEstimates`** holds what each page answered of `rallar.messages.readLinkEstimateDiagnostics()` as each
  phase ended, in the product's own figures, with what each means and its unit in `meaning`. The harness asks
  the page itself, once the relays have changed, and no change of the network waits for the answer. A page
  without a connection is `not-connected` and a figure without a sample `no-sample`, never 0. An estimate runs
  on through the phases: it still holds older samples, and its counts are those of the page's whole connect.
- **`serverResends`** is what the server published again by itself in each phase and in the tail: the
  difference of its live resend's `republished` and `recipientsResent`, read as an administrator from
  `GET /api/admin/operations/realtime` at each end. They cover the API process, which holds this one room, and
  `command` sends over `ws` alone. A resend counts in the phase the server made it in, whichever phase the
  message is of, and is a second copy only for a recipient the first one reached. A phase with a failed read at
  one end is `not-measured`.

The spec is `full-stack-alm-severe-environment.spec.ts`; the recipes and the phases are in
`conformance/alm/severe-environment/run/`, the decoders of the pages' logs beside it in `record/`, the measures in `measures/`, the cells in `cells/`, and the summary in `summary/`.

#### The cells of a run

After its stream a run takes one existing cell of the conformance lane for each of four features through its
condition. They answer which feature stops working, which the stream does not. The lane's own runner runs them
(`tests/playwright/rallar-black-box/alm-lane-cell/`), with their own assertions, faults and time limits.

| Feature               | Cell                      | Carriers               | Pages | Why this one                                                                                      |
| --------------------- | ------------------------- | ---------------------- | ----- | ------------------------------------------------------------------------------------------------- |
| Receipts              | `missing-recipient-retry` | all                    | 3     | Its receipt needs a second copy, sent 2 s after the first. Needs the PostgreSQL API over `ws`.    |
| Ordering              | `edge-order-stream`       | all                    | 2     | Eight sends, the third arriving before the second, handed over in order.                          |
| Carrier hand-over     | `hand-over-mid-stream`    | `rtc-with-ws-fallback` | 3     | Ten ordered sends, of which four leave RTC for WS. Only this carrier has a second one.            |
| Rejoin after a reload | `delivery-reload`         | all                    | 2     | A stored send that the reloaded page restores, reconnects with and delivers. The shortest reload. |

Considered and left out: `delivery-baseline`, `aggregated-receipt` and `fallback-within-deadline`, whose one send
leaves its page before the network can change; `delivery-lifecycle`, which also tests cancel and supersedence;
`edge-order-loss-stream` and `ordering-gap-repair`, which lose or hold messages of their own to test repair; and
`edge-order-reload`, which waits out a held send of two minutes.

- **Isolation.** Each cell has pages of its own, a room of its own and a control run of its own,
  `<runId>-<cell>`, on the run's servers, relays and database. No cell can fail for what an earlier one left.
- **When the network changes.** The pages connect and the room settles on a good network. The condition starts
  as the last page reports that its role passed the cell's `armed` barrier, which the harness reads from the
  page's own browser: in the runs so far 3 ms before to 72 ms after the cell's first send, and
  `changedAfterFirstSendMs` states it for each cell. So a cell's first few sends may still leave on a good network.
  `sends` counts the sends that began while the network was bad, and those that began during a stall. It counts
  neither a copy sent again nor a send that a stall met on its way. So the receipts cell, whose one send leaves
  just before the change, has 0 there: what meets its bad network is its second copy.
- **How bad, and for how long.** The changes are those of the stream's bad phase from its start, made by the
  same code from the same condition and seed. They last until the cell ends, and at the longest 240 s, which is
  the lane's own longest cell: 180 s for its recipes and twice 30 s to end them. A cell that outlived that would
  go on with a good network and say `restoredBy: 'longest-bad-period'`.
- **Stalls come at the stream's times**, counted from the change, and so seldom meet a cell's sends. The
  sends of a cell were answered 0.5 to 7.5 s after the change in the runs so far, and most of the rest is a wait of
  17 s that proves an absence. The first stall comes after 7.5 s at the earliest in `poor` and after 15 s in
  `mobile-like`; with seed 1 at 16.9 and 33.8 s. So a cell that passed says nothing of stalls. `stalls` states those a cell met.
- **The reload cell** has a good network again before the reloaded page gets its document, since joining on a
  bad network is not measured (ruling 8). It holds its send on the page until then. So it shows that a page that
  spent 17 s on the bad network keeps its work and rejoins, and not that anything was delivered over it.
- **Outcomes.** `passed`; `failed`, with the lane's own words for each check that did not hold; and `not-run`, with
  the reason: its pages did not open, it ended before every role was armed, the harness failed, the run ended
  before it, or the cells before it took more than 4 minutes, after which no other cell starts. A run whose stream
  left no record starts none.
- **A failed cell does not fail the run.** It says that the feature did not work on that network within the lane's
  limits, which are set for a good network. That is no product bug by itself. A cell that fails on `good` is a fault
  of the harness or a real failure, and has to be explained before any other result of that run is used.

#### The summary over repeats

```sh
npm run test:rallar:full-stack:postgres:alm-severe:summary -- --output-dir tmp/alm-severe/summary \
    --asked mobile-like/ws=5 --asked mobile-like/rtc=5 tmp/alm-severe/runs/*.json
```

It writes `summary.json`, with every value of every figure and its seed, and `summary.md`, with one table per
condition and a column per carrier. `--asked` states how many runs of a cell were asked for, since a run that
stopped early leaves no file: the summary counts per cell the runs asked for, those that gave a record, those
refused, which it names and uses in no figure, and those without a file. For each of the lane's cells it counts
how many of those runs it passed, failed or was not run in, and how many left no file, with every reason.

It writes nothing, and names each difference, when two files differ in the main commit, the branch commit or
its uncommitted changes, the entry limit, the server settings, the stream, the API mode, the version of the
record or, within one condition, the phase lengths or the condition's own figures.

The rules by which pairs of players and pages become one figure of the room stand in both files. A result that is
no number, such as `not-recovered`, is counted by its word beside the median and is never in it. The spread within
a seed, given where one has several runs, is apart from the spread between seeds, and both are of the seeds run
and not of all schedules. The summary is a trial when any of its runs is, with the reasons,
and when no run gave a record.

#### The severe-environment run on GitHub

[`alm-severe-environment-observation.yml`](../../../../.github/workflows/alm-severe-environment-observation.yml)
runs the profile on hosted runners and joins its runs into the summary. It is an observation: it is started by
hand only, and no pull request, gate or deployment starts it or waits for it.

```sh
gh workflow run alm-severe-environment-observation.yml --ref <branch> -f conditions=good,narrow -f carriers=ws
```

GitHub starts it only once its file is on `main`; `--ref` then runs a branch's own version of it.

- **Inputs.** `conditions`, `carriers` and `seeds` are comma-separated lists, by default all five conditions, all
  three carriers and the seeds 1 to 5; `repeats` is the number of runs of each seed, by default 1. The first job
  refuses a value it does not accept, with the reason in its summary, before any run starts. `keep_journals` keeps
  the event journals of good runs too, about 100 MB each.
- **Jobs.** One job for each carrier, seed and repeat runs every condition once, one after another. So the runs of
  a cell are on as many runners as it has runs, and its spread between seeds holds the difference between runners
  too, which the summary cannot tell apart. `good` draws nothing from its seed, so its spread is of runners and
  runs alone.
- **PostgreSQL.** Each job has a server of its own beside it, and each run a fresh database on it, as in a local run.
- **Order.** A job of the first seed runs the conditions in the order asked for; each next seed, and each next
  repeat, starts one condition later in that list and goes round. Over the five seeds each of five conditions has
  each place in a job once, so a trend along a job falls on all of them alike.
- **A condition the build refuses**, `poor` while the entry limit is under its 800 ms, is run by no job. The summary
  counts its runs as asked for and without a file, and states the reason above its tables.
- **Cost, by calculation** from runs on a development machine: the stream (`good`, `narrow` and `poor` 3.5 minutes
  each, `past-the-limit` 5.2, `mobile-like` 5.2, servers and page build included), the cells after it (1.4 minutes
  over `ws` and `rtc`, 2.1 over the fallback carrier, on every condition), 2 minutes of set-up for a job, and an
  estimated minute more for a job's PostgreSQL server and databases. The default inputs make 15 jobs of 30 minutes, or
  34 over the fallback carrier, with 75 runs: about 8.0 runner-hours; without `poor` 60 runs in jobs of 26 and 29
  minutes, about 6.7. Eight jobs run at a time, so that the gates keep runners: about 64 minutes in all. A slower
  runner lengthens the start of each run and of each cell, and not the phases. Each repeat adds as much again.
- **At the worst.** A cell that fails ends at the first of its own limits: in a trial at a delay of 8.7 s each way
  three of four cells failed, each in 15 to 21 s, and the four took less time than when they pass. By calculation the
  cells of one run take at most 4 minutes in which one may start, and 4 for the last. A run that hangs is ended after 15
  minutes, and its migrations after 2, so five of them still end within the job's limit of 100. A run ended so in its
  cells keeps its stream's record, and the cells still to run are `not-run`.
- **Results.** The summary of the workflow run holds `summary.md`, or the reasons why the runs could not be joined,
  and for each job its runner's CPUs and image and the result of each run. A run that fails or is refused stops no
  other; its job is red. The artifacts: `alm-severe-summary-<commit>` with both files of the summary and
  `alm-severe-runs-<job>-<commit>` with the run files, refused ones too, for 30 days;
  `alm-severe-diagnostics-<job>-<commit>` with every run's log, and the journals of the runs that failed or had a cell that
  did not pass, for 7.

**The baseline** is two starts on one commit: one with the default inputs, and one with
`-f conditions=mobile-like` for that condition's second run of each seed (D1348). Each start summarizes its own
runs. To join them, download the `alm-severe-runs-*` artifacts of both, each start's into a
directory of its own since both use the same names, and run the summary command above over all
the files, with `--asked mobile-like/<carrier>=10` and `=5` for every other cell.

Figures of a hosted runner and of another machine are not to be compared: the summary does not know the machine.

## The local points

```sh
npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=two-rooms npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-ws-loss npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-rtc-loss npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-churn npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=six-agent-churn npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=granted-one-room npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=granted-subscription-churn npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=granted-subscription-churn-ws npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-lateness npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-at-cadence npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-above-cadence npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-pose-frames npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-motion-frames npm run test:rallar:full-stack:memory:publication-workload
RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT=one-room-snapshot-frames npm run test:rallar:full-stack:memory:publication-workload
```

`tests/playwright/rallar-black-box/publication-workload-local-points.ts` holds fifteen points.
`full-stack-publication-workload.spec.ts` beside it runs them, one
test each, and has a sixteenth test that fails the run when `RALLAR_BLACK_BOX_PUBLICATION_WORKLOAD_POINT`
names none of them. No generated local point can prove a frame overtaken: each states `subscriberAlmDiagnostics: false`, so any missing frame fails the test ("The verdict"). A run of the script runs the point the variable names, `one-room` where it is
unset, and skips the other points' tests. A point is a distributed run on headless agents against
the in-memory API. Every point's frames have a 5 s lifetime, and but for two lateness points and the three game-frame points every point sends 256-byte payloads 500 ms apart. The two
loss points are `one-room` under the conformance lane's seeded loss, a quarter from seed 7, whose
first lost frames the lane already pins. The two churn points are a room of three and a room of six,
with one, then two, subscribers churning twice, over a 45 s window: two cycles of 6 s and 3 s and
their rejoins do not reliably fit in 30 s, where a rejoin of 4.5 s left a second cycle no frame after
its ready point. The granted point is `one-room` on the granted topic in a room of five: one
publisher, two subscribed members, one unsubscribed holder and one non-holder. Every point's
manifest is the one the hosted catalogue's builder makes. For a granted point the spec registers the
user of each agent the manifest names as a principal before the worker starts, and resolves the
manifest with the materializer's own resolver from those users' principals; it checks the record's
excluded members as the recipes' gates do. The two subscription churn points
are that room over a 45 s window, one of its two subscribers churning its election twice, 6 s
subscribed and 3 s not, over `rtc` and over `ws`. Only `one-room` itself states its topology; every point derived from it
here checks none. The three lateness points are `one-room` with
its publisher's lateness measured: `one-room-lateness` at its 500 ms, beside `one-room` the cost of
the diagnostics on the publisher's page; `one-room-at-cadence` at the 100 ms cadence, 300 frames;
and `one-room-above-cadence` at 50 ms, 600 frames in 30 s. `one-room-at-cadence` does not hold its
lane busy: a loop sleeps one interval after each send returns, so its sends are a cadence and a
send's own duration apart, the lane goes idle between them, and every frame opens an opportunity
of its own. The three game-frame points are `one-room` with its lateness measured and payloads of
the sizes the games' own builders give ("The games' frame sizes" below): `one-room-pose-frames`, an
AR Eye pose event as its director sent it until #1078, 1,867 bytes, with the game's 20 Hz as the cadence,
50 ms, offered 40 ms apart; `one-room-motion-frames`, a Relic motion frame, 464 bytes, with the
game's 33 ms as the cadence, offered 25 ms apart, on `rtc-with-ws-fallback`; and
`one-room-snapshot-frames`, the AR Eye arena snapshot of eight players, 21,110 bytes, once a second
at the 100 ms cadence. The pose and the motion point offer above their cadence so that a boundary
paces every frame. The sizes are the games'; the carriage is the family's live publication, which
is not how a game sends a pose or a motion frame.

| Point                           | Carrier                | Loss             | Rooms | Agents a room                                                                                  | Publishers a room | Window | Frames a publisher | `minSendSuccessRatio` | `minReceiveRatio` |
| ------------------------------- | ---------------------- | ---------------- | ----- | ---------------------------------------------------------------------------------------------- | ----------------- | ------ | ------------------ | --------------------- | ----------------- |
| `one-room`                      | `rtc`                  | none             | 1     | 3                                                                                              | 1                 | 30 s   | 60                 | 0.95                  | 0.95              |
| `two-rooms`                     | `rtc`                  | none             | 2     | 3                                                                                              | 2                 | 15 s   | 30                 | 0.95                  | 0.9               |
| `one-room-ws-loss`              | `ws`                   | 0.25 from seed 7 | 1     | 3                                                                                              | 1                 | 30 s   | 60                 | 1                     | 1                 |
| `one-room-rtc-loss`             | `rtc`                  | 0.25 from seed 7 | 1     | 3                                                                                              | 1                 | 30 s   | 60                 | 0.95                  | 0.95              |
| `one-room-churn`                | `rtc`                  | none             | 1     | 3, 1 churning 2 x (6 s + 3 s)                                                                  | 1                 | 45 s   | 90                 | 0.95                  | 0.95              |
| `six-agent-churn`               | `rtc`                  | none             | 1     | 6, 2 churning 2 x (6 s + 3 s)                                                                  | 1                 | 45 s   | 90                 | 0.95                  | 0.95              |
| `granted-one-room`              | `rtc`                  | none             | 1     | 5, granted: 2 subscribed, 1 unsubscribed holder, 1 non-holder                                  | 1                 | 30 s   | 60                 | 0.95                  | 0.95              |
| `granted-subscription-churn`    | `rtc`                  | none             | 1     | 5, granted as `granted-one-room`, 1 of the 2 subscribers churning its election 2 x (6 s + 3 s) | 1                 | 45 s   | 90                 | 0.95                  | 0.95              |
| `granted-subscription-churn-ws` | `ws`                   | none             | 1     | as `granted-subscription-churn`                                                                | 1                 | 45 s   | 90                 | 0.95                  | 0.95              |
| `one-room-lateness`             | `rtc`                  | none             | 1     | 3, lateness measured                                                                           | 1                 | 30 s   | 60                 | 0.95                  | 0.95              |
| `one-room-at-cadence`           | `rtc`                  | none             | 1     | 3, lateness measured, 100 ms apart                                                             | 1                 | 30 s   | 300                | 0.95                  | 0.95              |
| `one-room-above-cadence`        | `rtc`                  | none             | 1     | 3, lateness measured, 50 ms apart                                                              | 1                 | 30 s   | 600                | 0.95                  | 0.95              |
| `one-room-pose-frames`          | `rtc`                  | none             | 1     | 3, lateness measured, 1,867-byte payloads 40 ms apart at a 50 ms cadence                       | 1                 | 30 s   | 750                | 0.95                  | 0.95              |
| `one-room-motion-frames`        | `rtc-with-ws-fallback` | none             | 1     | 3, lateness measured, 464-byte payloads 25 ms apart at a 33 ms cadence                         | 1                 | 30 s   | 1,200              | 0.95                  | 0.95              |
| `one-room-snapshot-frames`      | `rtc`                  | none             | 1     | 3, lateness measured, 21,110-byte payloads 1 s apart                                           | 1                 | 30 s   | 30                 | 0.95                  | 0.95              |

Over `ws` the seed decides which frames are lost, so `one-room-ws-loss` asks for exactly what it
expects: the stage hands on all 60 frames, and each subscriber counts exactly the 42 the loss lets
pass and refuses a 43rd. `one-room-rtc-loss` keeps the family's band of 0.95, which is a band for a
loaded machine and not a loss allowance: at this ratio a frame is lost only after about ten refusals
in a row at one hop, or on a page that stalls for most of a publish interval. A product that
stopped resubmitting a refused frame would, by the seed's own draws, lose at least 18 of its 120
sends and fail it: the first 60 draws of seed 7 at 0.25 hold 18 drops, and two subscribers that each
must observe 57 of 60 can lose 6 between them. No run has shown this.

The test's manifest is a role map with one role per recipe, named by the recipe's id, so each recipe
runs on its own agents and on no other. The agents are handed out in the order the rooms and their
roles come: in `two-rooms`, `controller-01` and `controller-02` publish in the first room and
`controller-03` subscribes there, and `controller-04` to `controller-06` do the same in the second.
The test's worker gives every agent the manifest's one group as its identity, which is the first
room's, so a second room's agents register under the first room's group. The run still resolves its
targets, because every agent reports the group the manifest names; an agent's reported group is
therefore no evidence of the room it ran in. Its recipe id is.

Three runs in a row of `one-room` and of `two-rooms`, when they were the family's only points,
passed on one 4-CPU machine that other work was using at the time. From the command to its exit,
`one-room` took 58.8, 62.4 and 63.5 s, and `two-rooms` took 52.3, 50.0 and 52.1 s; the tests
themselves took 52.5 to 57.5 s and 45.0 to 46.4 s. `two-rooms` is the shorter because its window is
half as long, though it has twice the agents. In all six runs every publisher's stage admitted every
one of its frames, and every subscriber observed every frame of its room, 120 messages a point: two
subscribers of 60 frames in `one-room`, and two rooms of one subscriber of 2 x 30 frames in
`two-rooms`, so the merge inside a room ran only in `one-room`, and the merge across rooms only in
`two-rooms`. The point's delivered sample age had its median in the 10 to 20 ms bucket in all six
runs; its largest age was 63, 72 and 31 ms in `one-room` and 105, 72 and 78 ms in `two-rooms`. These
are observations of those runs on one machine, where the two clocks of an age are one clock. No test
pins them, and none of them is a level.

Three runs in a row of each of the four points passed from one committed tree, on one 4-CPU machine
that other work was using at the time, at a load average of 6 to 9. From the command to its exit,
`one-room-ws-loss` took 68.9, 62.5 and 69.7 s and `one-room-rtc-loss` 65.1, 67.8 and 76.9 s;
`one-room` took 66.2, 66.7 and 57.1 s and `two-rooms` 51.7, 51.1 and 53.4 s. In every run of
`one-room-ws-loss` the publisher's stage admitted 60 frames, its fault dropped 18 sends, and each
subscriber observed 42: the 18 the seed names. The point's median age was in the 20 to 50 ms bucket
and its largest age 310, 62 and 76 ms: a lost frame has no age, so the histogram holds only the
frames the fault let pass. In every run of `one-room-rtc-loss` the stage admitted 60 frames, the
fault dropped 37 sends, and each subscriber observed all 60. The median stayed in the 10 to 20 ms
bucket, the 95th percentile was in the 100 to 200 ms bucket (100-181, 100-174 and 100-172 ms), and
the largest age 181, 174 and 172 ms, where the two points without loss had their 95th percentile at
or under 100 ms. That every run dropped 37 is what the seed gives when a fault is asked until 120
sends have passed, in a room of three where the publisher sends straight to both other members: it
is an observation of that layout, not a property of the product, and no test asserts it.

Three runs in a row of each churn point and one each of `one-room`, `two-rooms` and
`one-room-ws-loss` ran from commit `6920c8ee9`, on one 4-CPU machine whose other work was ending: a
one-minute load average of 18.4, 11.0 and 9.6 before the `one-room-churn` runs, 5.7, 4.5 and 3.0
before the `six-agent-churn` runs, and 4.1 to 5.3 before the other three. The churn tests took 1.0
min (`one-room-churn`) and 1.1 min (`six-agent-churn`) each; `one-room` 46.9 s, `two-rooms` 32.7 s and
`one-room-ws-loss` 46.9 s. A rejoin's figures are ranges over every churner of the point's runs.

- `one-room-churn`: the stable subscriber observed 90 of 90 every run. The churner was owed 76, 73
  and 76 frames and got every one, none while away and none twice. Rejoin to ready was 356 to 433 ms
  in cycle 1 and 356 to 1,645 ms in cycle 2; rejoin to the first frame 461 to 485 ms and 539 to
  610 ms. Of the frames submitted between a rejoin and its ready point, 0 arrived and 0 were missed in
  cycle 1, and 0 to 3 arrived and 1 was missed in cycle 2. Cycle 1 was owed 12 frames after its ready
  point and cycle 2 49 to 52.
- `six-agent-churn`: the stable subscribers observed 88, 88 and 88; 90, 88 and 90; and 88, 90 and
  90 (each loss is the relay leave below). Each churner got every frame it was owed, 75, 75 and 72 in
  the three runs, none while away and none twice. Rejoin to ready was 543 to 2,136 ms in cycle 1 and
  393 to 1,919 ms in cycle 2; rejoin to the first frame 577 to 945 ms and 664 to 907 ms; before the
  ready point 0 to 3 frames arrived and 0 or 1 was missed. Cycle 1 was owed 12 frames after its ready
  point and cycle 2 48 to 51.
- `one-room`, `two-rooms` and `one-room-ws-loss` passed under the record's new copy check: every
  subscriber observed 60, 60 (two publishers of 30) and 42, and its log held at least as many copies.

These are observations of those runs on one machine under that load; no test pins them.

### The granted and subscription churn runs

Eleven runs, one at a time from `86c0abd17`, each started at a one-minute load average under 6 (2.2
to 5.3), on the isolated ports 18380, 5477 and 5480. Every run passed. A `granted-one-room` run took
47.8 s, a subscription churn run 1.0 to 1.1 min, `one-room-churn` 1.0 min and `one-room` 47.8 s.

| Run                               | Publisher admitted | Subscribers observed | Churner owed and delivered | Copies while away | Unsubscribed holder received, delivered | Non-holder received, delivered |
| --------------------------------- | ------------------ | -------------------- | -------------------------- | ----------------- | --------------------------------------- | ------------------------------ |
| `granted-one-room` 1              | 60                 | 60, 60               |                            |                   | 60, 0                                   | 60, 0                          |
| `granted-one-room` 2              | 60                 | 60, 60               |                            |                   | 60, 0                                   | 0, 0                           |
| `granted-one-room` 3              | 60                 | 60, 60               |                            |                   | 60, 0                                   | 60, 0                          |
| `granted-subscription-churn` 1    | 90                 | 90                   | 78 of 78                   | 0                 | 90, 0                                   | 0, 0                           |
| `granted-subscription-churn` 2    | 90                 | 90                   | 78 of 78                   | 0                 | 90, 0                                   | 90, 0                          |
| `granted-subscription-churn` 3    | 90                 | 90                   | 78 of 78                   | 0                 | 90, 0                                   | 0, 0                           |
| `granted-subscription-churn-ws` 1 | 90                 | 90                   | 78 of 78                   | 0 (reported)      | 0, 0                                    | 0, 0                           |
| `granted-subscription-churn-ws` 2 | 90                 | 90                   | 78 of 78                   | 0 (reported)      | 0, 0                                    | 0, 0                           |
| `granted-subscription-churn-ws` 3 | 90                 | 90                   | 78 of 78                   | 0 (reported)      | 0, 0                                    | 0, 0                           |
| `one-room-churn` 1                | 90                 | 90                   | 76 of 76                   | 0                 |                                         |                                |
| `one-room` 1                      | 60                 | 60, 60               |                            |                   |                                         |                                |

No excluded member's page logged a copy or dispatched a frame toward its application in any run.
Over `rtc` the unsubscribed holder, in each frame's frozen audience, admitted every frame and only
forwarded it; the non-holder admitted the frames only where the tree made it a relay. Over `ws`
neither got a frame: the server's intersection left them out. A subscription cycle's subscribe
turned active 18 to 33 ms after it started over `rtc` and 20 to 37 ms over `ws`, and the first frame
after it arrived 57 to 89 ms and 73 to 112 ms after its start; no frame was submitted between a
subscribe's start and its active return in any cycle. A churner was owed 12 frames before its first
unsubscribe, 12 between its first return and its second unsubscribe and 54 after its second return,
78 of the 90, and got all of them. `one-room-churn`'s membership cycles took 442 and 339 ms from
rejoin to ready, and 469 and 488 ms to the first frame. The ages of the stable subscribers were 3
to 42 ms over every run; over `ws` their medians sat in the 20 to 50 ms bucket, over `rtc` in the 3 to 5 ms (`one-room`, `one-room-churn`) and 10 to 20 ms (the granted points) buckets.

The first `ws` run, from `bc7bfc970`, failed: the family's topic was then declared with `fanout:
'outbox'`, and the server refused each of the publisher's 90 live frames with a NACK `unsupported`
(D482), so no subscriber got one. That was the test servers' declaration, not the product, and the
topic is now `live-only`. Six `rtc` runs from `bc7bfc970`, three of each granted point, had passed
with the same counts as above.

### The lateness and game-frame runs

Twenty-one runs that count, one at a time on one 4-CPU machine that other sessions were using, each
started at a one-minute load average under 25 (5.6 to 24.6), on the isolated ports 18480, 5577 and
5580: three of each of the six points, and three more of the motion point on its first carrier.
`one-room-above-cadence`, `one-room-at-cadence` and `one-room-lateness` ran from `4e54aa7aa` and
`4e3523d4c`, the pose, the snapshot and the first three motion runs from `5bbe16200`, and the
motion point's three runs on `rtc-with-ws-fallback` from `2563e89c9`, the first of them with that
commit's one-line change not yet committed. Every run passed but the three motion runs on `rtc`,
below. A test took 50 to 58 s. Each figure is a range over a point's three runs.

| Point                      | Offered a second | Staged | Admitted   | Superseded | Opportunities, and on a grid | Lateness a boundary, mean and largest | Lateness added up | Each subscriber observed |
| -------------------------- | ---------------- | ------ | ---------- | ---------- | ---------------------------- | ------------------------------------- | ----------------- | ------------------------ |
| `one-room-lateness`        | 1.98 to 1.99     | 60     | 60         | 0          | 60, 60                       | 0.08 to 0.12 ms, 1 ms                 | 5 to 7 ms         | 60                       |
| `one-room-at-cadence`      | 9.76 to 9.77     | 300    | 300        | 0          | 300, 300                     | 0.22 to 0.29 ms, 3 ms                 | 65 to 88 ms       | 300                      |
| `one-room-above-cadence`   | 19.12 to 19.14   | 600    | 309        | 291        | 309, 314 to 315              | 1.87 to 1.95 ms, 4 ms                 | 578 to 604 ms     | 309                      |
| `one-room-pose-frames`     | 23.24 to 23.25   | 750    | 621        | 129        | 621, 646                     | 2.01 to 2.04 ms, 4 to 13 ms           | 1,249 to 1,267 ms | 621                      |
| `one-room-motion-frames`   | 36.19 to 36.62   | 1,200  | 943 to 949 | 251 to 257 | 943 to 949, 994 to 1,006     | 1.57 to 2.07 ms, 4 to 13 ms           | 1,491 to 1,951 ms | 943 to 948               |
| `one-room-snapshot-frames` | 1.00             | 30     | 30         | 0          | 30, 30                       | 0 to 0.10 ms, 1 ms                    | 0 to 3 ms         | 30                       |

What the figures show about the drift:

- **A boundary of a busy lane ran about 2 ms late, whatever the cadence and the payload.** Over the
  twelve runs whose lane stayed busy (above the cadence, the pose and all six motion runs) 8,489
  boundaries ran: 520 on time, 2,282 one millisecond late, 2,883 two, 2,592 three, 204 four, and
  eight between 5 and 13 ms. Where the lane idles between sends (`one-room-lateness`,
  `one-room-at-cadence`, the snapshot) an opportunity ran 0 to 3 ms after its value was staged,
  0.3 ms at the mean at most.
- **It adds up, because a boundary follows the opportunity before it.** The boundaries of
  `one-room-above-cadence` ended 0.58 to 0.60 s behind where a grid would have put them after
  31.4 s, the pose point's 1.25 to 1.27 s after 32.2 s, the motion point's 1.5 to 2.0 s after 33 s.
- **What it costs is the lateness as a share of the cadence.** Against a grid over the same staged
  times the stage ran 5 or 6 opportunities fewer of 314 to 315 at a 100 ms cadence (1.6 to 1.9 %),
  25 fewer of 646 at 50 ms (3.9 %) and 45 to 60 fewer of 994 to 1,015 at 33 ms (4.5 to 5.9 %, the
  six motion runs): about 2 ms in 102, in 52 and in 35. A level of 0.95 of a grid's admissions, which
  the family's second slice would have gated on, holds at 100 ms, holds by one point at 50 ms and
  fails in five of the six runs at 33 ms on this machine.
- **The plan's grid reading was under what every run admitted**, 301 against 309, 601 against 621
  and 910 against 943 to 955: the loops took 31.3 to 33.4 s for their 30 s of sends, a send's own
  duration being 2.3 to 3 ms a frame, so they offered 19.1, 23.2 and 36 a second where 20, 25 and 40
  were configured.
- **The stage held its cadence and its counts in every run.** No opportunity ran less than a
  cadence after the one before, the stage's own `missedOpportunities` stayed 0, every staged value
  ended admitted or superseded (none expired), and the page's opportunity rows handed on exactly
  the frames the stage counted `admitted`.
- **Above the cadence a delivered age holds the stage's hold.** The point's median age was in the
  20 to 50 ms bucket for `one-room-above-cadence` and the pose point and in the 10 to 20 ms bucket
  for the motion point, where the points below the cadence had it at 3 to 5 ms (5 to 10 ms for the
  21 KiB snapshot); the largest age of a run was 62 to 95 ms, 48 to 53 ms and 38 to 56 ms.
- **The diagnostics on the publisher's page cost nothing these runs can see.** `one-room-lateness`
  had its median age at 3 to 5 ms and its largest at 12 to 13 ms; one earlier run of `one-room`
  on the same branch had 3 to 5 ms and 14 ms.
- **The stage charged a payload and about 1,005 bytes**: 1,260 to 1,262 bytes for 256, 1,466 to
  1,470 for 464, 2,870 to 2,873 for 1,867 and 22,088 to 22,090 for 21,110 (`envelopeBytes`). A game's
  own envelope for the same payload is larger, 3,058 and 24,492 bytes for the pose event of #1078's time and the
  snapshot: its payload is JSON inside a JSON string, so each quote is escaped, and the family's
  filler holds none.

These are observations of those runs on one machine under that load; no test pins them. The
figures records and logs are kept outside the repository, with the session's notes.

After the spec was rebuilt on the hosted catalogue's manifest builder and the granted points'
principals came to be resolved by the materialiser's module, seven runs passed, each one at a
time at a one-minute load average under 25 (6.6 to 22.0). `granted-one-room` and
`granted-subscription-churn` ran once after the rebuild, `176e57973`, and `granted-one-room`,
`granted-subscription-churn-ws`, `two-rooms`, `one-room-above-cadence` and `one-room-churn` once
from `5cbe8c769`. In both runs of `granted-one-room` the publisher admitted 60 frames, each
subscriber observed 60, the unsubscribed holder received 60 and delivered none, and the non-holder
received none. Both subscription churn runs gave the stable subscriber 90 of 90 and the churner the
78 it was owed, none while away. In `two-rooms` each of the four publishers admitted 30 and each
room's subscriber observed 60; in `one-room-churn` the churner got the 73 it was owed; and
`one-room-above-cadence` admitted 309 of 600 again, 314 on a grid, each subscriber 309.

### A rate above 20 a second on `rtc`

The motion point first ran on `rtc`, three runs from `5bbe16200`, and failed its delivery gate in
each. The stage admitted 955, 953 and 952 frames, about 28.5 a second, and both subscribers
observed 689, 687 and 683. The publisher's page stated the difference itself: 266, 266 and 269
`rtc-handoff-refusal` diagnostics of reason `rate-limited`. The RTC carrier hands on 20 of a
session's own sends a second (`toRateLimiter`, `packages/shared/resilience/rate-limiter.ts`, given to
the carrier in `packages/shared-web/browser/rtc/initialise-browser-rtc-runtime.ts`; stated in
`docs/rallar-api-reference.md`), and a live frame it refuses on `rtc` alone ends there. The stage
had counted each of them `admitted`: its counter is what it handed to the carrier, not what the
carrier took.

On `rtc-with-ws-fallback` a refused hand-off goes to WS at admission. In the point's three runs
there the carrier refused 264, 263 and 274 frames, each subscriber's page logged 264, 263 and 273
WS copies, and the subscribers observed 947 of 947, 943 of 943 and 948 of 949. The pose point
admits 19.3 a second, under the limit, and its pages stated no refusal in any run; without its
drift its 20 Hz cadence would sit at the limit exactly.

A later run of the motion point on a loaded host failed the test: of 976 admitted frames 10 reached neither
subscriber and an eleventh one of them, beside 105 `rate-limited` refusals. The 5 % the test allowed before "The
verdict" judged it would have passed that. Where the frames were lost is not established.

So on `rtc` alone the carrier's limit, not the stage, bounds a session's live feed at 20 a second,
and `validateALPublicationPolicy` admits a cadence under 50 ms that `rtc` alone cannot carry. The
gate is kept as it is, the point runs on the fallback carrier, and the record counts no refused
hand-off: only a page that records diagnostics states them. No product code is changed for it.

### A relay that leaves

A relay's leave now drains first (#1011; plan item 22 in [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md),
rulings of 2026-11-30 and 2026-12-02). A churner whose accepted layout gives it two neighbours that
are not neighbours of each other asks the server to drain. The room re-plans without it at once, while it still relays over
the layout it holds. Once its room names a layout planned after the drain, it relays for half the
overlap more, then writes its departure. A churner that is a leaf leaves as before. The figures below
are the before: the runs of #995, with no drain.

#### Before the drain

In a room of six the accepted layout is a tree, and a stable subscriber can be fed only through a
churner. When that churner leaves, the subscriber's lane to it closes, and frames sent until the new
layout is accepted and its lanes open never reach it: a live frame is best-effort and is not
submitted again. In every run of `six-agent-churn` the gap opened at the leave about 6.0 s into the
window and closed with a layout accepted about a second later:

| Run      | Stable subscribers behind a churner (v1 layout) | Lost frames                  | Lane closed | New layout planned, accepted | Next frame        |
| -------- | ----------------------------------------------- | ---------------------------- | ----------- | ---------------------------- | ----------------- |
| Round 1  | 04 behind 05                                    | 14, 15 at 04                 | 6,132-6,134 | 7,041, 7,100                 | 16 at 7,563       |
| Round 2a | 04 behind 05 and 06                             | 14 at 04                     | 6,300-6,311 | 6,873, 6,938                 | 15 at 7,054       |
| Round 2b | 02 and 04 behind 05                             | 14-17 at 02 and 04: 56 of 60 | 6,433-7,274 | 7,872, 8,057                 | 18 at 8,560-8,564 |
| Round 2c | none                                            | none                         |             |                              |                   |
| Final a  | 02, 03 and 04 behind 05                         | 14, 15 at 02, 03 and 04      | 6,145-6,148 | 7,082-7,084, 7,143           | 16 at 7,561-7,562 |
| Final b  | 03 behind 05                                    | 14, 15 at 03                 | 6,133-6,134 | 7,064, 7,116                 | 16 at 7,558       |
| Final c  | 02 behind 05                                    | 14, 15 at 02                 | 6,140-6,141 | 7,055, 7,109                 | 16 at 7,563       |

Times are milliseconds from the publisher's first send. Round 1 ran from `9b664646e` and round 2
from `bfe02f600`, both a 30 s window of 60 frames; the final round ran from `6920c8ee9`, the 45 s
window of 90. In every final run a stable subscriber sat behind a churner and lost frames 14 and 15:
the leave about 6.0 s into the window left about a second without a lane, at a 500 ms interval. The gate is kept: a stable subscriber's count is
`minExpectedInboundMessages`, 57 of 60 or 86 of 90, so `six-agent-churn` fails whenever the gap
costs a stable subscriber more than 3 of 60 frames, or more than 4 of 90, as round 2b did. The drain
below closes the gap. Make-before-break covers a planned re-plan, whose old edges stay up through the
transition; it does not cover a relay that leaves, whose edges close with it.

#### After the drain

Eleven runs of `six-agent-churn` over `rtc` passed, all on one 4-CPU machine. Three ran from
`bf93dc6bb` at a one-minute load average of 6.6, 4.5 and 9.9. Eight ran in a row from `1d61f0de8`,
the head whose relay rule leaves a full-mesh member out, at 7.3, 5.2, 3.2, 2.9, 2.0, 2.3, 3.4 and
3.8. Each test took 1.1 or 1.2 min.

In every run every stable subscriber observed 90 of 90. Each churner got every frame it was owed,
none while away and none twice. In five of the eight later runs, a stable subscriber sat behind a
churner in the layout that churner held when it left; in the three earlier runs, none did. Times
are milliseconds from the publisher's first send:

| Run (`1d61f0de8`) | Stable subscribers behind a churner | Lost frames | Drains: leave, layout without it planned, accepted | Departure     |
| ----------------- | ----------------------------------- | ----------- | -------------------------------------------------- | ------------- |
| 1                 | 03 and 04 behind 05; 02 behind 06   | none        | both 6,002-6,003; 6,066, 6,200                     | 13,848-13,858 |
| 3                 | 02 behind 05 and 06                 | none        | both 6,003; 6,065, 6,183                           | 13,826-13,831 |
| 6                 | 02 and 03 behind 05 and 06          | none        | both 6,001-6,002; 6,078, 6,219                     | 13,834-13,841 |
| 7                 | 02, 03 and 04 behind 05             | none        | 05 6,003; 6,086, 6,224                             | 13,839        |
| 8                 | 03 and 04 behind 05 and 06          | none        | both 6,003; 6,073, 6,201                           | 13,822-13,828 |

Runs 2, 4 and 5 had no stable subscriber behind a churner. In run 4, and in the second cycle of runs
3 and 8, 05 relayed only for 06 and drained the same way.

- **The drain.** Twelve leaves drained. The layout without the churner was planned 62 to 96 ms after
  its leave began, and accepted 129 to 237 ms after. The churner departed 7.62 to 7.66 s after that
  acceptance: half the 15 s overlap, plus about 120 ms. Its lanes closed within 4 ms of its
  departure. No leave waited the 5 s cap. A drained leave took 7.8 to 7.9 s from its start; every
  other leave, including each from a full mesh, took 44 to 199 ms.
- **Before `1d61f0de8`.** Under the earlier rule of two or more neighbours, every member of a full
  mesh drained, though nobody was fed through it. In one run two churners drained 43 ms apart; the
  layout one of them was judged on still had it as a leaf, so its drain was a no-op, and it waited
  the full 5 s cap. `1d61f0de8` counts as a relay only a session with two neighbours that are not
  neighbours of each other. It also leaves at once on an unmarked answer that names a layout other
  than the one it holds.
- **The window.** Every churner met frames after both rejoins. The latest drained second leave began
  at 23,405 and departed at 31,171. That churner rejoined at 34,174, was ready at 35,509, and was
  still owed 19 frames. A cycle-2 churner was owed 19 to 52 frames after its ready point; before the
  drain it was owed 48 to 51. The last send was at 44,822 to 44,932.
- **Rejoins.** Rejoin to ready took 347 to 2,224 ms in cycle 1 and 331 to 1,431 ms in cycle 2. Rejoin
  to the first frame took 452 to 1,387 ms and 520 to 836 ms. Of the frames sent between a rejoin and
  its ready point, 0 to 2 arrived and 0 to 2 were missed.

These are observations of those runs on one machine under that load. The test asserts only the
counts.

The churn points have these limits:

- **An absence of 3 s stays inside the edges' transition grace.** A peer's old edges close only
  after `DEFAULT_WEBRTC_OVERLAY_TRANSITION_GRACE_MS`, 15 s
  (`packages/shared/services/group-dial/web-rtc-group-peer-ledger.ts:38`), so a churner that rejoins
  within it may find edges the room kept. A longer absence, which closes them, is not run.
- **The ready point is the churner's own accepted layout**, read by its own gate, not the
  publisher's reading of the rejoin: a publisher can accept the layout that routes to the churner
  later.
- **One machine, one clock.** A stretch's edges are the churner's clock and a send time the
  publisher's; between machines every edge moves by their offset. A point on the API's clock, which
  measures it, therefore takes no churn.

A run of the script runs one point. Playwright always starts the in-memory API itself and refuses to
run while its port already answers. It starts the headless SPA and the control server only when
nothing answers on their ports; with `CI` set it starts those two itself as well. The API must be
new to the point: every launch gives the same users, `controller-01` onward, a new password, so two
points cannot share one API. The control server keeps whole results only in recorder storage, which
the script puts under `tmp/publication-workload/recorder` unless `RALLAR_BLACK_BOX_STORAGE_DIR`
names another directory. The default directory is reused from run to run and grows with each.

The test asserts that the run passed, that its evidence is whole and that every stable subscriber got
every frame it was owed exactly once or proven overtaken, all three by the family's judge ("The verdict"). It then asserts on
the figures record, for each room: it holds the figures of every publisher, every stable subscriber and
every churner; each publisher's stage admitted at least `minAcceptedSends`; each subscriber left no sample
unrecorded, and its oldest sample is younger than the window; the room's `delivered` figure states a
sample age and counts the messages of all its stable subscribers. For the point, the delivered sample age
holds as many ages as the rooms' together. Each page's `stats` read `rallar.alm.overloaded` as `false`.
Under churn it also asserts what "Gated in the test" in the figures record's section on churn lists. For a
point that measures its lateness it also asserts what "Gated in the test" in the section on the boundaries
lists. The test asserts no latency level, no percentile and no rate. The record is attached to
the test as `publication-workload-figures.json`, beside the operator's native evidence in
`observation/`.

No CI lane runs the tests. The app browser lane's `npm run test:rallar` lists the file, as it lists
every full-stack spec, and skips every test because it does not set the opt-in environment. Only
these fifteen points have a test that runs them. A `ws` point without loss, an `rtc-with-ws-fallback`
point under loss or below the cadence, points of two publishers on every carrier with or without loss, five
rooms of ten, churn in a room of three with one churner, in a room of six with two, and under a
seeded loss on `ws` and on `rtc`, and points at and above the cadence with two publishers, on
`ws` and on a granted topic are checked against the recipe schema, the control validation and the
distributed preflight only.

## The figures record

`toPublicationWorkloadFigures({ parameters, rooms: [{ group, publishers, subscribers, churners, excluded }] })`
reads the result values of these commands: each publisher's `publication-workload-publisher-connect`
(`connect`), `publication-workload-publisher-frames` (`loop`), `publication-workload-publisher-stats`
(`stats`) and `publication-workload-publisher-loss-release` (`lossRelease`, `undefined` for a point
with no loss), and each subscriber's `publication-workload-subscriber-received` (`received`), every
one beside its `agentId`. Each publisher of a point that measures its lateness also gives
`eventRows`, the recorder's `events.jsonl` whole, and one of a point that does not gives
`undefined`. Each publisher and subscriber also gives `clock`, `{ before, after }`: the values of its
`<prefix>-clock` and `<prefix>-clock-after`, both `undefined` for a point on its agents' own clocks. Each
subscriber, a churner too, also gives `arrivals`: the rows of the
recorder's `events.jsonl` that are its page's frame copies, which
`resolvePublicationWorkloadArrivalRows(rows, agentId)` selects (the agent's inbound messages of the
frame type on `rallar.browser.ws.message` or `rallar.browser.messages.rtc.message`, in the file's
order). Each churner also gives `cycles`, one `{ leave, rejoin, ready }` per cycle: the whole
command results, from `results.jsonl`, of the ids
`toPublicationWorkloadChurnerCycleCommandIds('publication-workload-subscriber', k, of)` names, whose
start and end time the cycle: the leave's start and end, the return's start and the ready command's
end. Of membership those are the close, the connect and the accepted-layout gate; of subscription the
unsubscribe and the subscribe, twice. `rooms` holds one entry per group of the point, in the
groups' order, and each names the `group` its results were read under. A room holds one result per
publisher, per stable subscriber and per churner of the point, `publisherCount` and the plan's
`stableSubscriberCount` and `churningSubscriberCount` of them: a run that left fewer is no run of the
point. A run names an agent once, whatever the room and the role, since an agent runs one
recipe in one room: a result given twice would count its messages twice, in its room's figures or,
given to two rooms, in the point's. Its left is `readonly string[]`: every field it could not read,
each starting with the field's path, which is `$.parameters...`, `$.rooms` for another number of
rooms than the point's, `$.rooms[r].group` for a room that names another group than the point's at
that place, `$.rooms[r].publishers`, `$.rooms[r].subscribers` or `$.rooms[r].churners` for another
number of results than the point has agents of that role, `...publishers[p].agentId`,
`...subscribers[s].agentId` or `...churners[c].agentId` for each result that names an agent an
earlier result of the run names,
`$.rooms[r].publishers[p].loop...`, `$.rooms[r].publishers[p].stats...`,
`$.rooms[r].publishers[p].lossRelease...` (a seeded point's release with no readable `acted` counts,
or a release for a point with no loss), `$.rooms[r].publishers[p].eventRows...` (rows a point that
does not measure its lateness has, rows a measured point lacks, a row of the lane's own staging or
opportunity diagnostics with a field it cannot read, or rows that hold no opportunity of the lane),
`$.rooms[r].subscribers[s].received...` (at `.sampleAge.clock` one that is malformed or that a point on the
API's clock lacks, or one that a point on its agents' own clocks has),
`$.rooms[r].publishers[p].clock...` and `$.rooms[r].subscribers[s].clock...` (a reading that is malformed or
that a point on the API's clock lacks, or readings that a point on its agents' own clocks has),
`$.rooms[r].subscribers[s].arrivals[i]...` (a row with no readable clock, sender or sequence
number), `$.rooms[r].subscribers[s].arrivals` (fewer rows than the count's `observed`: the page
forwarded every copy it logged, so a log with fewer lost some), and, in a room with churners,
`$.rooms[r].publishers[p].connect.sessionId` and `$.rooms[r].publishers[p].loop.results[i]...` (the
sends a churner is owed are read from them), `$.rooms[r].churners[c]...` as a subscriber's,
`$.rooms[r].churners[c].cycles` (another number of cycles than the point's) and
`$.rooms[r].churners[c].cycles[k]...` (a result with no time, or a cycle that does not leave, rejoin
and turn ready in that order after the cycle before it). The issues come in that order: the point's,
the rooms', the repeated agents', then the fields of each result. A run that breaks several has all
of them in its left. A point that breaks a bound has no plan, so its results are not counted against
it, and its churners are not split. Every point, those without churn too, now refuses a run
whose `events.jsonl` holds fewer copies for a subscriber than its count observed: that needs the
script's recorder storage and its unbounded retention of events and results, both of which the
script sets. The record keeps `configured` and `measured` apart, and it
judges nothing: the recipes' asserts are the run's gates, and "The verdict" judges the record.

`measured.rooms[]` holds one entry per room, each with its `group`: the group the run states for
the room's results, which the record has checked against the point's group at that place. In the
table, `room` is one of them.

| Field                                     | Kind       | Meaning                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configured.parameters`                   | configured | The point as given, its `loss` included: the kind, and for a seeded loss its ratio and seed.                                                                                                                                                                                                            |
| `configured.plan`                         | configured | Every number derived from the point; the list follows the table. `expectedLostFrames` is derived from the seed and never read from a run.                                                                                                                                                               |
| `room.publishers[].submittedSends`        | measured   | The loop's `passed`: the send commands the harness submitted. A live send returns once its value is staged or refused, so this is not what reached a carrier.                                                                                                                                           |
| `room.publishers[].publicationStage`      | measured   | That publisher page's stage as its `stats` read it. `counters.admitted` is what the stage handed to a carrier, and the publisher's gate.                                                                                                                                                                |
| `...publishers[].achievedIterationRateHz` | measured   | The loop's iteration rate, whether a send was admitted or not: the intervals between iterations over the loop's elapsed time. `null` where the loop states none.                                                                                                                                        |
| `...publishers[].completedIterations`     | measured   | The iterations the loop ran, with `elapsedMs` their time.                                                                                                                                                                                                                                               |
| `...publishers[].droppedSends`            | measured   | The loss release's `acted.drop` on that publisher's page. Over `ws` each is a socket write it dropped, a frame no recipient got; over `rtc` each is a send to one next hop its channel refused, tried again 50 ms later. `null` for a point with no loss, whose recipes arm none; never 0 in its place. |
| `...publishers[].boundaries`              | measured   | When the publisher page's stage ran its lane's opportunities against when each was due, below. `null` for a point that does not measure its lateness, never empty in its place.                                                                                                                         |
| `...publishers[].clock`                   | measured   | On the API's clock, `before` and `after` the window: that publisher's `offsetMs`, `uncertaintyMs` and `measuredAtEpochMs`. `after` is `null` where the second measurement failed. `null` for a point on its agents' own clocks.                                                                         |
| `room.subscribers[].observed`             | measured   | The distinct messages of the frame type delivered to the application when the count settled, whichever publisher sent them.                                                                                                                                                                             |
| `...subscribers[].unrecordedSamples`      | measured   | The observed messages that gave no age: no finite stamp, or a stamp later than the arrival. Never clamped into a bucket.                                                                                                                                                                                |
| `...subscribers[].sampleAgeMs`            | measured   | `no-samples`, or `recorded` with `count`, `min`, `max` and `p50`, `p95`, `p99`.                                                                                                                                                                                                                         |
| `...subscribers[].clock`                  | measured   | That subscriber's readings, as a publisher's.                                                                                                                                                                                                                                                           |
| `...subscribers[].sampleAgeClock`         | measured   | On the API's clock, what the offsets' uncertainty did to the ages: `toleranceMs`, `zeroedSamples` and `lowestAgeMs`, below. `null` for a point on its agents' own clocks.                                                                                                                               |
| `...subscribers[].duplicateArrivals`      | measured   | The page's logged copies beyond the first of each frame, a frame named by its sender's session and its sequence number. Read from `arrivals`, so it holds copies the count did not see.                                                                                                                 |
| `room.churners[]`                         | measured   | Each churner's figures as a subscriber's, and `churn`: what it was owed and got, below.                                                                                                                                                                                                                 |
| `room.published`                          | measured   | The room's publisher results as one: `publisherCount` of them, `admittedFrames` (their stages' `admitted` added) and `droppedSends` (added; `null` with no loss).                                                                                                                                       |
| `room.delivered`                          | measured   | The room's stable subscriber results as one: `subscriberCount` of them, their `observed` and `unrecordedSamples` added, and one `sampleAgeMs` over every age they recorded. A churner's are left out: they are not of the same window.                                                                  |
| `measured.published`                      | measured   | The same as `room.published` over the publisher results of every room.                                                                                                                                                                                                                                  |
| `measured.delivered`                      | measured   | The same as `room.delivered` over the stable subscriber results of every room.                                                                                                                                                                                                                          |

A churner is owed a frame `(publisher's session, seq)` the publisher's loop submitted, whether its
send command passed or not, as a stable subscriber's plan counts every frame. Every figure of the
split times a frame by one reading, the start of the loop child for iteration `seq`, never by the
payload's stamp. The frame is owed where that time lies before its first leave, between a cycle's
ready point and the next leave, or after the last ready point. A membership churner's leave is the
start of its cycle's `close` and its ready point the end of its accepted-layout gate; a subscription
churner's leave is the start of its cycle's `messages.unsubscribe` and its ready point the end of its
subscribe, which returns the election `active`. Over `ws` a frame the point's seeded loss drops is owed to no
one: the sequence numbers are the seed's own draws, `computePublicationWorkloadLostSequenceNumbers`.
The split, `computePublicationWorkloadChurnerSplit`, is pure and judges nothing; `churn` holds:

| Field                                                   | Meaning                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owedFrames`                                            | The frames the loops submitted that it was owed, every publisher of its room together.                                                                                                                                    |
| `owedDelivered`                                         | The owed frames of which a copy is on its log.                                                                                                                                                                            |
| `copiesWhileAway`                                       | The rows of copies its log recorded while it was away, one per copy: from a cycle's end of leave, the close's end or the unsubscribe's return, to its return's start, the connect's or the subscribe's.                   |
| `cycles[]`                                              | Per cycle: `leftAtEpochMs`, `rejoinStartedAtEpochMs`, `readyAtEpochMs`, `rejoinToReadyMs`, and `rejoinToFirstFrameMs`, from the rejoin to the first copy of a frame submitted at or after it (`null` where none arrived). |
| `...cycles[].missedBeforeReady`, `deliveredBeforeReady` | Of the frames submitted between the rejoin's start and the ready point, which are not owed, those that did not arrive and those that did.                                                                                 |
| `...cycles[].owedAfterReady`                            | The owed frames submitted after the cycle's ready point and before the next leave, or after it for the last cycle. 0 says the cycle measured nothing after its rejoin.                                                    |
| `owedSampleAgeMs`                                       | The age of each owed frame's first copy, its log's clock less its loop child's start, on the family's bounds, with `owedUnrecordedSamples` those with a negative age.                                                     |

Every time of a cycle is the churner's clock and every submission time the publisher's, so between
two machines a stretch's edge moves by their offset.

Under churn, what is gated and what is reported:

- **Gated in the recipes.** A stable subscriber's count and guards are unchanged. A churner's count
  is the frames of its first stretch, under the same three guards; its later stretches depend on how
  long each rejoin takes, which only the run shows.
- **Gated in the test.** Every gate a stable subscriber had; each churner's `owedDelivered` at least
  `computePublicationWorkloadMinimumCount(owedFrames, minReceiveRatio)`; every cycle of every churner
  with `owedAfterReady` at least 1, so a point cannot pass having measured nothing after a rejoin;
  and each churner page's `duplicateArrivals` 0. `churn-outside-window` only
  bounds the cycles' pauses, so this gate is what holds the rejoins inside the window. A
  subscription churner over `rtc` has `copiesWhileAway` 0: its page delivers a granted RTC copy only
  under an active election, and it is in each frame's frozen audience while away, so it only
  forwards.
- **Reported.** Everything else of `churn`: `copiesWhileAway` of a membership churner and, over
  `ws`, of a subscription churner, every cycle's timings and `missedBeforeReady`, and the owed ages.
  Over `ws` the server may still send a copy it had in flight when the election ended, the server's
  declared leak of one send, so the count is reported there, not gated. A frame delivered while away is no failure: a live frame is
  best-effort, and the record says only what reached the page.

`configured.plan` holds `offer`, `below-cadence` or `at-or-above-cadence`; `roomCount` and
`agentCount`; one room's `subscriberCount`, and of them its
`stableSubscriberCount` and `churningSubscriberCount`; one publisher's
`frameCount`, `configuredRateHz`, `expectedAdmissions`, `expectedLostFrames`, `minAcceptedSends`
and `minStagedSends`; one subscriber's `expectedInboundMessages`, `minExpectedInboundMessages` and
`maxInboundMessages`; and
`logicalFanoutMessages`, every publisher's expected admissions less its expected lost frames, to
every other member of its room, over all rooms.

Read each figure with these limits:

- **The age starts before the product does.** The stamp is the publisher's clock when the loop
  resolves the send command, before the runtime admits it and before the publication stage holds the
  value. The age ends when the subscriber's event log records the message. One age is therefore
  harness admission, the stage's hold, the transit, the delivery to the page's subscriber and the
  bridge into the runtime together.
- **The age spans two clocks.** Each end is `Date.now()` in whole milliseconds on that agent's own
  clock; a delivery within the same millisecond reads 0. On one machine the clocks are one. A point on
  its agents' own clocks holds their offset in every age between two machines, and a subscriber whose
  clock is behind the stamp fails its gate with ages it could not record. A point on the API's clock
  reads both ends on that one, within the two agents' uncertainties and what either clock drifted or stepped
  after its reading ("The clock of an age" below).
- **The age covers survivors.** Only delivered messages have one, so read it beside `observed`.
- **`observed` is a snapshot.** The count returns as soon as `minExpectedInboundMessages` are on the
  log, and a later arrival is not in it. The publisher's pause before the `complete` barrier makes
  the snapshot near-final. A page's one inbound store delivers a message once whichever carriers
  brought it, so on a fresh page `observed` is never more than the frames of the room's publishers
  together. The frame type is fixed, so a page that already ran a point counts that point's messages
  too.
- **A delivery level of several publishers is over their frames together.** A subscriber's count
  and its `observed` do not tell one publisher's frames from another's, so neither does a level read
  from them.
- **Nothing counts the publishers' share of the fan-out.** `logicalFanoutMessages` takes every other
  member of a room as a receiver, publishers included: a publisher's page opens the frame's channel
  and hears the room's other publishers. Only a subscriber counts, and only a subscriber has a gate.
  With more than one publisher, `measured.delivered.observed` therefore cannot reach
  `logicalFanoutMessages`, and no assert covers the difference. For 5 publishers among 15 agents
  over 600 frames, the fan-out is 600 x 5 x 14 = 42,000, the 10 subscribers can observe
  600 x 5 x 10 = 30,000, and the other 600 x 5 x 4 = 12,000 are deliveries to publishers' pages. In
  the `two-rooms` local point the three numbers are 240, 120 and 120.
- **A room that stalls takes the point's record with it.** All rooms share the four barriers, and a
  barrier's timeout is sized for one room. An agent that fails before a barrier fails every room's
  agents there. An agent that only stalls holds every room until the barrier times out, and they
  fail then. After either, the point has no figures record at all: an agent that failed at a barrier
  ran none of its later commands, and the record needs the results of every agent of every room. It
  gives none for the rooms that ran well.
- **Below the cadence the plan takes every frame to be admitted.** `expectedAdmissions` is
  `frameCount`, whatever `publication.drain.bytes` is, and on the RTC carriers it takes every
  admitted frame to arrive. At or above the cadence it is a reading of the grid, and no gate reads
  it. A
  fitting `payloadBytes` does not make that true, since the stage charges the envelope against the
  budget.
- **A percentile is a bucket.** `p50`, `p95` and `p99` are `{ atLeast, atMost }`: the bucket of the
  nearest-rank sample on `AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS`, narrowed by `min` and `max`. They
  compare bucket by bucket with the stage's `selectionAgeMs`, and are not exact values.
- **A delivered age is one histogram.** `delivered.sampleAgeMs` reads the subscribers' histograms
  merged by `computeBoundedHistogramMerged`, so its percentiles rank every recorded age; it is no
  mean of the subscribers' percentiles. Where no subscriber recorded an age it is `no-samples`,
  never a zero age. It weighs a subscriber by the samples it recorded, so one that received little
  hardly moves it: read it beside each subscriber's own figures.
- **There is no delivery ratio.** A ratio needs a denominator, and a run has three: the planned
  frames, the submitted sends, and the stage's `admitted`. The record states all three and divides
  by none.
- **Every delivered frame is also harness load.** Each inbound event carries the whole payload and
  is forwarded to the control server: `logicalFanoutMessages x payloadBytes` bytes, since a
  publisher's page hears the other publishers too. That is trivial at 256 bytes and a load of its
  own at large payloads. `RALLAR_BLACK_BOX_RUNTIME_RETAIN_EVENTS` and
  `RALLAR_BLACK_BOX_RUNTIME_RETAIN_RESULTS` bound the control server's memory, not the page's
  history.

### The clock of an age

An agent's `clock.offset` makes eight attempts of at most 1 s each, 100 ms apart: it reads the API's config
for the identity of its clock, again in the next attempt where that read failed, and in the same attempt and
every later one asks `GET /api/time`. An answer bounds the offset by its whole round trip, however
the two legs share it: the API wrote its time somewhere inside it. The command's value is the answer of
the shortest round trip: `offsetMs`, the API's clock less the agent's; `uncertaintyMs`, how far the true
offset can lie from it on either side, half the round trip and under 4 ms more; and
`measuredAtEpochMs`, the agent's own clock at that instant. An answer whose round trip is over 498 ms gives none, so no uncertainty is above 252 ms. An agent with no
reading fails. The offset stands in each agent's own command result, and so in a run's
`results.jsonl`, where any other time of that agent can be put on the API's clock with it.

The loop adds the publisher's `offsetMs` to `{loop.atEpochMs}` alone: its pacing, its elapsed times and
every command's own times stay on the publisher's clock. The count adds the subscriber's `offsetMs` to
each arrival. While both clocks run true from their readings on, an age is wrong by at most the two agents'
uncertainties together, either way; a clock that drifts or steps after its reading adds that much more. A
level read from hosted ages is read beside the `clock` of the publisher and of the subscriber.

A frame cannot arrive before it was sent, so on one clock an age is below zero only by that error. The
subscriber knows its own uncertainty and, of the publisher's, only the bound of 252 ms; the two are the
count's `toleranceMs`. An age below zero by no more is recorded as 0 and counted in `zeroedSamples`, and
the lowest age before that is `lowestAgeMs`. An age further below zero is no measurement error: it stays
unrecorded and fails the subscriber's gate, as a frame with no readable stamp does. An age of 0 in the
histogram therefore means "not told apart from 0". What the tolerance could cover is a stamp that is
wrong by less than it; such an age is counted and its size stated, and the publisher's own recorded
uncertainty says whether the offsets explain it: they do when `lowestAgeMs` is no lower than the two
agents' `uncertaintyMs` below zero.

A green age gate alone does not make the percentiles usable when `zeroedSamples` is above 0. The gate asks
only that every copy has an age, and an age recorded as 0 is one; each such age stands below its true level
and pulls every percentile down. The figures record holds what a judge needs to tell a few ages near zero
from offsets that are wrong: the publisher's and the subscriber's `uncertaintyMs`, whose sum is compared with
`lowestAgeMs`, and `zeroedSamples` against `observed`. The verdict's `ages` make that comparison and gate nothing on it.

The clock corrects the reading, not the product. In local browser runs of manifest 26's point on `rtc`, cut to
20 frames, with single agents' `Date` set ahead or behind, every subscriber's ages stood at their unskewed level
with the publisher 4 s ahead and 5 s behind, and with every agent on a clock of its own between 5 s
behind and 2.5 s ahead. With the publisher 5 s ahead, the frames' `ttlMs`, no subscriber received a
frame, and with every subscriber 5 s ahead only the publisher's own two next hops did: an agent that far
ahead sends and forwards none. A subscriber's count of 0 is therefore read beside its senders' `offsetMs`:
one at or below `-ttlMs` explains it.

One local browser run of the whole point, 600 frames in 5 minutes to 14 subscribers, had its agents' clocks
from 5 s behind to 4 s ahead of the API's. 15 of 15 agents passed, and it still lost 6 of the 8,400
deliveries: frame 312 at two subscribers and frame 313 at four, just after layout version 5 was announced in
mid-stream. The cause was found: a page stamped the moment a layout was replaced with its own `Date.now` and
tested that stamp against the server's clock, so a page ahead of the API had no overlap between the old layout and
the new one, for as long as it was ahead, after each re-plan (#1249). The recipes' gates did not flag the loss, so a passed distributed run is no
statement that every frame arrived: the verdict is ("The verdict").

Only the first reading corrects anything. A clock that is stepped or drifts between it and the last frame
moves the ages by that much. The second reading shows the change between the two, within their two
uncertainties: `after.offsetMs` less `before.offsetMs`. It does not show when it happened, nor a step that was
undone before it, and nothing gates it. The API's replicas are taken to be
one clock, which they are on one host.

### The excluded members

On a granted topic each room gives `excluded`, one `{ agentId, role, eventRows }` per unsubscribed
holder and non-holder (none on the room topic), `eventRows` the recorder's `events.jsonl` whole. Its
figures, `computePublicationWorkloadExcludedFigures`, read the agent's own rows: `recordedCopies`
counts rows, one per copy of the frame type its inbound log holds, as
`resolvePublicationWorkloadArrivalRows` selects them, so a frame logged twice counts twice; the other
three count frames, each once by its message id: `receivedFrames`, frames with an ALM inbound
`admission-outcome` of `committed`, which a page that only forwards states too; `deliveredFrames`,
frames with a `dispatch-decision` of one of the six dispositions the gates hold absent; and
`undeliveredFrames`, the received frames never dispatched toward the application. The recipes' gates
hold the first and third at 0, and the spec reads them again from the record; the other two are
reported only. A room holds the plan's `unsubscribedHolderCount` and `nonHolderCount` results of each
role, under `$.rooms[r].excluded`, and an agent no other result of the run names. A non-holder that no
relay path crosses receives no frame, so its `receivedFrames` can be 0; an unsubscribed holder over
RTC is in each frame's frozen audience, so it receives the frames and forwards them only.

### The boundaries

For a point that measures its lateness each publisher's `boundaries` reads that publisher page's
own rows of `eventRows` on `rallar.browser.alm.outbound_diagnostics` for the family's lane,
`<topicId>/room.publication-workload.frame.v1` as the page's stage names its lane:
`publication-staging` rows of outcome `staged`, the times the stage took a value, and
`publication-opportunity` rows, one per opportunity that held a value, with its `atMs`,
`selected`, `deferred`, `expired` and envelope `bytes`. Rows of other agents, other topics and other
lanes are left out, not refused. The page writes an opportunity's row once its submit settled, so
the rows are not in boundary order against the staging rows: the record reads times, not row
order. `computePublicationWorkloadBoundaryFigures` is pure and judges nothing.

The stage schedules a lane's next boundary one cadence after the opportunity that ran, not after
the one that was due (`scheduleLane`, `packages/shared/alm/outbound/publication/al-outbound-publication-stage.ts`),
so a boundary's lateness carries into every later one; an opportunity never runs early; and a lane
whose opportunity found no value goes idle and opens again at once when a value is staged. So the
first opportunity is due at the first staged time, and opportunity `k` is due at
`max(atMs[k-1] + cadenceMs, oldest staged time after atMs[k-1] and at or before atMs[k])`, or at
`atMs[k-1] + cadenceMs` where opportunity `k - 1` deferred a value or no staged row lies there. Its
lateness is `atMs[k]` less that. A value staged in the very millisecond `k - 1` ran is taken as
staged before it: an idle lane opens in the millisecond its value is staged, so on a page that sends
below the cadence every opportunity shares its millisecond with the value it selected, and a closed
interval would date `k` from that already selected value. A value staged after `k - 1` within that
millisecond lies before the boundary anyway, so the boundary holds either way.

| Field                                         | Meaning                                                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opportunities`                               | The lane's opportunities that held a value. One that found none writes no row.                                                                                                                      |
| `selectedFrames`                              | Their `selected` added: the values they handed on, which the stage counts `admitted`.                                                                                                               |
| `gridOpportunities`                           | The opportunities a stage whose boundaries sat on the cadence's grid from the first staged value would have run for the same staged times: the distinct `ceil((s - s0) / cadenceMs)`.               |
| `latenessMs`                                  | `no-samples`, or `recorded` with `count`, `min`, `max` and bucket percentiles `p50`, `p95`, `p99` on `AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS`, as a delivered age is. A negative lateness is left out. |
| `accumulatedLatenessMs`                       | Every opportunity's lateness added: how far the lane's boundaries drifted from where each was due.                                                                                                  |
| `boundaryLatenessMs`                          | The series, one lateness per opportunity in time order.                                                                                                                                             |
| `shortIntervals`                              | Opportunities less than one cadence after the one before. Such an opportunity has a negative lateness.                                                                                              |
| `envelopeBytes`                               | `{ kind: 'recorded', min, max }` of `bytes / selected` over the opportunities that selected a value, or `{ kind: 'no-samples' }` where none did.                                                    |
| `firstOpportunityAtMs`, `lastOpportunityAtMs` | The page's clock at the first and the last opportunity.                                                                                                                                             |

A measured publisher whose page logged no opportunity of the lane, or opportunities and no staged
value, has no figures: the record's left names its `eventRows`.

Under a rate at or above the cadence, what is gated and what is reported:

- **Gated in the recipes.** The publisher's stage staged at least `minStagedSends` of its frames
  (`assert-staged-sends`); a subscriber counted at least one frame, each with an age, and no more
  than `maxInboundMessages`, every frame the room's publishers offered.
- **Gated in the test,** for every point that measures its lateness: each publisher has
  `boundaries`, its `selectedFrames` equal its stage's `admitted` (the page logged every
  opportunity that handed a frame on), and its `shortIntervals` is 0 (the stage never ran its lane
  above its cadence). At or above the cadence also: the stage's `staged` at least `minStagedSends`
  and equal to `admitted + superseded + expired + cancelled` (every value it staged settled). What
  arrived is judged as at every other point ("The verdict"): a superseded frame was never admitted, so
  no subscriber is owed it.
- **Reported.** Each boundary's lateness, their sum, `gridOpportunities` beside `opportunities`, the
  envelope bytes, the loop's `achievedIterationRateHz` and the delivered ages. No test asserts a
  lateness, an opportunity count against the grid, a percentile or a rate.

Read the boundaries with these limits:

- **The lateness is read on a page whose diagnostics are on**, which is itself load on that page:
  a staging row per frame and an opportunity row per boundary, each forwarded to the control
  server. `one-room-lateness` beside `one-room` is the measure of that cost.
- **The offered rate is below the configured one.** The loop sleeps one interval after each send
  returns, so it offers `achievedIterationRateHz`, not `configuredRateHz`. At 50 ms a send of a few
  milliseconds is a tenth of the interval. A loop still running at twice its window ends there.
- **A point at the cadence's own interval does not offer at the cadence.** Its sends are a cadence
  and a send's duration apart, so the boundary after each opportunity finds the lane empty, the
  lane goes idle, and the next value opens it at once: every frame is admitted and its lateness is
  an idle lane's. The plan still names such a point `at-or-above-cadence` and gates it as one. A
  point holds its lane busy only where its interval is under the cadence by more than a send
  takes.
- **`expectedAdmissions` at or above the cadence is a grid reading**, for sends exactly one interval
  apart; a run's sends are not, and its boundaries drift.
- **A delivered age at or above the cadence holds the stage's hold**, up to one cadence, and the
  boundary's lateness beside the transit: a value staged just after a boundary waits for the next.
- **One page, one clock, and it is the page's reading of the server's time.** Every time of the
  figure is the stage's own clock on the publisher's page (`serverTime.readWorkEpochMs`,
  `packages/shared-web/browser/messages/publication/browser-publication-stages.ts`), so no offset
  between machines enters it. A step of that clock at a calibration, between a staging and its
  opportunity, would enter that opportunity's lateness.
- **Two values staged in one millisecond can hide a late boundary.** A value staged in the
  millisecond the opportunity before ran, but after it, is taken as staged before it. If no other
  value is staged before the boundary, the record dates the next opportunity from the first value
  after the boundary and reads its lateness too low. It needs two stagings in one millisecond and
  none in the cadence after, which no point of the family produces.

## The verdict

`computePublicationWorkloadVerdict({ parameters, rooms, evidence })` judges one run from its exported
artifacts. It passes a run only if the distributed run passed and **every frame a publisher's stage
admitted reached every stable subscriber of its room exactly once, or is proven overtaken there**. An
overtaken frame is counted on its own, never as arrived. Any other missing frame is a loss and fails the
run, whatever its cause, and so is one that cannot be proven overtaken (D1181).

It is stricter than the recipes on purpose. Two gates of a manifest each let 5 % of the frames go, and
neither compares what arrived with what was admitted. In manifest 26, of 600 frames:

- the subscriber's least count: `publication-workload-subscriber-received` ends at 570 copies,
  `minExpectedInboundMessages`, from `minReceiveRatio` 0.95;
- the publisher's least admitted: `publication-workload-publisher-assert-accepted-sends` asks for 570,
  `minAcceptedSends`, from `minSendSuccessRatio` 0.95.

So a run that admitted 600 frames and lost 30 of them at each subscriber passes its manifest. The first hosted
campaign's targets name the same 95 % as the delivery level that passes. The verdict uses neither number: it requires
every admitted frame, less the proven skips (D1181). It reads the stage's own `admitted` count from the publisher's
`stats` and accounts for all of it. A frame the stage did not admit is in the figures and is owed to nobody. A publisher
of which the subscribers were owed no frame, because its stage admitted none or a `ws` loss dropped every one, fails
the run: nothing was measured.

- **Under a seeded loss over `ws`** a subscriber is owed the admitted frames less `droppedSends`, since
  nothing sends a dropped live frame again there. Over `rtc` and `rtc-with-ws-fallback` a dropped send is sent
  again, so all are owed. A seeded loss that dropped no send fails: it measured no loss.
- **A churner is not judged.** It is owed the frames of its stays only, which `churn` splits.
- **What is reported for a loss:** each missing frame's sequence number, its subscriber, its send time on the
  API's clock, the last layout change before that time and the first after it, as the pages logged them.
  Counts decide the outcome. Where fewer frames were admitted than submitted, the record cannot always tell a
  lost frame from one never admitted; those are counted in `unnamedLostFrames` and their candidates listed in
  `unnamedLostAmong`. A page logs a layout's version and time, not why the server planned it: that is
  in the server's log alone.
- **Overtaken** is a frame latest-wins skipped: a page that already holds a newer frame refuses an older one
  ("Message superseded by" and the newer one's id) and does not pass it on.
  `computePublicationWorkloadOvertakenDeliveries` decides it. A refusal counts only if the id it names is a later
  send of the same publisher, and the refusing page neither logged a copy of the frame nor committed one. It counts
  only if it was of the first copy the page got, by the order of the page's own log: a page that first refused the frame
  for another reason lost it. One reason is passed over: "Awaiting the required room snapshot version", with which a page
  holds a frame back until it knows the room's version and takes it again later (D1313).
  A page can also drop a frame it has taken in, when it takes a newer one in before its application has the older. No
  admission row names that, so it counts only where the page's own log shows all of this (D1418): it took the frame in
  once and logged no copy of it; a newer frame of the same publisher was already waiting there for the room's version; and
  the page took that one in at most 20 ms after this one and handed it to its application. In 17 hosted runs a page showed a frame at most 18 ms after it took it in. A newer frame that came only later proves nothing: one follows every
  frame. A
  subscriber's missing frame is overtaken if its own page logged such a refusal or drop. If its page logged no copy and no
  admission of the frame, of any outcome, it is overtaken only where all of this holds:
  - an agent above it on its path from the publisher logged the refusal or drop, over the layout that page had accepted, and
    over each one it accepted within one publish interval after it; every agent between them missed the frame too;
  - no agent that had the frame, the publisher, a churner and a page that committed it among them, had an edge to it
    in force from the moment it had the frame until one publish interval later;
  - no agent that could have brought it the frame missed it unexplained. Where refusals alone explain it, that is each
    agent with an edge to it that is no farther from the publisher in the same layout. Where it takes a dropped frame to
    explain it, that is each one the publisher reaches without passing this subscriber, over the edges of all those
    layouts together;
  - where it takes a dropped frame to explain it: the newer frame of every page that dropped it and has an edge to this
    subscriber, and of the page the verdict names for it, reached this subscriber;
  - nothing shows that the page that dropped the frame may have passed it on first. An admission that names it as the
    sender, or names none, shows that, and so does an edge to a page that logs no admissions;
  - no agent with an edge to it in any layout in force in the frame's window, however far that agent is from the
    publisher, is one whose admissions the judge does not have, but for the frame's own publisher;
  - every publisher, stable subscriber and churner of the room had an accepted layout throughout, from the frame's send
    to its expiry, and each is in the log with its edges. `layoutRemoved` of the accepted layout ends it, and a page can
    be without one for seconds before it accepts the next;
  - every copy and every admission of the frame came over `rtc`, and the page of every agent that got or missed it
    logged admissions: a copy over `ws` reaches every page without a path, and a page's arrivals name the carrier of
    its first copy alone.

  A page routes over the layout it accepted last and, for a time, over those before: for at least half the API's
  overlap, and longer while a page of the room needs one of them (D1439). No log states when that ended. So for an agent
  that had the frame the judge counts every layout it had accepted until then, which can only add losses. For a refusing page it takes the accepted layout alone, since the old one's edge proves
  nothing. A holder's removed layout counts like a replaced one. An accepted edge counts as in force although its lane
  may still be opening, so a frame missed for that reason is a loss.
- **Overtaken needs `almDiagnostics` `true` or `'admissions'`.** The verdict reads the setting each page applied from
  its `rallar.browser.connect_completed` rows, and from the `rallar-connect` phase of a connection that did not
  complete. A page counts as logging its admissions only if every one of those states one of the two and the page logged at least one admission, so a missing row proves nothing about any other
  page. `'admissions'` keeps every outcome of every copy, not the refusals alone: a `committed` row shows that the
  page had a frame it never handed on, an earlier refusal for another reason shows that the frame was lost there, and
  a row over `ws` ends the path argument. Without those rows a loss would pass as overtaken. The
  subscribers of manifests 26 to 37 state `'admissions'` and their publisher `false`. Those of manifest 25 state `false`,
  so in a run of it no missing frame can be proven overtaken and each one fails the run; the summary says that no
  subscriber's page logged its admissions. The layouts and their edges are logged either way.
  A second publisher logs no admissions unless the point measures its lateness, and the judge reads none of a member a granted topic excludes, so a subscriber's missing frame counts as a loss wherever such an agent has an edge to that subscriber, above or below it, unless the subscriber's own page logged the skip; manifests 25 to 34 have one publisher a room, and 25 alone excludes members.
- **What is reported for the clocks:** each agent's offset, and the drift between its two readings beside
  their joint uncertainty. A subscriber with `zeroedSamples` above 0 has `percentilesUsable` `false`, and
  `lowestAgeWithinUncertainty` says whether the two agents' uncertainties explain its lowest age. The
  `.md` states the range 95 % of all frames arrived in and names each subscriber whose own range passes 1 s, for a point
  whose ages are on the API's clock. Neither ages nor memory gate anything.
- **What is recorded and never judged (`recordings`, D1307):** each agent's connect time and the highest counters its page
  held, how the pages got into their room (`roomEntries`: how many agents stated a join, the joins, how many answers were 503, how often a join was asked
  again, the longest join and how often a page came back, with each agent that was answered 503 or came back), and how the
  browsers of each pair reached each other. A pair's `path` is the last one known of it: `direct`,
  `relayed`, `failed` (never connected), `not-finished` or `not-recorded`; `relayedAtSomeTime` stands beside it. The pairs
  that could not connect directly are the relayed and the failed. The relayed bytes are a lower bound. What no artifact
  holds is `not recorded`, and `recordings` is `null` or absent where the artifacts cannot be read.

### A run whose API replica was stopped

Manifests 32 and 33 are manifests 26 and 28 with `metadata.apiReplicaFault`: the API unit the runner stops, for how
many seconds, and how long after the window opens. The run's artifacts then hold `api-replica-fault.json`, the record
of `scripts/hosted-rallar/controller/18-fault-api-replica.sh`. For such a manifest
`computePublicationWorkloadReplicaFaultVerdict` judges the run (D1144, ruling 7). It passes if:

- the run passes the verdict above: every admitted frame arrived once, or is proven overtaken;
- every session that dropped was connected again within 45 s of the replica being healthy;
- at least one session dropped.

A session dropped if its page's socket to the API, open until then, closed between the stop request and the moment the
replica was healthy. A socket that closed earlier or later closed for another reason and is not counted, and a failed
attempt to reconnect is no second close. The publisher's session counts like any other. A session that came back and
closed again before the 45 s were over is held to its last return.

A replica that was started and did not answer within the fault's health wait (the record says `unhealthy`) did not come
back, and the run fails, with that sentence beside the lost frames. It fails also when no session dropped or the evidence
is incomplete. `healthyAtEpochMs` and `reconnectDueAtEpochMs` are then `null`: no session was due back by a time, and every
session whose socket closed after the stop is reported as dropped.

The pages log these times (`rallar.browser.ws.lifecycle`) on their own clocks. The judge puts them on the API's clock,
which the record is on too. A socket closes some 20 ms after the stop, so a close also counts if it is before the stop
by no more than the page's two clock readings leave uncertain.

A run that measured no fault is void and has to be run again. Void is the outcome `unusable`, exit code 2, with issues
that start with "void, to be run again", and it comes before a failure: a run that failed without a fault says nothing
about the fault. A run is void if:

- the record is missing, cannot be read, says `refused`, `interrupted` or `failed`, or names another unit or hold than the
  manifest;
- the stop was requested before the first frame or after the last;
- the replica came back and no session dropped, which only whole evidence shows: every agent's results, a log with every
  event its page counted, a clock reading for every agent, and no row of a socket that cannot be read.

Where the evidence cannot show that, the run keeps the verdict it has without its fault: `failed` with incomplete evidence
if the distributed run failed, or `unusable`. A page that stops at a failed command counts no events, so its log is never
shown whole. The verdict then says what is not known: whether the stop was in the window, if no publisher left the times
of its frames; the agents whose sessions could not be judged; and that no drop is shown. It also says to compare the
journals with those on the API host, in case they were cut. A run whose evidence is otherwise whole and exact is
`unusable`, to be run again, if a row of a socket cannot be read, since a session may then not have come back.

Artifacts that were not downloaded whole are no reason to run again. If `distributed-run.json`, `results.jsonl` or
`events.jsonl` cannot be read, the run is `unusable` and not void, and the first issue says so: fetch the artifacts again
and judge again. They may still be in `/tmp/rallar-distributed-runs/<id>` on the API host. A fault record that is missing
as well says nothing then; one that can be read and shows no fault still makes the run void. A journal
cut at the end of a row can be read, so the gap it leaves is named as what the evidence lacks.

The verdict and its summary name the times of the fault and each dropped session with how long it was away
(`replicaFault`). In a failed run an agent can lack a clock reading, or a row of its socket that can be read; it is named
in `unplacedAgentIds`, since whether its session dropped is not known. A run without a stopped replica has no `replicaFault`.

### Evidence that gives no verdict

The third outcome is `unusable`: evidence that cannot show an exact run is no pass and no count of losses. It
is given for a run that has not ended, however whole its evidence, and for a missing or cut artifact, a missing agent or result, a record the figures refuse, a frame from a sender
that is no publisher of the subscriber's room, one event recorded in two versions, an
admission, a connection or a routed layout's row whose fields cannot be read, and an event log with a gap. It is also given for:

- a publisher's stage whose counts do not add up: `staged` must be `admitted`, `superseded`, `expired` and
  `cancelled` added, and `staged` and `refused` together must cover every send the loop submitted and no more than it
  ran. A stage that stopped before its page's `stats` reports itself idle, with every count 0, so it is unusable too;
- a fault over `ws` that dropped more frames than the seed drops of the admitted ones;
- a layout with a hop that cannot be read, or whose edges two pages logged differently, in whatever order of the hops;
- an event a page numbered with no topic, and an inbound message with no `typeId`: it may be an admission, a layout or a
  second copy of a frame.

An event recorded twice alike counts once. A page numbers its events, and its `stats` give the last number, so the judge asks
`events.jsonl` for every one: a log trimmed at the start, the middle or the end is found.

A distributed run that itself ended `failed`, `cancelled` or `timed-out` is `failed` even on such evidence, with
`evidence` `incomplete` instead of `whole`: a subscriber that stops below its count gate leaves no `stats`, and
the verdict names it and the command that failed. Where a publisher's own results are whole, `missingSoFar` lists
what each subscriber's log lacks of its frames. That list is not final: a log may be cut, and overtaken frames
are not told apart in it, and a copy whose row cannot be read counts as missing. `duplicatesSoFar` lists the frames a page logged twice, and `notCompared` names every
publisher and subscriber the list says nothing of, with the reason. Artifacts of another run than the manifest's stay `unusable`.

The command for a downloaded artifact directory:

```sh
npx tsx apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts \
  --artifact-dir <artifacts> --manifest <artifacts>/manifest.json --out-dir <artifacts>/analysis
```

It exits 0 for a pass, 1 for a failure and 2 for `unusable`, a void run among them, and writes
`publication-workload-verdict.json`, `publication-workload-verdict.md` and, where the evidence is whole,
`publication-workload-figures.json`. The point is the one `metadata.point` names, in the manifest's rooms and over
its loop's window: the rooms are its `group` and the ids in `metadata.furtherRooms`, and a manifest with another
number of rooms than its point is refused. The hosted runner runs the command for every manifest of this family, and a verdict other than a
pass fails its job. The step first removes a verdict an earlier command left. Where the command wrote no summary, the step exits 2 whatever the command exited with, and its
annotation points to the step's log.

### Whether two runs agree

Each point is run twice on the same build. The two runs agree if the medians of their delivery ages differ by at most
100 ms and their 95th percentiles by at most 150 ms (D1397). The command judges both runs with the verdict above, compares
them, and writes `publication-workload-agreement.json` and `publication-workload-agreement.md`:

```sh
npx tsx apps/rallar-black-box/scripts/publication-workload-verdict/compare-publication-workload-runs.ts \
  --first <artifacts> --first-manifest <artifacts>/manifest.json \
  --second <artifacts> --second-manifest <artifacts>/manifest.json --out-dir <dir>
```

An age is from a frame's send to its arrival in a page's log. The send is on the API's clock, and the arrival is put on it
by the mean of that agent's two clock readings, before and after the window. All copies that reached any agent count
together. Of `n` ages in ascending order, counted from 0, the median is the one at place `n / 2` and the 95th percentile the
one at place `0.95 n`, both rounded down.

| Outcome            | Exit code | Meaning                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | --------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agree`            |         0 | Both differences are within the tolerance; a difference exactly at it still agrees.                                                                                                                                                                                                                                                     |
| `outside`          |         1 | A difference is larger. One new pair is run and both pairs are reported. If the new pair is outside too, the maintainer decides.                                                                                                                                                                                                        |
| `different-routes` |         2 | Different routes, not comparable: a browser pair of either run is relayed at its last reading, or either run's agents relayed more than 100,000 bytes together. This is no failure: both runs are reported. What follows such a pair is not ruled (D1397). The frames of a `ws` point take no browser route, so its pairs do not count. |
| `not-comparable`   |         2 | Both are the same run, the runs are of two points, their API replicas state several builds, a run did not pass its verdict, or a run has no ages or lacks a clock reading of an agent that got frames. The reasons are listed. A command that could not run at all exits 2 too.                                                         |

The build is what every API replica stated in `api-host-figures.json`. Where a run's artifacts do not state it, or not every
route between the pages, the comparison says so beside the outcome and goes on. It does not compare the browsers of the two
runs.

The tolerance was fixed before any hosted pair existed, so no hosted pair has shown that it fits.

## Reading a figure under loss

The family's points run one purpose and one receipt mode: every frame is `purpose: 'live'`, so its send is
`best-effort`, unreceipted and unordered, latest-wins on its stream. Nothing in it asks for a
receipt, a gap request or a retransmission. What the product does with a frame the loss drops
depends on the carrier:

| Carrier                | What a dropped frame meets                                                                                                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ws`                   | Nothing. The socket never writes the frame, so it never reaches the server and no recipient gets it, the room's other publishers included. No receipt, no track, no gap request.                                                                                  |
| `rtc`                  | The publisher's page submits it to that next hop again, 50 ms after each refusal, until the frame passes, its deadline ends it, or a newer value of its stream supersedes it. Each next hop has its own work, so one subscriber can get a frame another does not. |
| `rtc-with-ws-fallback` | The same, and after three refusals in a row the message is handed to WS, where the loss does not stand. A page's one inbound store hands a message to the application once.                                                                                       |

Read the delivered age under loss with these rules:

- **Over `ws` a lost frame has no sample.** The histogram holds the survivors, and the fault touches
  no frame it lets pass, so by the code it reads as the carrier's histogram without loss; no `ws`
  point without loss has run to compare it with. Only `observed` beside `published` shows the loss.
- **Over `rtc`, at a ratio that loses nothing, no sample is missing.** A refused send's sample is in
  the histogram at its late age, 50 ms a refusal. Nothing marks it: a late sample and a repaired
  sample are one thing in the record. At a quarter loss the median does not see it and the 95th
  percentile does (observed in the three runs of `one-room-rtc-loss` above): a percentile sees the
  late samples once they are a larger share than lies above its rank, more than 5 % for the 95th
  (derived from what a percentile is).
- **Over `rtc`, at a ratio that loses frames, a survivor's age is under about one
  `publishIntervalMs`**, because the next value of the stream ends a frame that is still refused;
  the stream's last frame, which has no successor, can be as old as `ttlMs` (read from the code and
  one probe run at 0.9; no point of the family runs it).

And with these limits:

- **One seed for every publisher.** Every publisher's page arms the same ratio and seed, so over
  `ws` every publisher of a point loses the same frame positions. A subscriber's count is over all
  its room's publishers together, so no gate depends on it, but a reader of one publisher's loss
  reads a loss correlated with every other publisher's.
- **The loss is on publishers' pages only**, on every frame of the family's type that page sends:
  the fault matches the type, not the sender. No subscriber arms one, and no inbound frame and no
  control frame is touched. In a room of three, the only rooms the local points have, that is the
  page's own frames: no page forwards, since each publisher sends straight to both other members
  (observed: in each of the three runs of `one-room-rtc-loss` the accepted overlay gives every
  member the other two as next hops and the director names no relay; the layout rule for three
  members was not read).
- **A subscriber's forward is not lossy**, since a subscriber arms no fault. A publisher's page that
  forwarded another publisher's frames would draw for them and could drop them; that has been
  neither read nor run.
- **Under `rtc-with-ws-fallback` the WS leg is not lossy.**
- **`droppedSends` counts sends, not frames, over `rtc`.** One frame refused at two next hops, or
  twice at one, is two. How many there are depends on the layout and the pace, so it is reported,
  not asserted.
- **Nothing on a publisher's page counts a frame its carrier ended.** A frame still refused when its
  stream's next value is admitted, or at its `ttlMs`, is never delivered, and neither the stage's
  `superseded` nor `rallar.congestion` names it (one probe run read both). Only
  `published.admittedFrames` beside a subscriber's `observed` shows it.
- **Over `ws` which frames are lost is the seed's only while the stage hands on every frame in
  order**: the socket's k-th written frame meets the seed's k-th draw. The family refuses a loss at
  or above the cadence, so that holds unless a page stalls past a frame's lifetime; the `ws` point's
  test compares two measured counts, which hold even where it does not.
- **The loss stands for the whole window.** It is armed before the first send and released after the
  drain, when no frame of the window is still resubmitted, so the release's counts are final.

## The games' frame sizes

`game-frames/publication-workload-game-frame-bytes.ts` holds the bytes of the frames AR Eye Hunter and Relic
Hunters send on their live paths, each built once from the game's own builders at a realistic
mid-match state. `packages/tests/ar-eye-hunter-v1/arena-live-frame-bytes.test.ts` and
`packages/tests/relic-hunters/relic-live-frame-bytes.test.ts` build every frame and pin its bytes
exactly, so a change to what a game's builders produce fails there; a field added only at a send
site the tests mirror by hand (the pose's completion, the Relic motion literal) would not. The games send on two wire formats. A frame on
a data-channel lane (`rallar.realtime.room(...).send`) is its JSON and nothing else, one copy to
each ready peer, and no ALM limit counts it. A frame on an ALM path is an envelope whose
`payload.resource` is the frame's JSON as a string: the payload is what the 64 KiB limit counts,
the envelope what the 128 KiB limit counts. The ALM envelopes are built by the product's own sender
(`BrowserRallarMessageSender`, the director's relay transport, the app's `sendRelicWsCommand`) with
carriers that record what they are handed.

| Game   | Kind                                     | Lane or type id                            | Wire format                                 | Rate                                                                                      | Payload bytes: small, realistic, largest measured                                    | Envelope bytes: the same three |
| ------ | ---------------------------------------- | ------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------ |
| AR Eye | `player-pose` to every peer              | lane `motion`                              | lane                                        | 20 Hz a moving player                                                                     | 1,274, 1,524, about 1,600                                                            |                                |
| AR Eye | `player-pose-intent` to the director     | lane `motion`                              | lane                                        | 20 Hz a player while a director is fresh                                                  | 1,278, 1,528, about 1,600                                                            |                                |
| AR Eye | `director-pose-frame`                    | `room.ar-eye-hunter.director.live.v1`      | ALM over `rtc`, `ws` fallback, live channel | one per 100 ms: each player's newest pose accepted in the last second, six players here   | 7,137 (six players)                                                                  | 9,042 (six players)            |
| AR Eye | shot intent                              | `room.ar-eye-hunter.director.intent.v1`    | ALM over `rtc`, `ws` fallback               | per shot                                                                                  | 1,103                                                                                | 2,248                          |
| AR Eye | `player-hit-intent`                      | `...director.intent.v1`                    | ALM over `rtc`, `ws` fallback               | per predicted hit                                                                         | 1,025                                                                                | 2,164                          |
| AR Eye | `pickup-intent`                          | `...director.intent.v1`                    | ALM over `ws`                               | per pickup                                                                                | 778                                                                                  | 1,781                          |
| AR Eye | `director-combat-tick`, one shot         | `...director.event.v1`                     | ALM over `rtc`, `ws` fallback               | at most one per 125 ms while players shoot, with every shot and accepted hit of that time | 1,218                                                                                | 2,366                          |
| AR Eye | `director-combat-tick`, one accepted hit | `...director.event.v1`                     | the same message                            | the same                                                                                  | 2,113                                                                                | 3,367                          |
| AR Eye | `director-pickup-accepted`               | `...director.event.v1`                     | ALM over `rtc`, `ws` fallback               | per accepted pickup                                                                       | 1,685                                                                                | 2,885                          |
| AR Eye | peer shot, no fresh director             | lane `combat`                              | lane                                        | per shot                                                                                  | 648                                                                                  |                                |
| AR Eye | heartbeat                                | `room.ar-eye-hunter.director.heartbeat.v1` | ALM over `ws`                               | every 5 s                                                                                 | 292                                                                                  | 1,297                          |
| AR Eye | snapshot                                 | lane `arena-snapshot`                      | lane                                        | after each accepted hit or pickup                                                         | 6,710 (2 players, empty), 20,881 (8 players, 3 minutes in), 25,579 (16 players)      |                                |
| AR Eye | snapshot                                 | `room.ar-eye-hunter.director.snapshot.v1`  | ALM over `rtc`, `ws` fallback               | at most once a second                                                                     | 6,939, 21,110, 25,808                                                                | 8,830, 24,529, 29,739          |
| Relic  | `relic-motion`                           | lane `realtime`                            | lane                                        | every 33 ms moving, 150 ms idle                                                           | 328, 464, about 490                                                                  |                                |
| Relic  | snapshot repair                          | `relic-hunters.authority.snapshot.v1`      | ALM over `rtc`                              | every 2 s a player                                                                        | 3,892 (1 hunter, round 1), 14,819 (4 hunters, round 4), 19,780 (4 hunters, finished) | 5,527, 17,764, 23,275          |
| Relic  | command to the server                    | `relic.command.v1`                         | ALM over `ws`, unicast                      | per command                                                                               | 117, 249                                                                             | 1,036, 1,184                   |
| Relic  | server snapshot                          | `relic.snapshot.v1`                        | ALM over `ws`, server to room               | per accepted command                                                                      | 3,695, 14,622, 19,583                                                                | not measured                   |
| Relic  | server hunter event                      | `relic.hunter.v1`                          | ALM over `ws`, server to principal          | per recorded action                                                                       | 234                                                                                  | not measured                   |
| Relic  | server round transition                  | `relic.event.v1`                           | ALM over `ws`, server to room               | twice a round                                                                             | 198                                                                                  | not measured                   |

The realistic figure of each kind is the constant the module exports. The tests pin the ladders
too: the arena snapshot at 2, 4, 8 and 16 players, empty and three minutes into a match with 24
events and 8 pickups (lane 6,710 to 12,627 and 17,347 to 25,579 bytes), and the Relic snapshot at
1, 2 and 4 hunters after 0, 3 and 10 planning rounds (repair envelope 5,527 to 23,275 bytes).
Relic admits four hunters at most.

Read from them:

- **The largest live frame of either game is under a quarter of the envelope limit.** The AR Eye
  snapshot of 16 players is 25,808 bytes of payload, 39 % of 64 KiB, in an envelope of 29,739 bytes,
  23 % of 128 KiB; the Relic snapshot repair at the end of a four-hunter expedition is 19,780 and
  23,275 bytes, 30 % and 18 %. The one topic cap either game meets is the server's 16 KiB on
  `relic.command.v1`, of which a command uses about 1 %.
- **A small ALM frame is mostly envelope.** The heartbeat is 292 bytes in 1,297, a pose event 1,867
  in 3,058 (the pose event AR Eye's director sent until #1078): the payload is JSON inside a JSON string, so every quote in it is escaped.
- **One AR Eye player sends about 30 KB a second to each peer and again to the director**: 1,524
  bytes at 20 Hz on the `motion` lane, twice. 569 bytes of every pose are the avatar profile.
- **The director publishes one pose frame every 100 ms**, holding each player's newest pose
  accepted in the last second. Six players, the most a director hears (a tree of degree at most
  five), are 7,137 bytes of payload in a 9,042-byte envelope: 10 frames a second, 71 KB of payload
  and 90 KB of origin envelopes a second, before the RTC copies. Until #1078 the director
  republished every accepted pose as its own event, 20 a second for every moving player, at 3,058
  bytes: 61 KB a second of origin envelopes a player, 489 KB a second for a room of eight and 979 KB
  a second for a room of sixteen. The frame's rate is its own, 10 a second whatever the room, under
  the 20 a second the RTC carrier hands on ("A rate above 20 a second on `rtc`" above).
- **One Relic player sends about 14 KB a second moving** (464 bytes every 33 ms) and its whole
  public snapshot every 2 s, 8.9 KB a second at round 4 and 11.6 KB a second at the end.

With these limits:

- **Built, not captured.** Every frame is built from the game's builders and the product's sender
  in a test; none is read from a running match. Ids are UUIDs, timestamps 13 digits, usernames 3 to
  13 characters, coordinates the full-precision doubles the games send unrounded.
- **An ALM envelope is the origin's, before RTC freezes it.** Each RTC copy adds its frozen
  audience and visited set, the same bytes whatever the payload: 721 in a room of eight and 1,345
  in a room of sixteen, 78 bytes for each further member. The six-player pose frame's copy is 9,763
  bytes in a room of eight and 10,387 in a room of sixteen, under 8 % of 128 KiB; the retired pose
  event's copies were 3,779 and 4,403. A relay's copy grows the visited set further.
- **The edge-order position is 1 or 2 in the fixtures**, where a match's runs to thousands: a
  director event of a real match is a few bytes larger.
- **The snapshot maxima are lower bounds.** The simulated match reached 2 eye attacks and 14
  targets, of 12 and 21 allowed; a Relic map from the AI blueprint can hold more rooms and longer
  names than the procedural one measured.
- **Not measured:** the envelopes of Relic's server-built publications (their builder is private),
  the `fx` and `ai-events` lanes, AI director proposals, match start, end and rematch messages, and
  the data channel's and the WS server's own framing.

## Not built

- At or above the cadence: a point under loss, with churn, or retaining more than one value
  (each refused); several publishers, `ws` or a granted topic in a browser run (built and admitted,
  run nowhere); and a hosted point that measures its lateness.
- A count of the hand-offs a carrier refused, in the record: only a page that records diagnostics
  states them, as `rtc-handoff-refusal`.
- The games' frames read from a running match: the sizes are built from the games' own builders.
- Membership churn on a granted topic: refused (`granted-topic-with-membership-churn`). A rejoining
  churner would need an election of its own, which no cycle takes.
- Subscription churn over `rtc-with-ws-fallback` in the browser: built and admitted, run nowhere.
- Hosted subscription churn points, and a subscription churn point under loss in the browser.
- A hosted run of a granted point. Manifest
  `25-publication-workload-granted-5-agent-30s.json` (extended, never on a `main` push) is the
  `granted-one-room` point, its grantees named `{principal:controller-02}` to `-04`. The runner's
  step `Read agent principals` (`write-hetzner-run-manifest-principals.ts`) writes the
  `--principals` file for `agent_source=external` and refuses the manifest for other sources. The
  controller's deploy and rollout scripts declare the family's topic, so the hosted API knows it from
  its next rollout. Every carrier needs the declaration, `rtc` too: the page refuses a send on a
  granted channel whose topic the server does not declare. No hosted run has run it. The `ws` and `rtc-with-ws-fallback` granted points are built and
  admitted by the recipe schema, the control validation and the preflight, and run nowhere.
- Churn and loss in one browser run: the pair is validated and builds recipes, but no local point
  runs both.
- A clean part of the window after the loss. A live frame is never repaired after the fault ends,
  so it would measure what the points without loss already measure.
- A fault on a subscriber's page, so on a subscriber's forwards, and on the WS leg of
  `rtc-with-ws-fallback`.
- A browser run of a loss point on `rtc-with-ws-fallback` or with two publishers.
- Seeded delay.
- A hosted run of the first rung's six manifests, `26-` to `31-publication-workload-...-15-agent-5m-2hz.json`
  (extended, never on a `main` push): the first hosted campaign's first rung as ruled (D1144), 15
  agents in one room, one publisher every 500 ms for 5 minutes, payloads of AR Eye's lane pose, the
  table's 1,524 bytes, on `rtc`, `ws` and `rtc-with-ws-fallback`, in steady state (26 to 28) and
  under a tenth seeded loss from seed 7 (29 to 31). They are on the room topic, so they need no
  principals file. None carries `metadata.rtcTopologyEnv`: each states the API's default topology
  config and a tree, which the owner checks. Not established before a hosted run: that the hosted page honours a seeded `loss` action,
  and that the hosted API serves the family's room topic over `ws`.
- A hosted run of `32-` and `33-publication-workload-...-replica-fault-15-agent-5m-2hz.json` (extended, never on a
  `main` push), the points of 26 and 28 while one API replica is stopped.
- A hosted run of `34-publication-workload-rtc-five-rooms-50-agent-5m-2hz.json` (extended, never on a `main` push):
  the campaign's stretch rung (D643), the point of 26 in five rooms of ten, one publisher in each. The agents are handed
  out room by room, so `controller-01` to `controller-10` are the first room's and `controller-41` to `controller-50` the
  fifth's. The materializer names the rooms after the run's group, `<group id>-2` to `<group id>-5`, and writes them into
  `metadata.furtherRooms`.
- A hosted run of `35-`, `36-` and `37-publication-workload-ws-...-agent-5m-2hz.json` (extended, never on a `main`
  push): the point of 27 in one room of 50, 75 and 100, whose subscribers connect in waves of 15, 12 s apart. The API's defaults plan a mesh at these sizes, which the owner
  checks.
- Hosted manifests of any other point.
- A hosted measurement of a clock offset: what the round trips to a hosted API leave uncertain is known
  only from a hosted run.
- One histogram across runs: a record covers one run.
- The bound on a frame's size in the stage: `payloadBytes` is not the envelope. A point that
  measures its lateness reports the envelope bytes the stage charged; nothing bounds a point by
  them.
