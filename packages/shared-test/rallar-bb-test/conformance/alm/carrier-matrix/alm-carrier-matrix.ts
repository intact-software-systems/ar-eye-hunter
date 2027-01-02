import type { ALReceiptProofRefusal } from '@shared/al-contracts/receipt-proof/al-receipt-proof.ts';
import type { ALDeliveryFailure } from '@shared/alm/delivery/al-delivery-failure.ts';
import type {
    ALDeliveryFallbackReason,
    ALDeliveryRefusalReason,
    ALDeliveryRelayRejection,
    ALDeliveryUnroutableReason
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { RtcPublicationRefusalCode } from '@shared/multicast/publication/compute-rtc-publication-admission.ts';

import type { AlmConformanceCarrier } from '../alm-conformance-carriers.ts';

/**
 * What the send a capability names comes to on one carrier.
 *
 * `refused` names who refuses. The `call` throws a validation issue and returns no handle; a reply wait's refusal is
 * its call's resolved value instead, with that issue. The `origin` ends the handle `rejected` before any carrier
 * attempt. The `trusted-server` and a `peer` hop refuse the send at their own
 * admission and answer the hop that sent it with a NACK. The origin admits a peer's NACK only from a peer the send
 * owes: a unicast's addressee, a peer its receipt expects, a session a server admitted the send to, or a hop its
 * carrier sends every frame through. It states an admitted NACK as a rejection by that relay, except that a
 * `membership-fenced` NACK, and the trusted server's `unauthorized` or `no-leader`, is a rejection only while the send
 * has no receipt row: with one, an admitted `membership-fenced` or `unauthorized` NACK ends its sender's part of the
 * send's receipt, and the receipt ends `receipt-exhausted`, cause `hop-refused`, at the commit that leaves it owing
 * nobody but peers that refused. The `receiver` refuses the proof `of` a frame or of a receipt at its own
 * inbound admission with `code`, delivers and counts nothing, and answers nothing; a frame the page's room admission
 * refuses keeps the room's refusal instead.
 *
 * `handed-to-ws` names where the fallback strategy leaves RTC: at `routing` the browser sends over WS at once, one WS
 * attempt and no hand-over evidence; at `admission` the RTC leg's verdict, refused or unroutable, is the evidence row
 * of the leg that WS follows; after admission the D56 hand-over moves a message RTC had admitted.
 *
 * `undelivered` ends the handle with that failure and no recipient: `failed` for `skipped` and `unroutable`, `expired`
 * for `expired`.
 */
export type AlmCarrierOutcome =
    | Readonly<{ kind: 'delivered'; }>
    | Readonly<{ kind: 'refused'; by: 'call'; path: string; code: string; }>
    | Readonly<{ kind: 'refused'; by: 'origin'; reason: ALDeliveryRefusalReason; }>
    | Readonly<{ kind: 'refused'; by: 'trusted-server'; reason: AlmTrustedServerRejectionReason; }>
    | Readonly<{ kind: 'refused'; by: 'peer'; reason: AlmPeerRejectionReason; }>
    | Readonly<{ kind: 'refused'; by: 'receiver'; of: 'frame'; code: RtcPublicationRefusalCode; }>
    | Readonly<{ kind: 'refused'; by: 'receiver'; of: 'receipt'; code: ALReceiptProofRefusal['kind']; }>
    | Readonly<{ kind: 'handed-to-ws'; at: 'routing'; }>
    | Readonly<{ kind: 'handed-to-ws'; at: 'admission'; reason: ALDeliveryRefusalReason | ALDeliveryUnroutableReason; }>
    | Readonly<{ kind: 'handed-to-ws'; at: 'after-admission'; reason: ALDeliveryFallbackReason; }>
    | Readonly<{
        kind: 'undelivered';
        failure: Extract<ALDeliveryFailure, Readonly<{ kind: 'skipped' | 'expired' | 'unroutable'; }>>;
    }>;

type AlmTrustedServerRejectionReason = Extract<
    ALDeliveryRelayRejection,
    Readonly<{ relay: 'trusted-server'; }>
>['reason'];

type AlmPeerRejectionReason = Extract<ALDeliveryRelayRejection, Readonly<{ relay: 'peer'; }>>['reason'];

/**
 * What shows a cell's outcome. A `lane-cell` is a scenario of the conformance catalogue, by its `scenarioKey`, which
 * runs over the cell's carrier in the `full` scope; absent a `because` it shows the cell's whole outcome, and with one
 * it shows only the part the `because` names. A `unit-test` names a test file from the repository root, one test in it
 * by a part of its title, and what that test pins. A `documented-limit` names a document from the repository root and
 * the phrase of it that states the limit. An `unproven` proof names what will prove the part of the outcome nothing
 * proves yet.
 */
export type AlmCarrierProof =
    | Readonly<{ kind: 'lane-cell'; scenarioKey: string; because?: string; }>
    | Readonly<{ kind: 'unit-test'; testFile: string; testName: string; because: string; }>
    | Readonly<{ kind: 'documented-limit'; document: string; limit: string; }>
    | Readonly<{ kind: 'unproven'; closedBy: string; }>;

export type AlmCarrierMatrixCell =
    | Readonly<
        { kind: 'stated'; outcome: AlmCarrierOutcome; proofs: readonly [AlmCarrierProof, ...AlmCarrierProof[]]; }
    >
    | Readonly<{ kind: 'not-applicable'; because: string; }>;

export interface AlmCarrierCapability {
    readonly statement: string;
    readonly cells: Readonly<Record<AlmConformanceCarrier, AlmCarrierMatrixCell>>;
}

export type AlmCarrierMatrix = Readonly<Record<string, AlmCarrierCapability>>;

/** D520: relays decode the payload and keep a forwarded copy; a forward-only copy never reaches their application. */
const RELAY_READABLE_PAYLOAD = {
    kind: 'documented-limit',
    document: 'playground/alm/alm-complete-product-description.md',
    limit: 'payload is not confidential from relays'
} as const satisfies AlmCarrierProof;

/** D515: a peer judges a granted frame against its cached room snapshot, which a heartbeat or a delta renews. */
const CACHED_AUTHORITY_REVOCATION_BOUND = {
    kind: 'documented-limit',
    document: 'playground/alm/alm-improvement-plan.md',
    limit: 'at worst 60 s after the snapshot\'s last renewal'
} as const satisfies AlmCarrierProof;

/** The lane sees who gets a fast message; that the server keeps none is read from the server's own stores. */
const FAST_MESSAGE_PASSED_ON_BY_SERVER = [
    { kind: 'lane-cell', scenarioKey: 'fast-delivery' },
    {
        kind: 'unit-test',
        testFile: 'packages/tests/shared-server/rallar-system/communication/fast-message-delivery.test.ts',
        testName: 'from one room read, and is stored nowhere',
        because: 'The server writes the message to no store.'
    }
] as const satisfies readonly [AlmCarrierProof, ...AlmCarrierProof[]];

const RTC_RELAY_PUBLICATION_PROOF_TEST = 'packages/tests/shared/multicast/rtc-relay-publication-proof.test.ts';

/**
 * What a hop that holds no `subscribe` does with a granted frame. No lane run forces a frame through such a hop, so
 * this is what either RTC strategy shows of the forwarding half.
 */
const RELAY_WITHOUT_SUBSCRIBE_FORWARDS = {
    kind: 'unit-test',
    testFile: RTC_RELAY_PUBLICATION_PROOF_TEST,
    testName: 'forwards at a relay without subscribe, delivering nothing there, and the copy verifies at the next hop',
    because:
        'A hop that holds no `subscribe` forwards a granted frame to its next hop, where the copy verifies and is delivered, and delivers nothing to its own application; its admission is given the frame and its channel peer, not the strategy that sent it.'
} as const satisfies AlmCarrierProof;

/**
 * A frozen recipient whose `subscribe` was revoked after the freeze: the frozen audience lets it deliver, so its own
 * grant check is the only gate.
 */
const RELAY_REVOKED_AFTER_FREEZE_FORWARDS = {
    kind: 'unit-test',
    testFile: RTC_RELAY_PUBLICATION_PROOF_TEST,
    testName: 'forwards at a frozen recipient whose subscribe was revoked after the freeze, delivering nothing there',
    because:
        'The grant check alone keeps a session whose `subscribe` was revoked after the origin froze it into the audience from delivering: it forwards the granted frame to its next hop, where the copy verifies and is delivered, and delivers nothing to its own application.'
} as const satisfies AlmCarrierProof;

/** The RTC cell of a publication whose sender has not read its revoke: what either RTC strategy shows of it. */
const REVOKED_PUBLICATION_DROPPED_BY_A_HOP = {
    kind: 'stated',
    outcome: { kind: 'refused', by: 'receiver', of: 'frame', code: 'no-publish-grant' },
    proofs: [
        {
            kind: 'unit-test',
            testFile: RTC_RELAY_PUBLICATION_PROOF_TEST,
            testName: 'drops a frame its publisher signed before a revoke the relay has since observed',
            because:
                'A hop that has observed the revoke drops the frame `unauthorized: no-publish-grant` and forwards nothing.'
        },
        CACHED_AUTHORITY_REVOCATION_BOUND
    ]
} as const satisfies AlmCarrierMatrixCell;

const RTC_ROOM_SNAPSHOT_ADMISSION_TEST =
    'packages/tests/shared/multicast/room-authority/rtc-room-snapshot-admission.test.ts';
const AL_OUTBOUND_CONTROL_ADMISSION_TEST = 'packages/tests/shared/alm/al-outbound-control-admission.test.ts';

const BROWSER_LEFT_SENDER_ORIGIN_END_TEST = 'packages/tests/shared-web/messages/browser-left-sender-origin-end.test.ts';

/**
 * What either RTC strategy shows of a room send from a member that left (D1104). A page that read its own leave refuses
 * the send at its origin. A page that has not read it sends, and a receiver that has read it fences the copy: these
 * proofs show what the origin states of that fence.
 */
const LEFT_SENDER_REFUSED_AT_ITS_ORIGIN = {
    kind: 'stated',
    outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
    proofs: [
        { kind: 'lane-cell', scenarioKey: 'left-sender-own-refusal' },
        {
            kind: 'unit-test',
            testFile: BROWSER_LEFT_SENDER_ORIGIN_END_TEST,
            testName: 'once the page read its own leave: rejected unauthorized before anything goes out',
            because:
                'A page whose room cache holds its own member `left` refuses its own room send at the first admission, receipted or not: `rejected`, `unauthorized`, with no attempt, so neither strategy hands it to WS.'
        },
        {
            kind: 'unit-test',
            testFile: BROWSER_LEFT_SENDER_ORIGIN_END_TEST,
            testName: 'room send to WS under rtc-with-ws-fallback after RTC refuses it unsupported',
            because:
                'The exception: an exclusive send, a `local-checkpoint` send that asks for a sequence and a send on a granted topic are refused `unsupported` before the departure is read, so the fallback strategy hands them to WS.'
        },
        {
            kind: 'unit-test',
            testFile: BROWSER_LEFT_SENDER_ORIGIN_END_TEST,
            testName: 'room-scoped unicast under %s once the page read its own leave: rejected unauthorized',
            because:
                'A peer-addressed send that names the room is a room send too: the origin reads the same refusal before it plans the direct hop.'
        },
        {
            kind: 'unit-test',
            testFile: 'packages/tests/shared/multicast/compute-rtc-outbound-carrier-availability.test.ts',
            testName: 'refuses the own send of an origin whose room holds its own member left',
            because:
                'The origin\'s room authority refuses only its own send once its room holds its own member departed, on an exact overlay and in a carrier gap alike; another sender\'s copy is left to the room authority.'
        },
        {
            kind: 'unit-test',
            testFile: 'packages/tests/shared/multicast/compute-rtc-outbound-carrier-availability.test.ts',
            testName: 'refuses the own send of an origin whose own member in the room reads %s',
            because:
                'Each departed status refuses it, `left`, `removed` and `banned`; a departed row of another room does not.'
        },
        {
            kind: 'unit-test',
            testFile: RTC_ROOM_SNAPSHOT_ADMISSION_TEST,
            testName: 'fences a sender with no live session in a roster beyond its stamp',
            because:
                'A page that has not read its leave sends; a receiver whose roster is beyond the copy\'s stamp fences a sender with no live session in it.'
        },
        {
            kind: 'unit-test',
            testFile: RTC_ROOM_SNAPSHOT_ADMISSION_TEST,
            testName: 'plans a fenced refusal as membership-fenced with a NACK to the immediate hop',
            because: 'The receiver drops a fenced copy and NACKs its hop `membership-fenced`.'
        },
        {
            kind: 'unit-test',
            testFile: AL_OUTBOUND_CONTROL_ADMISSION_TEST,
            testName: 'states a peer membership-fenced NACK before any receipt row as rejected by that peer',
            because:
                'The origin of a unicast that holds no receipt row reads its addressee\'s `membership-fenced` NACK as a rejection by that peer.'
        },
        {
            kind: 'unit-test',
            testFile: AL_OUTBOUND_CONTROL_ADMISSION_TEST,
            testName: 'ends a receipt a hop refused for good',
            because:
                'Once a receipt row exists, the origin reads the same NACK as the end of the send\'s receipt, `receipt-exhausted` with cause `hop-refused`, and not as a rejection.'
        },
        {
            kind: 'unit-test',
            testFile: 'packages/tests/shared/multicast/rtc-terminal-nack-receipt-end.test.ts',
            testName:
                'ends the receipt hop-refused at the other recipient\'s ACK after one recipient fences the sender',
            because:
                'With several recipients the fence ends only its sender\'s part: the others\' confirmations are counted, and the receipt ends `receipt-exhausted` with cause `hop-refused`, naming every refusal, at the commit that leaves it owing nobody but recipients that refused.'
        },
        {
            kind: 'unit-test',
            testFile: AL_OUTBOUND_CONTROL_ADMISSION_TEST,
            testName: 'still refuses a membership-fenced NACK from a peer the send owes nothing',
            because:
                'A room send that asked no receipt owes no peer an answer: its origin refuses the NACK and states nothing.'
        },
        {
            kind: 'unit-test',
            testFile: AL_OUTBOUND_CONTROL_ADMISSION_TEST,
            testName:
                'still refuses a frozen recipient\'s membership-fenced NACK for a receiptless room send frozen to an audience',
            because:
                'The origin of a receiptless room send frozen to an audience refuses a frozen recipient\'s `membership-fenced` NACK and states nothing.'
        },
        {
            kind: 'unit-test',
            testFile: BROWSER_LEFT_SENDER_ORIGIN_END_TEST,
            testName: 'when every receiver fences it before the page read its leave',
            because:
                'A page that has not read its leave: a receiptless send every receiver fences stays `transport-accepted` past its deadline, and a receipted one ends its receipt `hop-refused`, which fails it under `rtc` and hands it to WS once under the fallback strategy, where the trusted server fences it as the `ws` cell shows.'
        }
    ]
} as const satisfies AlmCarrierMatrixCell;

const BROWSER_MESSAGE_AUDIENCES_TEST = 'packages/tests/shared-web/messages/browser-message-audiences.test.ts';
const BROWSER_RTC_PEER_SEND_TEST = 'packages/tests/shared-web/messages/browser-rtc-peer-send.test.ts';
const BROWSER_UNREACHABLE_LIST_TEST = 'packages/tests/shared-web/messages/browser-message-unreachable-list.test.ts';
const RTC_ROOM_UNICAST_DISPATCH_TEST = 'packages/tests/shared/multicast/rtc-room-unicast-dispatch.test.ts';
const WEB_RTC_OVERLAY_FROZEN_AUDIENCE_TEST = 'packages/tests/shared/multicast/web-rtc-overlay-frozen-audience.test.ts';
const RTC_PUBLICATION_SIGNING_TEST = 'packages/tests/shared/multicast/rtc-publication-signing.test.ts';
const BROWSER_MESSAGE_FALLBACK_IDENTITY_TEST =
    'packages/tests/shared-web/messages/browser-message-fallback-identity.test.ts';
const WS_CLIENT_RELAY_REJECTION_TEST = 'packages/tests/shared/services/ws-queue-box-client-relay-rejection.test.ts';

/** Why a row about a frame's proof of origin does not apply to `ws`. */
const WS_SEND_CARRIES_NO_PROOF =
    'A WS send carries no proof: the authenticated socket names its sender, and the server verifies only the proof a handed-over copy carries.';

/** The browser's refusal of a room send routed in another room, which every strategy throws before any carrier. */
const ROOM_SEND_NAMING_ANOTHER_ROOM_REFUSED_AT_THE_CALL = {
    kind: 'unit-test',
    testFile: BROWSER_MESSAGE_AUDIENCES_TEST,
    testName:
        'refuses a room send whose contextId names another room at the call on %s, before the connect and before either carrier',
    because:
        'A room send whose `contextId` is not its room id throws `context-room-mismatch` at `$.contextId`, connects nothing and admits on neither carrier.'
} as const satisfies AlmCarrierProof;

/** D82: no RTC receiver checks a frame's context against its room, so only the browser's own refusal stands there. */
const RTC_RECEIVER_CHECKS_NO_ROOM_CONTEXT = {
    kind: 'documented-limit',
    document: 'docs/rallar-api-reference.md',
    limit: 'a frame that did not pass this refusal is still delivered over RTC'
} as const satisfies AlmCarrierProof;

/** T2 (#939's leftovers, ruled limits on 2026-11-27): the origin judges only the receipt a send states. */
const T2_PROVIDER_DEFAULT_RECEIPT_NOT_JUDGED = {
    kind: 'documented-limit',
    document: 'docs/rallar-api-reference.md',
    limit: 'takes `receiver` from a carrier\'s QoS provider default is not judged'
} as const satisfies AlmCarrierProof;

const T2_PROVIDER_DEFAULT_RECEIPT_PIN = {
    kind: 'unit-test',
    testFile: RTC_PUBLICATION_SIGNING_TEST,
    testName: 'admits a granted unicast that states no receipt and takes receiver from its provider default under',
    because:
        'A unicast to a non-holder that states no receipt and takes `receiver` from its provider default is admitted on either leg, frozen to nobody, and acknowledged with zero recipients.'
} as const satisfies AlmCarrierProof;

/** T2: the origin judges grants, never subscriptions. */
const T2_UNSUBSCRIBED_HOLDER_ADMITTED = {
    kind: 'documented-limit',
    document: 'docs/rallar-api-reference.md',
    limit: 'a peer that holds `subscribe` but no active subscription is sent the frame'
} as const satisfies AlmCarrierProof;

const T2_UNSUBSCRIBED_HOLDER_PIN = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared/multicast/rtc-relay-not-subscribed.test.ts',
    testName: 'to a subscribe holder whose own subscription is pending: it delivers nothing and answers not-subscribed',
    because:
        'A unicast to a holder of `subscribe` whose subscription is pending is admitted on either leg and frozen to it; it delivers nothing and answers `not-subscribed`, and the receipt records it outside and runs out.'
} as const satisfies AlmCarrierProof;

