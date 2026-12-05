# ALM topic policy: the router's payload limit and a topic's scope, bound at the origin

One pull request. Branch `claude/alm-topic-policy-router-limit-and-scope`, cut from `main` `6706a7cb2`.
It follows #1034 (squash `d3c6abf17`) in shape. Line numbers below are at `6706a7cb2`.

## The rulings (2026-12-05, word for word; closed)

Recorded in `plans/active/alm-v1-production-readiness.md` on `claude/crdt-refused-update-note` (#1044),
paragraph "Ruled on 2026-12-05, the two questions #1034 left". Not on `main` yet.

- The router's own payload limit, which covers a topic that declares none and equals the page's own
  64 KiB today. Options "Advertise and bind it" and "Leave it, state it as a limit". Answer:
  "Advertise and bind it (Recommended)".
- A send that names no room on a topic declared `scope: 'room'`, which today gets `unauthorized` from
  the server after the send over WS and nothing over RTC. Options "Advertise scope, refuse at origin"
  and "Leave it, state it as a limit". Answer: "Advertise scope, refuse at origin (Recommended)".

## What the code says today

Paths are under the repository root. `policy/` is short for `packages/shared/api/ws-topic-policy/`,
`router/` for `packages/shared-server/rallar-system/websocket/router/`.

The router's limit.

- It is `options.maxPayloadBytes ?? RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES` (64 KiB):
  `router/rallar-server-ws-router.ts:162-163`, `packages/shared/api/rallar-validation.ts:5`.
- It binds only a message whose declaration states no `maxPayloadBytes`, and an implicit topic:
  `policy/is-rallar-server-ws-oversized-payload.ts:16-18`, called at `rallar-server-ws-router.ts:452`.
- The router asks it only of a topic it carries. The unknown-topic refusal comes first:
  `rallar-server-ws-router.ts:446` (`resolveTopicRejection`, lines 462-488) runs before line 452.
- The answer is code `oversized`, NACK reason `overloaded`: `rallar-server-ws-router.ts:453-457`.
- No composition sets the option. `createDefaultRallarServer` accepts it from an embedding server
  (`apps/api-v1/src/composition/create-default-rallar-server.ts:72`); API-v1 has no configuration key
  for it.
- The page passes `Infinity` for it, so only a declared limit binds:
  `packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts:409`.
- The page's own limit is checked earlier in the same function: `payloadIssues` (line 356, from
  `readMessageMaxPayloadBytes`, `browser-communication-composition.ts:171-173`) and
  `decodeALMessageValue` (line 355; `AL_MESSAGE_RESOURCE_LIMITS.payloadBytes`,
  `packages/shared/al-contracts/al-message-resource-limits.ts:10`). So the router's limit is felt at
  a page only when a server sets it under 64 KiB.

A topic's scope.

- The values are `'app' | 'room' | 'world'`, optional on a declaration:
  `router/rallar-server-ws-router-contracts.ts:76` and `:117`. Only `'room'` is ever read:
  `router/decode-rallar-server-ws-ingress.ts:122`, `router/rallar-server-ws-topic-registry.ts:216,227`.
- The advertised policy leaves scope out: `policy/to-rallar-server-ws-topic-policy.ts:9-11`.
- The router's own rule: on a `scope: 'room'` topic it reads a room id and refuses `unauthorized` when
  there is none: `decode-rallar-server-ws-ingress.ts:122-133`.
- The room id is the target `GroupRef`'s `groupId`; else `route.contextId` for a room broadcast; else
  `route.contextId` when the topic id starts with `room.`; else none:
  `decode-rallar-server-ws-ingress.ts:174-185`.
- A target `GroupRef` exists for a unicast that states one, every multicast, and a room or principal
  broadcast that states one: `readALTargetGroupRef`, `packages/shared/al-contracts/al-contract.ts:405-423`.
- Every `scope: 'room'` topic this repository's servers declare has a `room.` id (`room.crdt`,
  `room.relic.*`, the game authority topic), except a granted topic an operator configures with an
  `app.` id. So the router's own rule never fires for them: the room id is `route.contextId`.
- For those, the answer comes from the room authorizer, a callback. API-v1's reads the snapshot by
  `GroupRef`; with none it answers `unauthorized`, or `not-yet-in-sync` when the send stamped a floor:
  `packages/shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts:252-309`.
- What a page sends without a `GroupRef`: a `scope: 'world'` send, and a WS room send whose room has
  no resolved `roomRef`: `browser-rallar-message-sender.ts:310-317`. An RTC room send always names one
  or throws at the call (`:553-588`). A world send under strategy `rtc` reaches the RTC leg, which
  refuses it `unsupported` (`:206-213`).
- A granted topic's send that names no `GroupRef` is already refused at the origin, `unsupported`:
  `browser-rallar-message-dispatch.ts:419-422`.

The dispatch and its refusal shapes.

- `readPublicationRefusal` (`browser-rallar-message-dispatch.ts:399-426`) asks: carried, declared
  limit, fanout, participation. A refusal ends the send on its first leg with no hand-over, except a
  WS leg's uncarried topic (`toRefusedLeg`, lines 439-448).
- `unauthorized`, `oversized` and `unsupported` are refusal reasons:
  `packages/shared/alm/delivery/al-delivery-lifecycle.ts:69-78`.

The decoder.

- It rebuilds the policy field by field and ignores a field it does not name:
  `policy/decode-rallar-server-ws-topic-policy.ts:29-34` and `:47-53`.
- A missing required field is a `Left`, and the connect fails:
  `packages/shared-web/browser/connection/decode-api-config-response.ts:37-40`.

## Decided here, with the reason

1. **The router's limit binds a topic the server carries, on every leg; not a peer-only topic.** The
   router never asks it of a topic it does not carry (above). One function answers for both sides:
   the declared limit, else the router's when the topic is carried, else none.
2. **The refusal for the router's limit is `refused` `oversized`**, as for a declared limit. Detail:
   `The payload is over the WS server's own limit.` when no declaration states one.
3. **The refusal for a room-scoped send that names no room is `refused` `unauthorized`.** The server
   answers `unauthorized` after the send today, so a handle reads the same reason before and after.
   Detail: `A room-scoped topic's send names a room.`
4. **`scope` is advertised as the declaration states it, optional.** Absent means the declaration
   names none, as for `typeId`. All three values are advertised; only `'room'` binds.
5. **The page asks scope after participation's granted branch.** A granted topic's roomless send
   keeps its `unsupported` answer, which is also the server's order
   (`rallar-server-ws-router.ts:481-487` runs before authorization).
6. **`RallarServerWsTopicScope` moves to `policy/rallar-server-ws-topic-policy.ts`.** The shared rule
   reads it. `packages/shared-server/mod.ts:229` keeps exporting the name, from the shared file.
7. **No lane cell for the router's limit.** The lane's API server runs the default 64 KiB, the page's
   own limit, so no send can sit between them. The matrix row is proven by unit tests and says so, as
   `topic-ws-does-not-carry` does (`alm-carrier-matrix.ts:1367-1391`). A lane cell would need a new
   API-v1 configuration key, which no ruling asked for.

## Questions for the maintainer

The plan's tasks are written for the first option of each. The other option's change is stated.

**Q1. The page reads a policy that states no router limit (an older server). What then?**

- **"Required; the connect fails" (Recommended).** `wsTopicPolicy.maxPayloadBytes` is a required
  number. A page of this build refuses an `/api/config` without it, as it refuses one without
  `wsTopicPolicy` since #1026. Why: the code standard asks for required fields; the deploy rule
  "API before or with the web app" already stands (`docs/rallar-alm-limits.md:471`). Cost: that rule
  now also covers an API from between #1026 and this change. The router must refuse, at construction,
  a limit that is not a finite number of bytes, since such a value has no JSON form; none is set today.
- **"Optional; bind nothing".** Absent means the page knows no limit and binds none; a limit that is
  not finite is left out, as a topic's is (`to-rallar-server-ws-topic-policy.ts:22-24`). Cost: against
  an older server the page binds nothing and says nothing; one more optional field. Change to the
  plan: Task 1 decodes `undefined` as none and the rule reads `?? Infinity`; no construction check;
  the fakes in Task 1 step 6 need no edit.