const T2_UNSUBSCRIBED_HOLDER_FALLBACK_PIN = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
    testName:
        'to a subscribe holder with no active subscription runs out on RTC, hands over to WS and ends on the server',
    because:
        'At the facade the receipt that runs out hands the send to WS, and it ends `rejected` on the server\'s `unauthorized`, with `carrierFallback` `receipt-exhausted`; the test injects the exhaustion and the NACK.'
} as const satisfies AlmCarrierProof;

/** T2: under rtc alone the cached room decides. */
const T2_STALE_CACHE_REFUSES_UNDER_RTC = {
    kind: 'documented-limit',
    document: 'docs/rallar-api-reference.md',
    limit: 'Under `rtc` alone a cache older than the addressee\'s grant refuses a send the server would deliver'
} as const satisfies AlmCarrierProof;

/** R1: each browser session charges its own hop-ordered sends to their track's rate, whichever carrier it sends on. */
const ORDERED_TRACK_PAST_ITS_RATE = {
    kind: 'stated',
    outcome: { kind: 'refused', by: 'origin', reason: 'capacity' },
    proofs: [{ kind: 'lane-cell', scenarioKey: 'ordered-track-rate' }]
} as const satisfies AlmCarrierMatrixCell;

const BROWSER_TOPIC_POLICY_DISPATCH_TEST =
    'packages/tests/shared-web/messages/publication/browser-topic-policy-dispatch.test.ts';

/** A7 row 1: the page refuses a send on a server-declared granted topic whose sender holds no `publish`. */
const GRANTED_TOPIC_SEND_REFUSED_AT_THE_ORIGIN = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName:
        'row 1: refuses a lane send on a topic the server declares granted, as no-publish-grant from the cached room',
    because:
        'A members lane send on a topic the advertised policy declares granted, from a principal its cached room grants no `publish`, ends `rejected` `no-publish-grant` with no attempt and admits on neither carrier, whichever carrier it starts on.'
} as const satisfies AlmCarrierProof;

/** A7 row 2: the page refuses a live publication on a topic whose effective fanout is `outbox`. */
const LIVE_PUBLICATION_ON_OUTBOX_TOPIC_REFUSED_AT_THE_ORIGIN = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName: 'row 2: refuses a live publication on a topic whose server fanout is outbox',
    because:
        'A live publication on a topic the advertised policy fans out to `outbox` ends `rejected` `unsupported` with no attempt and admits on neither carrier, whichever carrier it starts on.'
} as const satisfies AlmCarrierProof;

/** A7 payload limit: a declared limit binds every carrier at the origin, and the WS-first strategy hands nothing over. */
const PAYLOAD_OVER_DECLARED_TOPIC_LIMIT_DISPATCH = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName: 'refuses a send over its topic\'s declared limit as oversized, on every carrier, with no hand-over',
    because:
        'A send whose payload is over the `maxPayloadBytes` of the declaration its topic and type meet ends `rejected` `oversized` with no attempt and admits on neither carrier, whichever carrier it starts on.'
} as const satisfies AlmCarrierProof;

/** A7 topic scope: a send that names no room on a room-scoped topic is refused at the origin, whatever its first leg. */
const ROOM_SCOPED_SEND_WITHOUT_ROOM_DISPATCH = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName:
        'refuses a send that names no room on a topic the server declares room-scoped, as unauthorized, on every carrier, with no hand-over',
    because:
        'A send whose targets name no room `GroupRef`, on a topic the advertised policy declares `scope: \'room\'`, ends `rejected` `unauthorized` with no attempt and admits on neither carrier, whichever carrier it starts on.'
} as const satisfies AlmCarrierProof;