**Q2. What does "names no room" mean at the page and in the router?**

- **"No room `GroupRef` in the targets" (Recommended).** The rule is
  `scope === 'room'` and `readALTargetGroupRef(message) === undefined`. The router refuses by the same
  function before it calls the authorizer. Why: it binds the topics that exist (`room.crdt`, Relic,
  game authority); it is the test the granted rule and the proof rule already use
  (`browser-rallar-message-dispatch.ts:419`, `decode-rallar-server-ws-ingress.ts:114`); a bare room id
  is not a room identity in this repository. Cost: a custom `authorizeRoomMessage` that admits a
  room-scoped topic's send by `roomId` alone no longer sees it; API-v1's roomless send that stamped a
  floor answers `unauthorized` where it answered `not-yet-in-sync`; a world send on such a topic under
  strategy `rtc` ends `unauthorized` at the origin where the RTC leg said `unsupported`.
- **"The router's rule as it is".** The rule is `scope === 'room'` and no room id by
  `readRallarServerWsRoomId`, moved to `policy/` as `resolveRallarServerWsRoomId`. No server answer
  changes. Cost: it binds no topic any server in this repository declares (every one has a `room.`
  id), so a world send on `room.relic.command` still goes to the server; the lane cannot stage it, so
  the matrix row is unit-test only. Change to the plan: Task 2 moves that function instead of adding
  the `GroupRef` test; Task 3 adds no scenario file, only the matrix row with unit-test proofs.

**Answered on 2026-12-06, each asked alone with both options.** Q1, answer word for word:
"Required; connect fails (Recommended)". Q2, answer word for word: "No room GroupRef
(Recommended)". The tasks stand as written.

## Mixed builds

- **A page of the previous build against the new server.** It connects and behaves as before. Its
  decoder ignores `maxPayloadBytes` at the top and `scope` on a topic
  (`decode-rallar-server-ws-topic-policy.ts:29-34`, `:47-53`). It binds neither rule; the server
  answers after the send. Under Q2's first option the router's answer for a roomless send on a
  room-scoped topic is `unauthorized` from the router itself, the same code API-v1 gave, except the
  floor-stamped case above.
- **A page of this build against the previous server.** Under Q1's first option it cannot connect:
  `decodeApiConfigResponse` returns `The /api/config response states no valid wsTopicPolicy: …`
  (`decode-api-config-response.ts:37-40`). Deploy the API before or with the web app. Under the second
  option it connects and binds no router limit. Either way no topic states a `scope`, so the scope
  rule binds nothing; that is not a decode failure.
- **An open tab across the deploy.** It keeps the policy of its last connect until it connects again
  (`docs/rallar-alm-limits.md:467`).
- **Two pages of different builds over RTC.** Both rules bind the sender only. A receiver applies
  neither, so an older page's RTC send over a lowered router limit is still delivered to peers.
- **Fakes of `/api/config`.** A required top-level field breaks every literal policy. 33 files name
  one: `git grep -l "wsTopicPolicy\|defaultFanout:" -- packages/tests apps tests packages/shared-test ':!*.yaml' | grep -v "/src/"`.
  Five are Playwright mocks under `tests/playwright/` (AR Eye, Relic, black-box); a page there refuses
  to connect until the mock states the field. `packages/tests` is outside the workspace typecheck, so
  the tests typecheck ratchet is what reports a missed literal.
- **#1044.** It adds `policy/resolve-rallar-server-ws-max-payload-bytes.ts`, which
  `isRallarServerWsOversizedPayload` then reads, and a CRDT caller,
  `packages/shared-web/browser/crdt/compute-rallar-crdt-update-refusal.ts`, that passes `Infinity`.
  If #1044 is on `main` when Task 1 starts, merge `main` first and apply Task 1's signature change to
  `resolveRallarServerWsMaxPayloadBytes` and to that caller (it passes the policy). If it merges
  later, the same edit resolves the conflict.

## Global Constraints

- The maintainer's build rules, verbatim: "Sub-agent-driven development and TDD. No legacy to retain,
  no migration code, avoid code duplication, prefer functional style, delete unused. Prefer shared
  libraries over business one-offs."