/** A7 topic scope: the router answers the same send as the page does, before its room authorizer. */
const ROOM_SCOPED_SEND_WITHOUT_ROOM_INGRESS = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-ingress-refusal.test.ts',
    testName: 'refuses %s declared room-scoped as unauthorized, before the room authorizer, which would admit it',
    because:
        'A world send on an `app.` topic declared room-scoped, and a roomless unicast on a `room.` one, reach the router, which refuses each `unauthorized`, NACKs it so and delivers it to no one; a page of an older build meets the same answer after the send.'
} as const satisfies AlmCarrierProof;

/** D1425, D1522: a topic lets a fast message pass by its declaration or, without one, by its name, and the page asks the same rule. */
const FAST_MESSAGE_WITHOUT_PERMISSION_DISPATCH = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared-web/messages/browser-fast-message-send.test.ts',
    testName: 'is refused on a topic the server %s, and never falls back to a stored delivery',
    because:
        'A fast send on a topic the advertised policy names without `allowsFast`, or does not name and whose id does not start with `room.fast.` or `app.fast.`, ends `rejected` `unsupported`: nothing is written to the socket and nothing is stored in its place. The refusal is asked before the carrier is, so it is the same on each.'
} as const satisfies AlmCarrierProof;

/** D1425: the router answers the same send as the page does, before it reads the room. */
const FAST_MESSAGE_WITHOUT_PERMISSION_INGRESS = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared-server/rallar-system/communication/fast-message-delivery.test.ts',
    testName: 'is refused before the room is read when %s',
    because:
        'A fast message that reaches the router on a topic without the permission is refused `unsupported`, delivered to no one and stored nowhere.'
} as const satisfies AlmCarrierProof;

/** A7 payload limit: the WS server's own limit binds every carrier at the origin on a topic it carries and no declaration limits. */
const PAYLOAD_OVER_ROUTER_LIMIT_DISPATCH = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName:
        'refuses a send over the WS server\'s own limit on a topic that declares none, as oversized, on every carrier, with no hand-over',
    because:
        'A send on a topic the server carries that no declaration limits, with a payload over the `maxPayloadBytes` the server advertises, ends `rejected` `oversized` with no attempt and admits on neither carrier, whichever carrier it starts on. The lane cannot stage it, since its server\'s own limit is the page\'s own 64 KiB.'
} as const satisfies AlmCarrierProof;

/** A7 payload limit: the router refuses the same send by the limit it advertises, which the page reads. */
const PAYLOAD_OVER_ROUTER_LIMIT_INGRESS = {
    kind: 'unit-test',
    testFile: 'packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-policy.test.ts',
    testName:
        'refuses a payload over the router\'s own limit on an undeclared topic, and the advertised policy answers the same',
    because:
        'A send on a topic no declaration limits, with a payload over the router\'s own `maxPayloadBytes`, is NACKed `overloaded` at the WS ingress, and the shared rule over the policy the router advertises refuses the same send; a page of an older build meets that answer after the send.'
} as const satisfies AlmCarrierProof;

/** A7 row 5: the page refuses a WS leg on a topic the WS server does not carry, and an RTC leg carries it. */
const TOPIC_WS_DOES_NOT_CARRY_DISPATCH = {
    kind: 'unit-test',
    testFile: BROWSER_TOPIC_POLICY_DISPATCH_TEST,
    testName: 'row 5: refuses a WS leg on a topic the server does not carry, and an RTC leg carries it',
    because:
        'Under a policy without implicit topics, a send on an undeclared topic ends `rejected` `unsupported` with no attempt on a WS leg, and an RTC leg admits it; the dispatch can show no more of delivery than the RTC admission.'
} as const satisfies AlmCarrierProof;

/**
 * Each capability whose outcome differs by carrier on purpose, or that a single carrier proves, and what proves each
 * cell. A scenario a cell names runs over exactly the carriers that name it: it takes them from here
 * (`resolveAlmCarrierMatrixCellCarriers`).
 */
export const ALM_CARRIER_MATRIX = {
    'exclusive-claim': {
        statement: 'An exclusive send claims its resource, and one arbiter decides: the WS server\'s admission store.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'claim-first-wins' },
                    { kind: 'lane-cell', scenarioKey: 'claim-expires-reclaims' }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'claim-refused-on-rtc' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'routing' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'claim-first-wins' }]
            }
        }
    },
    'world-broadcast': {
        statement: 'A broadcast to the sender\'s authenticated scope reaches beyond a room, and the mesh is per room.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'world-routing' }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'world-routing' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'routing' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'world-routing' }]
            }
        }
    },
    'all-broadcast': {
        statement: 'A broadcast to every scope is the server\'s alone: no browser send names it on any carrier.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.scope', code: 'invalid-scope' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_MESSAGE_AUDIENCES_TEST,
                        testName: 'names the three scopes a browser WS send may take',
                        because:
                            'A browser WS send names room, world or principal; `all` throws `invalid-scope` at `$.scope` and enqueues nothing.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/services/ws-queue-box-server-ingress.test.ts',
                        testName: 'refuses %s from a client as %s and admits nothing',
                        because:
                            'The server refuses a client frame that names `all` as `unauthorized` and admits nothing.'
                    }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.scope', code: 'invalid-scope' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_MESSAGE_AUDIENCES_TEST,
                        testName: 'an rtc-strategy send with an invalid scope produces no RTC admission',
                        because: 'An rtc-strategy send that names `all` throws and produces no RTC admission.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: WEB_RTC_OVERLAY_FROZEN_AUDIENCE_TEST,
                        testName: 'refuses a %s broadcast that names no room as unsupported, sending nothing',
                        because:
                            'An `all` broadcast that reaches the RTC origin is refused `unsupported` and sends nothing.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.scope', code: 'invalid-scope' },
                proofs: [{
                    kind: 'unit-test',
                    testFile: BROWSER_MESSAGE_AUDIENCES_TEST,
                    testName: 'a %s send with an invalid scope produces no admission on either carrier',
                    because: 'A fallback-strategy send that names `all` throws and admits on neither carrier.'
                }]
            }
        }
    },
    'room-send-naming-another-room': {
        statement:
            'A room send whose `contextId` is not its room id is refused at the call on every strategy; a modified client\'s frame is refused `unauthorized` by the WS server and is not checked by an RTC receiver.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.contextId', code: 'context-room-mismatch' },
                proofs: [
                    ROOM_SEND_NAMING_ANOTHER_ROOM_REFUSED_AT_THE_CALL,
                    {
                        kind: 'unit-test',
                        testFile:
                            'packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-room-route-context.test.ts',
                        testName: 'refuses a %s whose route names another room than its groupRef as unauthorized',
                        because:
                            'The WS server refuses a client frame whose `route.contextId` names another room than its `groupRef` as `unauthorized`, whatever its audience.'
                    }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.contextId', code: 'context-room-mismatch' },
                proofs: [ROOM_SEND_NAMING_ANOTHER_ROOM_REFUSED_AT_THE_CALL, RTC_RECEIVER_CHECKS_NO_ROOM_CONTEXT]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.contextId', code: 'context-room-mismatch' },
                proofs: [ROOM_SEND_NAMING_ANOTHER_ROOM_REFUSED_AT_THE_CALL, RTC_RECEIVER_CHECKS_NO_ROOM_CONTEXT]
            }
        }
    },
    'server-peer-unicast': {
        statement:
            'A unicast to the server peer travels WS, the one carrier the server has: the fallback strategy routes it there, in a room or out of one and whatever its scope (`world` or `principal` too), under the checks `ws` applies, and `rtc`, which never leaves RTC, refuses it at the call.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'server-command' }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.peerId', code: 'unsupported' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'server-command-refused-at-call' },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'refuses a send to the server on rtc',
                        because:
                            'The send is admitted on neither carrier: the test reads both carriers\' admissions empty, and the refusal\'s message, which tells it from the product\'s other `$.peerId` refusals.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'routing' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'server-command' },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'sends it over WS alone on %s and ends on the server',
                        because:
                            'The send is admitted once, on WS, with no RTC admission and no RTC attempt, and its handle ends on the server\'s own receipt as a `ws` send to the server does.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'sends it over WS on %s from %s, with no room on the unicast',
                        because:
                            'A send from a page in no room, and a `world` send, are admitted once, on WS, as `ws` admits them: the RTC peer path\'s room and scope refusals do not reach a send to the server (ruled 2026-12-09).'
                    }
                ]
            }
        }
    },
    'peer-unicast': {
        statement: 'A unicast to a room member the origin reaches ends on the addressee\'s own receipt.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ws-unicast-receipt' }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ws-unicast-receipt' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ws-unicast-receipt' }]
            }
        }
    },
    'peer-unicast-to-unready-addressee': {
        statement:
            'A members-channel unicast whose addressee is missing from the origin\'s non-empty set of ready RTC peers has no RTC route and is never relayed.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: 'The WS server routes every unicast: the origin holds no ready set to miss the addressee from.'
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'undelivered', failure: { kind: 'unroutable', reason: 'no-route' } },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: RTC_ROOM_UNICAST_DISPATCH_TEST,
                        testName: 'refuses it at admission as unroutable no-route when the addressee is missing',
                        because:
                            'The origin refuses it at admission as `unroutable`/`no-route` and sends the addressee nothing.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'ends failed when the addressee has no route',
                        because: 'On rtc alone the handle ends `failed` with `unroutable`/`no-route` and no WS leg.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'admission', reason: 'no-route' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: RTC_ROOM_UNICAST_DISPATCH_TEST,
                        testName: 'refuses it at admission as unroutable no-route when the addressee is missing',
                        because: 'The RTC origin answers the admission `unroutable`/`no-route`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'falls back at admission when the addressee is missing from a non-empty ready set',
                        because:
                            'The `no-route` verdict moves the same envelope to WS at admission, with no hand-over, and it ends on the WS receipt.'
                    }
                ]
            }
        }
    },
    'peer-unicast-off-overlay-next-hop': {
        statement:
            'A members-channel unicast whose addressee is ready but is not the origin\'s overlay next hop is never relayed over RTC: every attempt settles `not-ready`.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: 'The WS server routes every unicast: no overlay edge decides it.'
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'undelivered', failure: { kind: 'expired' } },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: RTC_ROOM_UNICAST_DISPATCH_TEST,
                        testName:
                            'settles every attempt not-ready when the addressee is directly ready but not the overlay next hop',
                        because: 'Every attempt settles `not-ready` and nothing is sent to the addressee.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'keeps the message on RTC through any run of not-ready attempts',
                        because: 'On rtc alone a run of `not-ready` attempts hands nothing over and fails no handle.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'ends expired at its deadline when every attempt settled not-ready',
                        because: 'On rtc alone the kept unicast reads `expired` at its deadline, and no WS leg starts.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'after-admission', reason: 'not-ready' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'unicast-fallback' },
                    {
                        kind: 'unit-test',
                        testFile: RTC_ROOM_UNICAST_DISPATCH_TEST,
                        testName:
                            'settles every attempt not-ready when the addressee is directly ready but not the overlay next hop',
                        because:
                            'An addressee that is ready but not the overlay next hop settles every attempt `not-ready`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_RTC_PEER_SEND_TEST,
                        testName: 'hands the leg to WS after the not-ready bound',
                        because:
                            'The third `not-ready` attempt hands the same envelope to WS, and it ends on the WS receipt.'
                    }
                ]
            }
        }
    },
    'granted-receiver-unicast-to-non-subscriber': {
        statement:
            'A granted `receiver` unicast to a session that holds no `subscribe` on its topic, to a holder its room does not admit, or to its own sender, is refused `unauthorized`: by the WS server from its live audience, and over RTC by the origin from its cached snapshot, unless a fallback carrier takes it and the WS server decides.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'trusted-server', reason: 'unauthorized' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/services/ws-queue-box-server-addressed-receipts.test.ts',
                        testName:
                            'refuses a room unicast to a session outside the admitted audience before admission, with a NACK',
                        because:
                            'The WS server refuses a room unicast to a session outside the audience its room admitted `unauthorized` before admission, with a NACK.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/services/ws-queue-box-server-addressed-receipts.test.ts',
                        testName: 'refuses a room unicast to its own sender before admission, with a NACK',
                        because:
                            'It refuses a room unicast to its own sender the same way, though that audience holds it.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: WS_CLIENT_RELAY_REJECTION_TEST,
                        testName:
                            'states the server refusing a room unicast to a non-member before admission; the receipted handle reads rejected (C3)',
                        because:
                            'The origin states that NACK as the trusted server\'s rejection: the receipted handle reads `rejected`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile:
                            'packages/tests/shared-server/rallar-system/websocket/room-publication/compute-room-publication-admission.test.ts',
                        testName: 'the audience holds only subscribe-granted principals',
                        because:
                            'On a granted topic the audience the room admits holds only the live sessions of principals granted `subscribe`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile:
                            'packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-granted-topic.test.ts',
                        testName: 'a room unicast to an unsubscribed session is NACKed unauthorized',
                        because:
                            'It refuses a room unicast to a holder of `subscribe` with no live subscription the same way: the live audience holds only subscribed sessions.'
                    }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: RTC_PUBLICATION_SIGNING_TEST,
                        testName:
                            'as unauthorized on a leg with no fallback carrier: nothing sent, nothing stored, no receipt',
                        because:
                            'With no fallback carrier the origin refuses it `unauthorized` from its cached snapshot, a non-holder, its own session holding `subscribe` and a holder whose session or member row its room does not admit alike, and sends, stores and receipts nothing.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                        testName: 'under rtc settles rejected refused/unauthorized, with no WS leg',
                        because:
                            'On rtc alone the handle ends `rejected` `unauthorized`, with no attempt and no WS leg; the cached room alone decides, so a stale one refuses a send the server would deliver.'
                    },
                    T2_PROVIDER_DEFAULT_RECEIPT_NOT_JUDGED,
                    T2_PROVIDER_DEFAULT_RECEIPT_PIN,
                    T2_UNSUBSCRIBED_HOLDER_ADMITTED,
                    T2_UNSUBSCRIBED_HOLDER_PIN,
                    T2_STALE_CACHE_REFUSES_UNDER_RTC
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'admission', reason: 'no-route' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: RTC_PUBLICATION_SIGNING_TEST,
                        testName:
                            'unroutable no-route on a leg with a fallback carrier, naming the unicast its sender gave',
                        because:
                            'With a fallback carrier the origin answers `unroutable`/`no-route` with the unicast its sender gave, and sends, stores and receipts nothing.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                        testName:
                            'under rtc-with-ws-fallback moves the unicast to WS at admission and ends on the server',
                        because:
                            'The `no-route` verdict moves the unicast to WS at admission, with no hand-over, and it ends `rejected` on the WS server\'s `unauthorized`; the test injects that NACK, which the `ws` cell shows the server answers.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                        testName: 'ends acknowledged on WS when the server delivers it',
                        because:
                            'When the origin\'s cached snapshot was stale and the server\'s live audience holds the addressee, it ends on the WS receipt.'
                    },
                    T2_PROVIDER_DEFAULT_RECEIPT_NOT_JUDGED,
                    T2_PROVIDER_DEFAULT_RECEIPT_PIN,
                    T2_UNSUBSCRIBED_HOLDER_ADMITTED,
                    T2_UNSUBSCRIBED_HOLDER_PIN,
                    T2_UNSUBSCRIBED_HOLDER_FALLBACK_PIN
                ]
            }
        }
    },
    'receipted-list-naming-nobody-there': {
        statement:
            'A room send that asks a `receiver` receipt of the sessions it lists, none of which is in the room (its sender, absent and skipped sessions count as none), is refused `unauthorized`: by the WS server from its live room, and over RTC by the origin from its cached snapshot, unless a fallback carrier takes it and the WS server decides.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'trusted-server', reason: 'unauthorized' },
                proofs: [{
                    kind: 'unit-test',
                    testFile: BROWSER_UNREACHABLE_LIST_TEST,
                    testName: 'on ws ends rejected on the server\'s unauthorized after one attempt',
                    because:
                        'The WS server refuses the list `unauthorized` before admission, with a NACK, and the handle ends `rejected` after one attempt.'
                }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
                proofs: [{
                    kind: 'unit-test',
                    testFile: BROWSER_UNREACHABLE_LIST_TEST,
                    testName: 'on rtc ends rejected refused/unauthorized with no attempt, and nothing stored or sent',
                    because:
                        'With no fallback carrier the origin refuses the list from its cached snapshot, and stores and sends nothing; a stale one refuses a send the server would deliver.'
                }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'admission', reason: 'no-route' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_UNREACHABLE_LIST_TEST,
                        testName:
                            'on rtc-with-ws-fallback hands the list it stated to WS and ends on the server\'s unauthorized',
                        because:
                            'The origin answers `unroutable`/`no-route` with the list its sender gave, and the send ends `rejected` on the WS server\'s `unauthorized`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_UNREACHABLE_LIST_TEST,
                        testName:
                            'on rtc-with-ws-fallback still reaches a listed session the page does not know yet, and ends acknowledged over WS',
                        because:
                            'When the origin\'s cached snapshot was stale and the server\'s live room holds a listed session, the send ends on the WS receipt.'
                    }
                ]
            }
        }
    },
    'ordered-gap-repair': {
        statement: 'A gap inside the repair window is repaired by the hop that orders the track.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'ordering-gap-repair' },
                    { kind: 'lane-cell', scenarioKey: 'server-ordered-gap-repair' },
                    { kind: 'lane-cell', scenarioKey: 'seeded-loss-unreceipted-stream' }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ordering-gap-repair' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ordering-gap-repair' }]
            }
        }
    },
    'repair-budget-exhausted': {
        statement: 'A gap whose requester has spent its repair budget ends the message it asks for.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'undelivered', failure: { kind: 'skipped', reason: 'repair-exhausted' } },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/alm/outbound-repair-lost-frame.test.ts',
                        testName: 'a written ack-none send carries no marker until its requester\'s budget runs out',
                        because:
                            'A WS sender settles `skipped`/`repair-exhausted` and ends the message at the server\'s request past its budget.'
                    },
                    { kind: 'lane-cell', scenarioKey: 'repair-exhausted' }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'undelivered', failure: { kind: 'skipped', reason: 'repair-exhausted' } },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'repair-exhausted' },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/multicast/rtc-two-route-repair-charge.test.ts',
                        testName:
                            'settles the member\'s fifth request skipped as exhausted after four requests on both routes spent the budget of four',
                        because:
                            'A receiver reported both directly and through a relay is charged once per request, so its fifth request is the first past the default budget.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'after-admission', reason: 'not-ready' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/handed-over-send-held-on-ws.test.ts',
                        testName: 'it reads submitted until its deadline and expired after it',
                        because:
                            'The handed-over copy, held on WS too, reads `submitted` to its deadline, then `expired`.'
                    },
                    { kind: 'lane-cell', scenarioKey: 'repair-exhausted' }
                ]
            }
        }
    },
    'room-audience-over-frame-limit': {
        statement:
            'A room send to more than 256 recipient sessions does not fit an RTC frame, which carries its frozen audience.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-server/rallar-system/rallar-server-ws-router.test.ts',
                        testName: 'room broadcast to a room larger than the wire collection limit',
                        because:
                            'The server delivers an outbox-fanned room broadcast to a room of 300 sessions, and no copy lists its audience.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'apps/api-v1/test/services/ws-room-granted-delivery.test.ts',
                        testName:
                            'a granted publication reaches each of 257 subscribed sessions once, with no audience on the wire',
                        because:
                            'The server delivers a granted publication to each of 257 subscribed sessions once, and no copy lists its audience: each session\'s subscription generation is kept on the stored row beside the message, not in the frame.'
                    },
                    {
                        kind: 'documented-limit',
                        document: 'packages/shared/alm/receipt-record/README.md',
                        limit: 'A send to more than 256 recipients is admitted and gets no receipt'
                    }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: WEB_RTC_OVERLAY_FROZEN_AUDIENCE_TEST,
                        testName: 'send to a room of 300 sessions as unsupported, naming the bound and sending nothing',
                        because:
                            'The lane cannot stage a room this large: the origin refuses a room send to 299 recipients as `unsupported` and sends nothing.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: RTC_PUBLICATION_SIGNING_TEST,
                        testName: 'whose narrowed audience passes the RTC room limit as unsupported before it signs',
                        because: 'The origin refuses a granted audience over the limit before it signs.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/multicast/publication/rtc-signed-publication-carrier.test.ts',
                        testName:
                            'refuses a granted leg whose frozen audience passes the RTC room limit as unsupported',
                        because: 'The carrier refuses a granted leg whose frozen audience passes the room limit.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_MESSAGE_FALLBACK_IDENTITY_TEST,
                        testName: 'whose RTC room exceeds the wire audience bound',
                        because:
                            'On rtc alone the handle ends `rejected`, the refusal its reason, and no WS leg starts.'
                    }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'admission', reason: 'unsupported' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: BROWSER_MESSAGE_FALLBACK_IDENTITY_TEST,
                        testName: 'whose RTC room exceeds the wire audience bound',
                        because: 'A room send over the limit moves to WS, the refused RTC leg its evidence row.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: RTC_PUBLICATION_SIGNING_TEST,
                        testName: 'whose narrowed audience passes the RTC room limit as unsupported before it signs',
                        because: 'The refusal is a verdict the strategy hands over, with the targets its sender gave.'
                    }
                ]
            }
        }
    },
    'relay-payload-confidentiality': {
        statement:
            'A relay that holds no `subscribe` forwards a granted publication over RTC and can read its payload, and it delivers nothing to its own application.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: 'The trusted server is the only hop: a topic that needs subscriber-only bytes stays on ws.'
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    RELAY_READABLE_PAYLOAD,
                    {
                        kind: 'lane-cell',
                        scenarioKey: 'granted-rtc-relay-only',
                        because:
                            'The subscriber receives the publication over RTC, and the session that holds `publish` alone delivers nothing to its application. The run does not force the frame through that session, so it does not show it forwarding.'
                    },
                    RELAY_WITHOUT_SUBSCRIBE_FORWARDS,
                    RELAY_REVOKED_AFTER_FREEZE_FORWARDS
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    RELAY_READABLE_PAYLOAD,
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                        testName: 'an ack: none room send under %s is admitted on RTC carrying its origin\'s proof',
                        because:
                            'Under the fallback strategy an `ack: none` granted room publication is admitted on RTC and carries its origin\'s proof, as under the `rtc` strategy.'
                    },
                    RELAY_WITHOUT_SUBSCRIBE_FORWARDS,
                    RELAY_REVOKED_AFTER_FREEZE_FORWARDS
                ]
            }
        }
    },
    'revoked-publish-known-to-sender': {
        statement:
            'A granted publication whose sender has read the revoke of its own `publish` grant is refused by the sender\'s page before any carrier takes it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [{
                    kind: 'unit-test',
                    testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                    testName:
                        'a send without a cached publish grant settles rejected with refused/no-publish-grant before any leg',
                    because:
                        'A send whose cached snapshot grants no `publish` ends `rejected` before any leg, `sendWs` included.'
                }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'granted-rtc-revoked-publisher' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'granted-rtc-revoked-publisher' }]
            }
        }
    },
    'revoked-publish-unknown-to-sender': {
        statement:
            'A granted publication whose sender has not read the revoke of its `publish` grant is refused by the first authority that has: the WS server, or over RTC a page the frame reaches.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'trusted-server', reason: 'no-publish-grant' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'apps/api-v1/test/services/ws-room-granted-delivery.test.ts',
                        testName:
                            'each of socket admission, pending replay, inbox dispatch and route refuses a publication without a grant',
                        because:
                            'The server re-reads the grant at socket admission, pending replay, inbox dispatch and route, and answers the NACK at all but inbox dispatch.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: WS_CLIENT_RELAY_REJECTION_TEST,
                        testName: 'a no-publish-grant NACK after the admitted receipt settles relay-rejected',
                        because:
                            'The origin reads the server\'s `no-publish-grant` NACK as a rejection by the trusted server.'
                    }
                ]
            },
            rtc: REVOKED_PUBLICATION_DROPPED_BY_A_HOP,
            'rtc-with-ws-fallback': {
                ...REVOKED_PUBLICATION_DROPPED_BY_A_HOP,
                proofs: [
                    ...REVOKED_PUBLICATION_DROPPED_BY_A_HOP.proofs,
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/browser-granted-channel.test.ts',
                        testName:
                            'a receipted publication under rtc-with-ws-fallback whose sender has not read its revoke runs out on RTC, hands over to WS and ends on the server\'s no-publish-grant',
                        because:
                            'A receipt that runs out with every recipient unconfirmed, as it does when each hop drops the frame unanswered, hands the send to WS as `receipt-exhausted`; the page still reads its `publish`, so WS admits it, and the server\'s `no-publish-grant` refusal ends it `rejected` by the trusted server. The cell\'s outcome is the frame\'s, which a hop refuses; the receipted handle\'s own end, after the hand-over, is that `rejected`, its failure `relay-rejected` by the trusted server.'
                    }
                ]
            }
        }
    },
    'frame-without-proof': {
        statement:
            'A room frame, granted or not, that carries no proof of its origin is refused by each page it reaches.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: WS_SEND_CARRIES_NO_PROOF
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'frame', code: 'missing-proof' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'granted-rtc-missing-proof' },
                    { kind: 'lane-cell', scenarioKey: 'room-rtc-missing-proof' }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'frame', code: 'missing-proof' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'room-rtc-missing-proof' }, {
                    kind: 'unit-test',
                    testFile: RTC_RELAY_PUBLICATION_PROOF_TEST,
                    testName: 'drops a frame without a proof at the first hop',
                    because:
                        'A hop drops a granted frame without a proof `unauthorized: missing-proof` and forwards nothing; its admission is given the frame and its channel peer, not the strategy that sent it.'
                }]
            }
        }
    },
    'frame-with-forged-sender': {
        statement:
            'A room frame, granted or not, rewritten to name another member as its sender, under that member\'s registered key id, is refused by each page it reaches.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: WS_SEND_CARRIES_NO_PROOF
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'frame', code: 'invalid-signature' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'granted-rtc-forged-sender' },
                    { kind: 'lane-cell', scenarioKey: 'room-rtc-forged-sender' }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'frame', code: 'invalid-signature' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'room-rtc-forged-sender' },
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared/al-contracts/publication-proof/al-publication-proof.test.ts',
                        testName: 'refuses a frame signed by another key as invalid-signature',
                        because:
                            'A frame verified under another key than the one that signed it fails as `invalid-signature`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile:
                            'packages/tests/shared/multicast/publication/compute-rtc-publication-admission.test.ts',
                        testName: 'refuses %s as %s',
                        because:
                            'A page refuses a frame whose proof its verifier did not verify with the code `invalid-signature`.'
                    },
                    {
                        kind: 'unit-test',
                        testFile: RTC_RELAY_PUBLICATION_PROOF_TEST,
                        testName:
                            'drops a frame forged to another member under that member\'s registered key id as invalid-signature, never forwarding it',
                        because:
                            'A hop that finds the named member\'s key drops the frame `unauthorized: invalid-signature` and forwards nothing; its admission is given the frame and its channel peer, not the strategy that sent it.'
                    }
                ]
            }
        }
    },
    'forged-ordered-sequence': {
        statement:
            'An ordered room send whose sequence a member\'s unsigned forged copy under the origin\'s id took first (D759) is still delivered in order: the recipient refuses the forged copy for its missing proof, so its track enters at the origin\'s own copy.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: WS_SEND_CARRIES_NO_PROOF
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'room-rtc-forged-ordered-sequence' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'room-rtc-forged-ordered-sequence' }]
            }
        }
    },
    'receipt-without-proof': {
        statement:
            'A receipt that reaches its origin over RTC without its recipient\'s proof is refused there and confirms no recipient.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because:
                    'On WS the trusted server relays each receipt and names its sender; only RTC receipts carry a signature.'
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'receipt', code: 'missing-proof' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'unsigned-ack-refused' },
                    { kind: 'lane-cell', scenarioKey: 'forged-recipient-ack' }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'receiver', of: 'receipt', code: 'missing-proof' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'unsigned-ack-refused' }]
            }
        }
    },
    reply: {
        statement: 'A reply to a request travels WS, whichever carrier the request arrived on.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'reply-correlated' },
                    { kind: 'lane-cell', scenarioKey: 'reply-timeout-late' },
                    { kind: 'lane-cell', scenarioKey: 'reply-first-wins' }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [
                    {
                        kind: 'unit-test',
                        testFile: 'packages/tests/shared-web/messages/reply/browser-message-reply-inbox.test.ts',
                        testName: 'subscribes the WS inbox once as message-replies at order 15',
                        because: 'The reply inbox subscribes the WS inbox alone, so only a reply over WS is matched.'
                    },
                    { kind: 'lane-cell', scenarioKey: 'reply-correlated' }
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'reply-correlated' }]
            }
        }
    },
    'reply-wait-on-topic-ws-cannot-carry': {
        statement: 'A request on a topic WS cannot carry has no reply: its reply wait is refused at the call.',
        cells: {
            ws: {
                kind: 'not-applicable',
                because: 'The send itself is refused at the call, `$.topicId`: the strategy validates the WS topic.'
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'call', path: '$.topicId', code: 'invalid-ws-user-topic' },
                proofs: [{
                    kind: 'unit-test',
                    testFile: 'packages/tests/shared-web/messages/browser-rallar-delivery-registry.test.ts',
                    testName:
                        'refuses a reply wait on a request whose topic WS cannot carry, at the call, with the issue its reply would be refused with',
                    because:
                        'The wait resolves `unanswerable` with the issue the responder\'s `reply()` is refused with, and arms no timer.'
                }, {
                    kind: 'unit-test',
                    testFile: 'packages/tests/shared-web/messages/reply/validate-browser-reply-route.test.ts',
                    testName: 'names a topic the platform reserves on WS',
                    because:
                        'A topic the platform reserves on WS reads `reserved-ws-topic` at the same path, in place of `invalid-ws-user-topic`.'
                }]
            },
            'rtc-with-ws-fallback': {
                kind: 'not-applicable',
                because: 'The send itself is refused at the call, `$.topicId`: the strategy validates the WS topic.'
            }
        }
    },
    'left-sender-send': {
        statement:
            'A room send from a member that left is refused: over WS by the server, and over RTC by its own origin once its page read its leave. A page that has not read its leave sends, the first receiver that has read it fences the copy, and what the origin states of that fence depends on what the send is owed.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'trusted-server', reason: 'membership-fenced' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'fenced-rejection' }]
            },
            rtc: LEFT_SENDER_REFUSED_AT_ITS_ORIGIN,
            'rtc-with-ws-fallback': LEFT_SENDER_REFUSED_AT_ITS_ORIGIN
        }
    },
    'resync-recovery-owner': {
        statement:
            'A gap past the repair window is refused where the track is ordered; a receiver that orders it tells its recovery owner, and one the WS server orders it for never sees the send, so its owner is told nothing.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'trusted-server', reason: 'resync-required' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'ordering-resync' },
                    {
                        kind: 'unit-test',
                        testFile: WS_CLIENT_RELAY_REJECTION_TEST,
                        testName: 'states the trusted server rejection of the gapped send with ack $ack',
                        because:
                            'The origin states the gapped send rejected by the trusted server, `resync-required`; without a receipt its handle stays `transport-accepted`.'
                    }
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'peer', reason: 'resync-required' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ordering-resync' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'peer', reason: 'resync-required' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'ordering-resync' }]
            }
        }
    },
    'snapshot-floor-catch-up': {
        statement: 'A send floored one snapshot past its sender\'s is delivered once the roster moves.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'fenced-catch-up' }]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'fenced-catch-up' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'fenced-catch-up' }]
            }
        }
    },
    'ordered-track-past-its-rate': {
        statement:
            'A hop-ordered track past its rate is refused at the call: the session that sends it ends the send `rejected`, limit `ordered-track-rate`, before any carrier attempt, so no carrier, WS included, carries it.',
        cells: {
            ws: ORDERED_TRACK_PAST_ITS_RATE,
            rtc: ORDERED_TRACK_PAST_ITS_RATE,
            'rtc-with-ws-fallback': ORDERED_TRACK_PAST_ITS_RATE
        }
    },
    'granted-topic-send-without-grant-row': {
        statement:
            'A member\'s send on a topic the WS server declares granted, which no channel of its page declares granted and whose sender holds no `publish`, is refused by the sender\'s page before any carrier takes it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'granted-topic-send-without-grant' },
                    GRANTED_TOPIC_SEND_REFUSED_AT_THE_ORIGIN
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'granted-topic-send-without-grant' },
                    GRANTED_TOPIC_SEND_REFUSED_AT_THE_ORIGIN
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'no-publish-grant' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'granted-topic-send-without-grant' },
                    GRANTED_TOPIC_SEND_REFUSED_AT_THE_ORIGIN
                ]
            }
        }
    },
    'live-publication-on-outbox-topic': {
        statement:
            'A live publication on a topic whose fanout on the WS server is `outbox` is refused by the sender\'s page before any carrier takes it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'live-publication-on-outbox-topic' },
                    LIVE_PUBLICATION_ON_OUTBOX_TOPIC_REFUSED_AT_THE_ORIGIN
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'live-publication-on-outbox-topic' },
                    LIVE_PUBLICATION_ON_OUTBOX_TOPIC_REFUSED_AT_THE_ORIGIN
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'live-publication-on-outbox-topic' },
                    LIVE_PUBLICATION_ON_OUTBOX_TOPIC_REFUSED_AT_THE_ORIGIN
                ]
            }
        }
    },
    'payload-over-declared-topic-limit': {
        statement:
            'A send whose payload is over the `maxPayloadBytes` its topic\'s declaration states is refused by the sender\'s page before any carrier takes it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'payload-over-declared-topic-limit' },
                    PAYLOAD_OVER_DECLARED_TOPIC_LIMIT_DISPATCH
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'payload-over-declared-topic-limit' },
                    PAYLOAD_OVER_DECLARED_TOPIC_LIMIT_DISPATCH
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'payload-over-declared-topic-limit' },
                    PAYLOAD_OVER_DECLARED_TOPIC_LIMIT_DISPATCH
                ]
            }
        }
    },
    'room-scoped-send-without-room': {
        statement:
            'A send whose targets name no room `GroupRef`, on a topic the server declares `scope: \'room\'`, is refused by the sender\'s page before any carrier takes it, as the router refuses it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'room-scoped-send-without-room' },
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_DISPATCH,
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_INGRESS
                ]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'room-scoped-send-without-room' },
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_DISPATCH,
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_INGRESS
                ]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unauthorized' },
                proofs: [
                    { kind: 'lane-cell', scenarioKey: 'room-scoped-send-without-room' },
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_DISPATCH,
                    ROOM_SCOPED_SEND_WITHOUT_ROOM_INGRESS
                ]
            }
        }
    },
    'payload-over-router-limit': {
        statement:
            'A send over the WS server\'s own payload limit, on a topic the server carries that no declaration limits, is refused by the sender\'s page before any carrier takes it.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [PAYLOAD_OVER_ROUTER_LIMIT_DISPATCH, PAYLOAD_OVER_ROUTER_LIMIT_INGRESS]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [PAYLOAD_OVER_ROUTER_LIMIT_DISPATCH, PAYLOAD_OVER_ROUTER_LIMIT_INGRESS]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'oversized' },
                proofs: [PAYLOAD_OVER_ROUTER_LIMIT_DISPATCH, PAYLOAD_OVER_ROUTER_LIMIT_INGRESS]
            }
        }
    },
    'topic-ws-does-not-carry': {
        statement:
            'A send on a topic the WS server does not carry is a peer-only send: the sender\'s page refuses a WS leg before WS takes it, and RTC carries it; a hand-over to WS ends it refused at the origin.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [TOPIC_WS_DOES_NOT_CARRY_DISPATCH]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [TOPIC_WS_DOES_NOT_CARRY_DISPATCH]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: [{
                    ...TOPIC_WS_DOES_NOT_CARRY_DISPATCH,
                    because:
                        'The send starts on RTC, which admits it; a leg handed to WS is a WS leg, which the same test shows refused `unsupported` with no attempt. The lane cannot stage the topic: its server allows implicit topics.'
                }]
            }
        }
    },
    'fast-message': {
        statement:
            'A fast message (`reliability: \'fast\'`) on a topic whose server lets one pass goes over WS alone, once and stored nowhere: the server passes it on to the live members of the room it names.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'delivered' },
                proofs: FAST_MESSAGE_PASSED_ON_BY_SERVER
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [{ kind: 'lane-cell', scenarioKey: 'fast-delivery' }]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'handed-to-ws', at: 'routing' },
                proofs: FAST_MESSAGE_PASSED_ON_BY_SERVER
            }
        }
    },
    'fast-message-on-topic-without-permission': {
        statement:
            'A fast message on a topic that lets none pass, neither by its declaration (`allowsFast`) nor by its name (`room.fast.`, `app.fast.`), is refused by the sender\'s page before any carrier takes it, as the router refuses it, and is not stored in its place.',
        cells: {
            ws: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [FAST_MESSAGE_WITHOUT_PERMISSION_DISPATCH, FAST_MESSAGE_WITHOUT_PERMISSION_INGRESS]
            },
            rtc: {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [FAST_MESSAGE_WITHOUT_PERMISSION_DISPATCH, FAST_MESSAGE_WITHOUT_PERMISSION_INGRESS]
            },
            'rtc-with-ws-fallback': {
                kind: 'stated',
                outcome: { kind: 'refused', by: 'origin', reason: 'unsupported' },
                proofs: [FAST_MESSAGE_WITHOUT_PERMISSION_DISPATCH, FAST_MESSAGE_WITHOUT_PERMISSION_INGRESS]
            }
        }
    }
} as const satisfies AlmCarrierMatrix;