- No database write. Nothing here adds, moves or widens one. Run `npm run check:direct-writes` once
  at the end and expect `+0 -0 ~0`.
- Format only touched files: `npx dprint fmt <files>`. Never run dprint on
  `apps/api-v1/resources/api-v1-openapi.yaml`; edit it by hand.
- The lock rule. Heavy commands (`npm run typecheck`, either unit lane, any Playwright, lane,
  black-box or Postgres suite, a build) take
  `/Users/knuthelge/.claude-desktop-profile-b/side-session-notes/local_1899d730-70c1-436c-a599-6d6229db9d15/heavy-suite.lock`
  via
  `until mkdir "$L" 2>/dev/null; do sleep 60; done; echo "<who> <cmd> $(date)" > "$L/owner"; <cmd>; rm -rf "$L"`.
  One short non-timing command takes `light-suite.lock` in the same folder with `sleep 30`. The lock
  folder needs the sandbox disabled. A lane or Playwright holder names that in its owner line.
- Read `.agents/skills/rallar-code-writing/references/repo-code-style.md` before writing TypeScript.
  Tests live in `packages/tests/**` and `apps/<app>/test/**`. Comments only for a non-obvious
  invariant. No `Co-Authored-By` trailer. Push each task's commit.
- Write each failing test first and see it fail for the stated reason before the implementation.
- Before Task 1: `git fetch origin main && git log origin/main --oneline | grep "#1044"`. If it
  prints a line, merge `origin/main` into the branch first (see "Mixed builds", #1044).
- Do not start a task before Q1 and Q2 are answered. If an answer is the second option, apply the
  change stated under that question.

### Task 1: The shared rule and the advertisement of the router's limit

Files.

- `packages/shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts`
- `packages/shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts`
- `packages/shared/api/ws-topic-policy/to-rallar-server-ws-topic-policy.ts`
- `packages/shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts`
- `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts`
- `packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts` (the call site only)
- `apps/api-v1/resources/api-v1-openapi.yaml` (`WsTopicPolicy`, line 8264)
- `packages/shared-test/black-box-runner/tests/api-v1/api-v1-config-ws-topic-policy.json`
- every fake policy (step 6)

Failing tests first.

1. `packages/tests/shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.test.ts`, rewritten
   for the new signature `isRallarServerWsOversizedPayload(declarations, message)`:
   - a declared limit binds, whatever the router's limit is, larger or smaller;
   - a declared topic with no limit is bound by `declarations.maxPayloadBytes`: at the limit `false`,
     one byte over `true`;
   - an implicit topic (`allowImplicitUserTopics: true`, an `app.` id) is bound by it;
   - a topic the declarations do not carry (`allowImplicitUserTopics: false`, no declaration) is never
     oversized, at any size;
   - a type-specific declaration binds its type only; another type of that topic id gets the router's;
   - a router limit of `NaN` admits nothing on a carried topic (the existing "not a number" case).
2. `packages/tests/shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.test.ts`:
   - decodes `maxPayloadBytes` at the top; a policy without it is a `Left` whose text names
     `maxPayloadBytes`; so is a string, `null`, a negative number and a non-finite number;
   - an unknown top-level field is still left out.
3. `packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-policy.test.ts`:
   - `getTopicPolicy()` states `maxPayloadBytes: 65536` by default and the option's value when set;
   - a router built with `maxPayloadBytes` of `Infinity`, `NaN` or `-1` throws at construction;
   - the existing agreement test (line 297 area: the page's answer equals the router's for each
     message) passes the policy itself, and gains a case with the router's limit set to 1,024 and a
     2,000-byte payload on an undeclared topic: both answer oversized.
4. `packages/tests/shared-web/messages/publication/browser-topic-policy-dispatch.test.ts`, beside
   line 222:
   - `refuses a send over the WS server's own limit on a topic that declares none, as oversized, on every carrier, with no hand-over`
     (policy `maxPayloadBytes: 1024`, an implicit topic, a 2,000-byte payload; `ws`, `rtc`,
     `rtc-with-ws-fallback`: `rejected`, `refused` `oversized`, no attempt, no admission on either
     carrier);
   - the same on a declared topic that states no limit;
   - `carries over RTC a send over the WS server's own limit on a topic the server does not carry`
     (implicit topics off);
   - under `ws-then-rtc` (line 298 area) it is not handed to RTC;
   - line 230's case changes: "one over it on a topic that declares none" now needs a router limit
     above the payload.
5. `packages/tests/shared-web/connection/decode-api-config-response.test.ts`: a response whose policy
   lacks `maxPayloadBytes` is refused with the `wsTopicPolicy` message.
   `packages/tests/shared-server/http/api-openapi-schema.test.ts`: the schema requires the field.
   `apps/api-v1/test/routes/config-route.test.ts`: the route answers the field.

Implementation.

1. `RallarServerWsTopicDeclarations` gains `readonly maxPayloadBytes: number`, documented as the
   limit of a carried topic whose declaration names none. The policy inherits it. Fix the two doc
   comments that say the limit is not advertised (`rallar-server-ws-topic-policy.ts:47-50`,
   `is-rallar-server-ws-oversized-payload.ts:6-10`).
2. `isRallarServerWsOversizedPayload(declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics' | 'maxPayloadBytes'>, message)`.
   The limit is the declaration's, else `declarations.maxPayloadBytes` when
   `isRallarServerWsCarriedTopic(declarations, message)`, else `Infinity`. Keep the `!(bytes <= limit)`
   form. Two parameters; the third is deleted.
3. Router: `topicDeclarations` carries `maxPayloadBytes`; the private field `maxPayloadBytes` is
   deleted; line 452 passes `this.topicDeclarations`. The constructor throws when the limit is not a
   finite number of bytes at or above 0 (a programmer invariant, as `assertDefinable` throws).
4. `toRallarServerWsTopicPolicy` states `maxPayloadBytes`. The decoder requires a finite number at or
   above 0 and adds it to the first `Left` text.
5. Dispatch line 409: `isRallarServerWsOversizedPayload(policy, message)`. The detail names which
   limit: resolve the declaration once; a declared limit keeps today's text, else decision 2's text.
   Update the method's doc comment (lines 391-398).
6. OpenAPI by hand: add `maxPayloadBytes` to `WsTopicPolicy.required` and `properties`
   (`type: number`, `minimum: 0`, a description); reword the schema description (lines 8266-8271) and
   the topic's `maxPayloadBytes` description (lines 8313-8318, "which it does not state"). JSON
   fixture: expect `"maxPayloadBytes": 65536`. Then add `maxPayloadBytes` to every fake policy the
   command under "Mixed builds" lists, the five Playwright mocks included. Use 65,536 unless the test
   is about the limit.

Commands.

- Sandboxed, by file:
  `npx vitest run packages/tests/shared/api/ws-topic-policy packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-policy.test.ts packages/tests/shared-web/messages/publication packages/tests/shared-web/connection/decode-api-config-response.test.ts packages/tests/shared-server/http/api-openapi-schema.test.ts`
- `cd apps/api-v1 && bun test test/routes/config-route.test.ts test/composition` (light lock).
- Under the heavy lock: `npm run typecheck`; then `npm run test:unit:main` and
  `npm run test:unit:tooling`, sandbox off (port binds). Read the summary lines, not the exit code.
- `npm run test:api-v1:black-box:memory` under the heavy lock, sandbox off, for the JSON fixture.
- `npx dprint fmt <touched .ts and .json files>`.

### Task 2: A topic's scope, advertised and bound

Files.

- `packages/shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts`
- `packages/shared/api/ws-topic-policy/is-rallar-server-ws-roomless-room-topic-send.ts` (new)
- `packages/shared/api/ws-topic-policy/to-rallar-server-ws-topic-policy.ts`
- `packages/shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts`
- `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts`
- `packages/shared-server/rallar-system/websocket/router/decode-rallar-server-ws-ingress.ts`
- `packages/shared-server/mod.ts`
- `packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts`
- `apps/api-v1/resources/api-v1-openapi.yaml` (`WsTopicPolicyTopic`, line 8294)
- `packages/shared-test/black-box-runner/tests/api-v1/api-v1-config-ws-topic-policy.json`

Failing tests first.

1. `packages/tests/shared/api/ws-topic-policy/is-rallar-server-ws-roomless-room-topic-send.test.ts`
   (new), over `isRallarServerWsRoomlessRoomTopicSend(declaration, message)`:
   - `scope: 'room'` and a world broadcast: `true`;
   - `scope: 'room'` and a unicast with no `groupRef`: `true`;
   - `scope: 'room'` and a room broadcast with no `groupRef`: `true`, also on a `room.` topic id;
   - `scope: 'room'` and a room broadcast, a multicast, a principal broadcast, a unicast, each with a
     `groupRef`: `false`;
   - `scope: 'app'`, `scope: 'world'`, no scope, and no declaration, each with a world broadcast:
     `false`.
2. `decode-rallar-server-ws-topic-policy.test.ts`: a topic's `scope` is decoded for each of the three
   values and left out when absent; a topic with `scope: 'planet'` or a number makes the policy a
   `Left`.
3. `rallar-server-ws-topic-policy.test.ts`: `getTopicPolicy()` states a declaration's `scope` and
   omits it for one that declares none; a granted topic reads `scope: 'room'`.
4. `packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-ingress-refusal.test.ts`:
   - a world send on a `room.`-id topic declared `scope: 'room'` is refused `unauthorized`, and the
     room authorizer is not called (an authorizer that would admit it);
   - the same send on a topic that declares no scope still reaches the authorizer;
   - a room send that names its `groupRef` on the scoped topic is admitted as before.
5. `browser-topic-policy-dispatch.test.ts`:
   - `refuses a send that names no room on a topic the server declares room-scoped, as unauthorized, on every carrier, with no hand-over`
     (`ws`, `rtc`, `rtc-with-ws-fallback`; `rejected`, `refused` `unauthorized`, no attempt);
   - `carries a room send on a room-scoped topic`;
   - `carries a world send on a topic declared app-scoped, world-scoped or with no scope`;
   - `keeps unsupported for a granted topic's send that names no room`;
   - under `ws-then-rtc` the roomless send is not handed to RTC.
6. `api-openapi-schema.test.ts`: `scope` is an optional enum of the three values on a topic.

Implementation.

1. Move `RallarServerWsTopicScope` to `rallar-server-ws-topic-policy.ts` with
   `RALLAR_SERVER_WS_TOPIC_SCOPES`. `RallarServerWsTopicDeclarations.Topic` gains
   `readonly scope?: RallarServerWsTopicScope` ("Absent: the declaration names none"). The contracts
   file imports the type and `RallarServerWsTopicMetadata` keeps its field; `mod.ts` exports the name
   from the shared file. Search `scripts/` and `docs/` for registries that pin the old location.
2. The new rule, one function, about 10 lines:
   `declaration?.scope === 'room' && readALTargetGroupRef(message) === undefined`, with
   `declaration: Pick<RallarServerWsTopicDeclarations.Topic, 'scope'> | undefined` and
   `message: Pick<ALMessage, 'targets'>`.
3. `authorizeRallarServerWsIngress` (`decode-rallar-server-ws-ingress.ts:111`): after the proof check,
   return `unauthorized` with log `Rejected a room-scoped WS topic send that names no room: <topicId>`
   when the rule holds for `input.definition`. The lines below it stay.
4. `toRallarServerWsTopicPolicy` states `scope` when the declaration does; fix its doc comment and
   the namespace comment ("no callback, producer list or scope"). The decoder accepts `undefined` or
   one of the three values, and its topic `Left` text names scope.
5. Dispatch, in `readPublicationRefusal`: where a topic that is not granted returns today (line 415-417),
   after the `access === 'granted'` answer, return decision 3's refusal when the rule holds for
   `resolveRallarServerWsTopicDeclaration(policy.topics, message)`. Keep the function at or under 40
   lines; extract one private function if it grows. Update the doc comment.
6. OpenAPI by hand: `scope` on `WsTopicPolicyTopic` (`type: string`, `enum: [app, room, world]`, a
   description: a `room` topic's send names a room on every carrier; absent names none); reword the
   `WsTopicPolicy` description ("or scope"). JSON fixture: `room.bb-granted-feed` and `room.crdt`
   gain `"scope": "room"`.
7. Server tests that send a roomless message on a room-scoped topic through a stub authorizer now
   meet the router's refusal. Give those sends a `groupRef` unless the refusal is the point.

Commands.

- Sandboxed, by file: the Task 1 vitest command plus
  `packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-ingress-refusal.test.ts`.
- `npx vitest run packages/tests/shared-web/shared-web-public-api-snapshots.test.ts packages/tests/shared-web/shared-web-browser-bundle-boundaries.test.ts`;
  update a snapshot only for the new fields.
- Under the heavy lock, sandbox off: `npm run typecheck`; `npm run test:unit:main`;
  `npm run test:unit:tooling`; `npm run test:bun:platform`; `npm run test:bun:games`;
  `npm --workspace @ar-eye-hunter/shared-web run check:browser-bundles`;
  `npm run test:api-v1:black-box:memory`.
- Bundle budgets: measure on the tree merged with `origin/main`. If `browser/rallar.ts` or the
  headless agent is over, raise the budget to the measured size rounded up 0.1 KiB in its own commit
  that states both numbers, as `d4f736158` does on #1044.
- `npm run check:repo-style:changed -- origin/main HEAD` and `npm run check:test-reachability`.

### Task 3: The lane cell and the matrix rows

Files.

- `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/topic-policy/room-scoped-send-without-room.ts` (new)
- `packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts` (the id union, line 151)
- `packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts` (import at 147, list at 312)
- `packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts` (after line 1366)
- `apps/rallar-black-box/src/hetzner/hetzner-alm-manifest-entries.ts` (a withheld line beside 179)
- `packages/shared-test/rallar-bb-test/docs/schema-and-capabilities.md` (after line 832)

The template is `scenarios/topic-policy/payload-over-declared-topic-limit.ts` and every line
`git grep -n "payload-over-declared-topic-limit"` prints.

Failing tests first (the pin tests go red on the new id until each registration exists).

1. `packages/tests/shared-test/alm-carrier-matrix.test.ts` (lines 372 and 529): two rows.
   - `room-scoped-send-without-room`: `ws`, `rtc`, `rtc-with-ws-fallback` each
     `{ kind: 'refused', by: 'origin', reason: 'unauthorized' }`, proofs the lane cell and Task 2's
     dispatch test by name.
   - `payload-over-router-limit`: each carrier `{ kind: 'refused', by: 'origin', reason: 'oversized' }`,
     one `unit-test` proof, Task 1's dispatch test by name, whose `because` ends: the lane cannot stage
     it, since its server's own limit is the page's own 64 KiB.
2. `packages/tests/shared-test/alm-conformance-recipes.test.ts` (line 148 area): the new key in the
   three per-carrier lists, the full-only list and the tags list, in catalog order.
3. `packages/tests/shared-test/alm-conformance-recipe-validation.test.ts` (lines 100, 169, 249).
4. `packages/tests/shared-test/alm-conformance-topic-policy.test.ts` (line 167 area): the scenario's
   commands are one send on `room.crdt` with type `rallar.crdt.update.v1`, `scope: 'world'`, no
   `roomRef`, and a `rejected` verdict with the matrix outcome's facts.
5. `packages/tests/rallar-black-box/hetzner-alm-manifest-entries.test.ts` (line 240).

Implementation.

1. The scenario: `scenarioId` and `scenarioKey` `room-scoped-send-without-room`, `FULL_TAGS`, carriers
   from `resolveAlmCarrierMatrixCellCarriers`, roles sender and receiver, family `two-agent`. The
   sender sends once, a small payload, `delivery: { scope: 'world', ack: 'none', reliability: 'best-effort' }`,
   with `topicId` `RALLAR_CRDT_ROOM_TOPIC_ID`, `typeId` `RALLAR_CRDT_UPDATE_TYPE_ID` and the `roomRef`
   that `toSendCommand` adds for a non-WS carrier (`alm-conformance-message-commands.ts:131`) removed.
   Then `toVerdictCommands(sender, 'rejected', …)`. The receiver only connects. A doc comment says
   why this topic: the lane's API server declares it `scope: 'room'`
   (`install-rallar-crdt-ws-topics.ts:116`).
2. If the harness sends a world send under carrier `rtc` over WS (`sendTyped`,
   `browser-rallar-message-sender.ts:343`), the refusal is still at the origin; assert `attempts` 0.
   If a carrier cannot issue the send at all, stop and report; do not weaken the cell.
3. The two matrix rows, with a `const` proof each beside line 313. The union id, the catalog entry,
   the Hetzner withheld line, the capability doc paragraph.
4. No smoke scope: `alm-lane-cell-order.test.ts` needs no edit.

Commands.

- Sandboxed, by file: the five test files above.
- `cd apps/rallar-black-box-control-server && bun test test/control-generated-alm-reload.test.ts`.
- The lane, one carrier at a time, heavy lock, sandbox off, ports 18080 and 5177 free, no edit to the
  worktree while it runs:
  `RALLAR_BLACK_BOX_ALM_SCOPE=full RALLAR_BLACK_BOX_ALM_CARRIERS=<ws|rtc|rtc-with-ws-fallback> RALLAR_BLACK_BOX_ALM_ONLY=room-scoped-send-without-room,payload-over-declared-topic-limit npm run test:rallar:full-stack:memory:alm`
  (30 to 60 s each). Read the summary line. Restore `.last-run.json` afterwards. If a run was stopped,
  `pkill` the vite and control servers before the next.
- Then once, sandbox off, heavy lock:
  `npx vitest run packages/tests/shared-test packages/tests/rallar-black-box`.

### Task 4: The documents and the pull request description

Files.

- `docs/rallar-alm-limits.md`: line 433's entry. The router's limit and scope leave it; what stays is
  the `validate` and `authorize` callbacks (`no-route`, `unauthorized`, after the send, never over
  RTC), marked "Stated limit for 1.0". Add two entries beside line 429: the router's limit (`oversized`
  at the origin on every carrier, on a carried topic that declares none; not a peer-only topic; felt
  only when a server sets it under 64 KiB) and the room-scoped send (`unauthorized` at the origin on
  every carrier; what "names no room" means per Q2; the server-side changes Q2 lists). Each cites the
  ruling of 2026-12-05 word for word, the matrix row and the shared function. Under "Upgrade skew",
  extend line 471 per Q1.
- `docs/rallar-api-reference.md`, Topic Policy (lines 1787-1845): the field list, "No callback,
  producer list or scope is stated" (line 1797-1799), the bullet at 1811-1814, two new bullets, and
  the "Two differences stay by design" paragraph (lines 1830-1834). Also the router option where
  `ws.defineTopic` and the router's options are described (line 1280 area): `maxPayloadBytes` must be
  a finite number (Q1).
- `packages/shared/alm/outbound/README.md:1065` and
  `packages/shared/services/ws-queue-box-server/README.md:399`: one sentence each if they state the
  old behaviour.
- `plans/active/alm-v1-production-readiness.md`: if #1044 is on the branch, mark the 2026-12-05
  paragraph "Built in #<this PR>" and record Q1 and Q2 with every option and the answers, word for
  word. If it is not, put the same text in the pull request description and say so.
- Delete `plans/active/alm-topic-policy-router-limit-and-scope.md` in the last commit before ready.

The pull request description states, in this order: the two rulings word for word; what is newly
refused before the send and with which reason; Q1 and Q2 with options and answers; "Mixed builds" as
above, both directions, with the deploy rule; the server-side changes (the construction check, the
router's roomless refusal); "No database write is added, moved or widened"; the bundle numbers; the
lane runs per carrier with their summary lines; what was not run. End with the attribution line the
session gives. No `Co-Authored-By`.

Commands.

- `npx dprint fmt <touched .md files>`; `npm run format:check` (light lock).
- `npm run test:repo-governance` and `npm run check:direct-writes` (heavy lock).
- `npm run pr:delivery -- status`, then the draft, ready, wait loop of `CLAUDE.md`.
