import {
    describe,
    expect,
    it
} from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import {
    NON_EXPIRING_SEND_TIMEOUT_MS,
    RESPONSE_MARGIN_MS
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_ROLES, type AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { CreateAlmConformanceRecipesInput } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toConnectCommand } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-session-commands.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { readAlmReceiptRolesEntries } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-receipt-role-identity.ts';
import type {
    RallarBlackBoxTestAssertCommand,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesReceivedCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRtcConnectCommand,
    RallarBlackBoxTestWaitCommand,
    RallarBlackBoxTestWaitMatch
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { AL_CONTROL_ACK_TYPE_ID, AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { validateRallarWsUserTopicId } from '@shared/api/rallar-validation.ts';
import { RALLAR_CRDT_ROOM_TOPIC_ID, RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/crdt-types.ts';

import { CONFORMANCE_BARRIERED_SETTLE, toConformanceInput } from './alm-conformance-test-input.ts';
import { isReshapeRequest } from './describe-declared-start-states.ts';
import { toFaultInjectShape } from './to-fault-inject-shape.ts';
import { toNestedCommands } from './to-nested-commands.ts';

const CONFORMANCE_TOPIC_ID = 'room.alm-conformance';
/** A `room.` topic makes any send room-scoped, so the world cell publishes under `app.`. */
const WORLD_TOPIC_ID = 'app.alm-conformance.world';

const ROOM_SCOPED_TOPIC_ID = 'app.alm-conformance-room-scoped';
const FAST_TOPIC_ID = 'app.alm-conformance-fast';
const INBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.inbound_diagnostics';
/** Matches the lane's deadline (`hetzner-alm-manifest-entries.ts`'s `ALM_CONFORMANCE_DEADLINE_MS`). */
const ALM_CONFORMANCE_DEADLINE_MS = 18_000;

/** The three-peer scenarios run on three agents: an origin and two distinguishable recipients (D45). */
const RECEIPTED_AUDIENCE_KEYS_BY_CARRIER = {
    ws: ['aggregated-receipt', 'missing-recipient-retry', 'frozen-audience-membership'],
    rtc: [
        'aggregated-receipt',
        'missing-recipient-retry',
        'unknown-ack-version',
        'unsigned-ack-refused',
        'forged-recipient-ack',
        'frozen-audience-membership'
    ],
    'rtc-with-ws-fallback': [
        'aggregated-receipt',
        'missing-recipient-retry',
        'unknown-ack-version',
        'unsigned-ack-refused',
        'frozen-audience-membership'
    ]
} as const;

/** One ordering track across the hand-over to WS runs on three agents over the fallback carrier alone. */
const HAND_OVER_THREE_AGENT_KEYS_BY_CARRIER = {
    ws: [],
    rtc: [],
    'rtc-with-ws-fallback': [
        'hand-over-mid-stream',
        'hand-over-left-out',
        'hand-over-late-joiner',
        'hand-over-frozen-unsubscribed'
    ]
} as const;

/**
 * The membership fence runs where one hop judges the roster. A left sender's send is refused by the server over WS and
 * by its own origin over RTC.
 */
const MEMBERSHIP_FENCE_KEYS_BY_CARRIER = {
    ws: ['fenced-delivery', 'fenced-catch-up', 'fenced-rejection'],
    rtc: ['fenced-delivery', 'fenced-catch-up', 'left-sender-own-refusal'],
    'rtc-with-ws-fallback': ['fenced-catch-up', 'left-sender-own-refusal']
} as const;

/** The leader cells run on the three agents, the receiver appointed the room's director; the list refusal only over ws. */
const LEADER_ACK_KEYS_BY_CARRIER = {
    ws: ['leader-confirms', 'no-leader-refused', 'leader-outside-list'],
    rtc: ['leader-confirms', 'no-leader-refused'],
    'rtc-with-ws-fallback': ['leader-confirms']
} as const;

/** The claim cells run on the three agents: the two WS cells where a strategy allows WS, the refusal on rtc alone. */
const CLAIM_KEYS_BY_CARRIER = {
    ws: ['claim-first-wins', 'claim-expires-reclaims'],
    rtc: ['claim-refused-on-rtc'],
    'rtc-with-ws-fallback': ['claim-first-wins']
} as const;

/** The reply cells (D445): the addressed ones over WS, the correlated one on every carrier, first-wins on three agents. */
const REPLY_ADDRESSED_KEYS_BY_CARRIER = {
    ws: ['reply-correlated', 'reply-timeout-late', 'reply-undelivered'],
    rtc: ['reply-correlated'],
    'rtc-with-ws-fallback': ['reply-correlated']
} as const;

const REPLY_THREE_AGENT_KEYS_BY_CARRIER = {
    ws: ['reply-first-wins'],
    rtc: [],
    'rtc-with-ws-fallback': []
} as const;

/** The volatile-bound cells run in the addressed family on every carrier, under the full tag only. */
const VOLATILE_BOUND_KEYS = ['capacity', 'capacity-age', 'capacity-tracks'] as const;

/** The audiences run on every carrier, on the sender's principal twice and another principal once. */
const AUDIENCE_KEYS = ['principal-delivery', 'fixed-list-delivery', 'edge-order-audiences', 'world-routing'] as const;

/** The topic subscription cells run on every carrier, on four roles. */
const FOUR_ROLE_KEYS = [
    'subscription-delivery',
    'subscription-token-count',
    'subscription-revoke-disconnected',
    'subscription-ordered-entry',
    'subscription-ordered-omission',
    'subscription-ordered-reconnect'
] as const;

/**
 * A granted topic rides RTC as a signed room multicast: its cells run over rtc, the two-agent ones before the
 * congestion and fairness cells and the three-agent ones last, the three path cells, which reshape the room's
 * topology, after every other. The revoked publisher runs over the fallback carrier too.
 */
const GRANTED_RTC_TWO_AGENT_KEYS = [
    'granted-rtc-delivered',
    'granted-rtc-missing-proof',
    'granted-rtc-publish-refused',
    'granted-rtc-receipted-delivered',
    'granted-rtc-revoked-publisher',
    'granted-rtc-unicast-delivered'
] as const;

/**
 * The topic-policy cells send from a members connect, on every carrier: the page refuses each send at its origin. They
 * run on the two-agent pages after the granted rtc two-agent cells.
 */
const TOPIC_POLICY_KEYS = [
    'granted-topic-send-without-grant',
    'live-publication-on-outbox-topic',
    'payload-over-declared-topic-limit',
    'room-scoped-send-without-room'
] as const;

/**
 * The topic-policy cell whose refused send names the CRDT update topic and type, the declared payload limit of the
 * lane's server that is under the page's own.
 */
const DECLARED_LIMIT_KEY = 'payload-over-declared-topic-limit';

/** The types a cell names that are not its pair's own. */
const FOREIGN_TYPE_IDS_BY_KEY: Readonly<Record<string, readonly string[]>> = {
    // Its refused send names the CRDT update type, whose declaration states the limit.
    [DECLARED_LIMIT_KEY]: [RALLAR_CRDT_UPDATE_TYPE_ID],
    // It watches the track of the server's own client-state events.
    'server-ordered-entry': [AppTopics.clientStateEvent]
};

/** The topic-policy cell whose refused send addresses the world on the lane server's room-scoped `app.` topic. */
const ROOM_SCOPED_KEY = 'room-scoped-send-without-room';

/** The cell whose sends and arrivals are fast messages, on the topic the lane's server lets one pass on. */
const FAST_KEY = 'fast-delivery';

/** The granted three-agent cells that keep the room's default topology. */
const GRANTED_RTC_ROOM_KEYS = [
    'granted-rtc-forged-sender',
    'granted-rtc-not-subscribed',
    'granted-rtc-list-delivered',
    'granted-rtc-list-non-holder',
    'granted-rtc-list-lane-roles'
] as const;

/** The granted cells that reshape the room's topology, in catalog order. */
const GRANTED_RTC_RELAY_KEYS = ['granted-rtc-relay-only', 'granted-rtc-ordered-relay', 'granted-rtc-edge-order-stream'] as const;

const GRANTED_RTC_THREE_AGENT_KEYS = [...GRANTED_RTC_ROOM_KEYS, ...GRANTED_RTC_RELAY_KEYS] as const;

/**
 * An ordinary room frame's proof is judged by each page it reaches: these three-agent cells run over both carriers that
 * lead with RTC, after the granted cells that keep the room's default topology.
 */
const ROOM_RTC_KEYS = ['room-rtc-missing-proof', 'room-rtc-forged-sender', 'room-rtc-forged-ordered-sequence'] as const;

/** The relay-path cells that hold a gap open until a renewal crossed the relay, in catalog order. */
const RELAYED_GAP_RENEWAL_KEYS = ['relayed-gap-renewal', 'relayed-unreceipted-gap-renewal'] as const;

/**
 * The rtc-only three-agent cells at the catalog's end: the relay path runs before the three granted path cells, and the
 * two gap renewal cells after them.
 */
const RTC_THREE_AGENT_KEYS_IN_ORDER = [
    ...GRANTED_RTC_ROOM_KEYS,
    ...ROOM_RTC_KEYS,
    'receipted-relay-path',
    ...GRANTED_RTC_RELAY_KEYS,
    ...RELAYED_GAP_RENEWAL_KEYS
] as const;

/** The granted principal broadcast runs on the same-principal family, beside the audience cells. */
const GRANTED_RTC_PRINCIPAL_KEY = 'granted-rtc-principal-delivered';

const GRANTED_TOPIC_ID = 'room.alm-conformance-granted';

const CARRIER_CONNECT_TRANSPORTS = {
    ws: 'messages.ws',
    rtc: 'messages.rtc',
    'rtc-with-ws-fallback': 'messages.rtc'
} as const;

function toRecipes(scenarios: readonly AlmConformanceScenario[]): readonly RallarBlackBoxTestRecipe[] {
    return scenarios.flatMap((scenario) => [scenario.sender, scenario.receiver]);
}

function toConnectCommands(scenarios: readonly AlmConformanceScenario[]): readonly RallarBlackBoxTestRtcConnectCommand[] {
    return toRecipes(scenarios).flatMap((recipe) =>
        recipe.commands.filter((command): command is RallarBlackBoxTestRtcConnectCommand => command.kind === 'rtc.connect')
    );
}

/** Every field a scenario's commands match on, so one assertion can prove they share one typeId. */
function toRoutedTypeIds(command: RallarBlackBoxTestCommand): readonly string[] {
    switch (command.kind) {
        case 'rtc.connect':
            return [String(command.rallar?.typeId)];
        case 'messages.send':
            return 'replayOnCarrier' in command ? [] : [command.typeId];
        case 'messages.received':
            return [command.typeId];
        case 'wait':
            return command.match.topic === INBOUND_DIAGNOSTICS_TOPIC
                ? typeof command.match.payloadFields?.['data.typeId'] === 'string'
                    ? [command.match.payloadFields['data.typeId']]
                    : toAdmissionOutcomeTypeIds(command.match.contains)
                : [];
        case 'fault.inject':
            return command.carrier === 'storage' || command.carrier === 'product-socket' || command.match.typeId === undefined
                ? []
                : [command.match.typeId];
        default:
            return [];
    }
}

/**
 * A message wait matches no typeId of its own, so it names its pair through what it matches: the marker and carrier
 * of the payload it equals (a cue marker is the pair's key with `-cues`), the pair's typeId as a payload field or in
 * the text it contains, or a trace or request id field naming an identity one of the pair's roles authored
 * (`alm-<carrier>-<key>-<role>-...`, so no key matches the ids of a key it prefixes), or a trace or request id path whose
 * contained text names `-<carrier>-<key>-<role>-`: a page cannot name another agent's runtime identity, which leads the
 * id.
 */
function isPairScopedMessageWait(match: RallarBlackBoxTestWaitMatch, carrier: AlmConformanceCarrier, key: string): boolean {
    const typeId = `alm.conformance.${carrier}.${key}`;
    const equals = match.equals;
    const fields = Object.entries(match.payloadFields ?? {});
    const authoredIds = ALM_CONFORMANCE_ROLES.map((role) => `alm-${carrier}-${key}-${role}-`);
    const authoredSuffixes = ALM_CONFORMANCE_ROLES.map((role) => `-${carrier}-${key}-${role}-`);
    const markers = [key, `${key}-cues`, `${key}-cancelled`];
    return (isJsonRecordValue(equals) && markers.includes(String(equals.marker)) && equals.carrier === carrier) ||
        fields.some(([, value]) => value === typeId) ||
        match.contains?.includes(`"typeId":"${typeId}"`) === true ||
        fields.some(([field, value]) => /\.(traceId|requestId)$/u.test(field) && typeof value === 'string' && authoredIds.some((id) => value.startsWith(id))) ||
        (/\.(traceId|requestId)$/u.test(match.payloadPath ?? '') && authoredSuffixes.some((suffix) => match.contains?.includes(suffix) === true));
}

/** An admission-outcome wait routes on the typeId its `contains` names; a control is scoped by its own protocol id. */
function toAdmissionOutcomeTypeIds(contains: string | undefined): readonly string[] {
    const typeId = contains?.match(/^"typeId":"([^"]+)"/)?.[1];
    return typeId === undefined || typeId.startsWith('al.control.') ? [] : [typeId];
}

/**
 * A cell's topics: the world cells' own app topic, the fast cell's, the granted one of the subscription and granted rtc
 * cells, or the members one.
 */
function toTopicCell(
    scenario: AlmConformanceScenario
): 'world' | 'granted' | 'topic-policy' | 'declared-limit' | 'room-scoped' | 'fast' | 'members' {
    return scenario.scenarioId === 'world-routing' || scenario.scenarioId === 'room-less-unicast-receipt'
        ? 'world'
        : scenario.scenarioId.startsWith('subscription-') || scenario.scenarioId.startsWith('granted-rtc-') ||
                scenario.scenarioId === 'hand-over-frozen-unsubscribed'
        ? 'granted'
        : scenario.scenarioId === DECLARED_LIMIT_KEY
        ? 'declared-limit'
        : scenario.scenarioId === ROOM_SCOPED_KEY
        ? 'room-scoped'
        : scenario.scenarioId === FAST_KEY
        ? 'fast'
        : TOPIC_POLICY_KEYS.some((key) => key === scenario.scenarioId)
        ? 'topic-policy'
        : 'members';
}

function isWorldSend(command: RallarBlackBoxTestCommand): boolean {
    return command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.scope === 'world';
}

/** The WS topic every command routes over, which the product admits only under `app.` or `room.`. */
function toRoutedTopicIds(command: RallarBlackBoxTestCommand): readonly string[] {
    switch (command.kind) {
        case 'rtc.connect':
            return command.rallar?.topicId === undefined ? [] : [String(command.rallar.topicId)];
        case 'messages.send':
            return 'replayOnCarrier' in command || command.topicId === undefined ? [] : [command.topicId];
        default:
            return [];
    }
}

interface SendShape {
    readonly carrier: string | undefined;
    readonly replayOnCarrier: Readonly<{ handleId: string; carrier: string; }> | undefined;
    readonly handleId: string | undefined;
}

function toSendShapes(commands: readonly RallarBlackBoxTestCommand[]): readonly SendShape[] {
    return commands.flatMap((command): readonly SendShape[] => {
        if (command.kind !== 'messages.send') {
            return [];
        }
        return 'replayOnCarrier' in command
            ? [{ carrier: undefined, replayOnCarrier: command.replayOnCarrier, handleId: undefined }]
            : [{ carrier: command.carrier, replayOnCarrier: undefined, handleId: command.handleId }];
    });
}

function toReceivedCommands(scenarios: readonly AlmConformanceScenario[]): readonly RallarBlackBoxTestMessagesReceivedCommand[] {
    return toRecipes(scenarios).flatMap((recipe) =>
        recipe.commands.filter((command): command is RallarBlackBoxTestMessagesReceivedCommand => command.kind === 'messages.received')
    );
}

const SCENARIO_KEYS_BY_CARRIER = {
    ws: [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'seeded-loss-stream',
        'seeded-loss-unreceipted-stream',
        'lost-stream-start',
        'seeded-jitter-stream',
        'edge-order-stream',
        'edge-order-jitter-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'ws-unicast-receipt',
        'room-less-unicast-receipt',
        'server-command',
        'server-originated',
        'server-ordered-entry',
        'server-ordered-gap-repair',
        'capacity',
        'capacity-age',
        'capacity-tracks',
        'ordered-track-rate',
        ...REPLY_ADDRESSED_KEYS_BY_CARRIER.ws,
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        ...TOPIC_POLICY_KEYS,
        'backpressure-deferred',
        'own-share-under-inbound',
        'buffered-track-drains'
    ],
    rtc: [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'seeded-loss-stream',
        'lost-stream-start',
        'lost-stream-start-bounded',
        'ordering-skips-told',
        'edge-order-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'not-yet-in-sync-expires',
        'ws-unicast-receipt',
        'server-command-refused-at-call',
        'capacity',
        'capacity-age',
        'ordered-track-rate',
        ...REPLY_ADDRESSED_KEYS_BY_CARRIER.rtc,
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        ...GRANTED_RTC_TWO_AGENT_KEYS,
        ...TOPIC_POLICY_KEYS,
        'backpressure-refused',
        'backpressure-deferred',
        'own-share-under-inbound',
        'buffered-track-drains',
        'churn-bounded-tracks'
    ],
    'rtc-with-ws-fallback': [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'edge-order-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'cross-carrier-duplicate-rtc-then-ws',
        'not-yet-in-sync-expires',
        'fallback-within-deadline',
        'receipt-exhausted-fallback',
        'no-fallback-after-deadline',
        'hand-over-ws-leg-reorder',
        'hand-over-track-order',
        'hand-over-reload',
        'hand-over-reload-checkpoint',
        'ws-unicast-receipt',
        'unicast-fallback',
        'server-command',
        'capacity',
        'capacity-age',
        'capacity-tracks',
        'ordered-track-rate',
        ...REPLY_ADDRESSED_KEYS_BY_CARRIER['rtc-with-ws-fallback'],
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        'granted-rtc-revoked-publisher',
        ...TOPIC_POLICY_KEYS,
        'backpressure-hands-over'
    ]
} as const;

/** The roles of a cell the carrier list interleaves among the two-role cells. */
function toInterleavedRoles(key: string): readonly string[] {
    if (key === 'paced-isolation-lists' || key === 'repair-exhausted') {
        return ['sender', 'receiver', 'recipient-b'];
    }
    return key.startsWith('server-ordered-') ? ['sender', 'receiver', 'sibling'] : ['sender', 'receiver'];
}

function toAllRoleRecipes(scenarios: readonly AlmConformanceScenario[]): readonly RallarBlackBoxTestRecipe[] {
    return scenarios.flatMap((scenario) => [
        scenario.sender,
        scenario.receiver,
        ...(scenario.recipientB ? [scenario.recipientB] : []),
        ...(scenario.successor ? [scenario.successor] : []),
        ...(scenario.sibling ? [scenario.sibling] : []),
        ...(scenario.publisherB ? [scenario.publisherB] : [])
    ]);
}

/** The handle reached a state its recipient lists no longer change in. */
function isTerminalObserve(command: RallarBlackBoxTestCommand, handleId: string): boolean {
    return command.kind === 'messages.observe' && command.handleId === handleId && command.state.length > 0 &&
        command.state.every((state) => state === 'acknowledged' || state === 'expired');
}

/** A receipt read, the send it reads, and the assertions on its recipient lists, on one carrier. */
interface ReceiptListRead {
    readonly carrier: AlmConformanceCarrier;
    readonly handleId: string;
    readonly sendId: string;
    readonly listAssertions: readonly RallarBlackBoxTestAssertCommand[];
}

/**
 * The origin committed the control that confirms recipients of the send, as many as the read's assertions require: over
 * ws the server's `complete` receipt, whose `admitted` receipt arrives first and which confirms the whole audience, and
 * over an rtc leg a recipient's ACK, which confirms that recipient alone, so it settles a read that requires at most one
 * confirmed recipient.
 */
function isRecipientConfirmationWait(command: RallarBlackBoxTestCommand, read: ReceiptListRead): boolean {
    const answered = `"targetMsgId":"{resultCache.${read.sendId}.value.msgId}","outcome":"committed"`;
    const confirmation = read.carrier === 'ws'
        ? `"typeId":"${AL_CONTROL_RECEIPT_TYPE_ID}",${answered},"reason":"none","phase":"complete"`
        : `"typeId":"${AL_CONTROL_ACK_TYPE_ID}",${answered}`;
    const confirmsEnough = read.carrier === 'ws' || toRequiredConfirmations(read.listAssertions) <= 1;
    return confirmsEnough && command.kind === 'wait' && command.absent !== true && command.match.kind === 'diagnostic' &&
        command.match.contains?.includes(confirmation) === true;
}

/** The floor the assertions set on a confirmed list's length: `equals` and `gte` at their value, `gt` above it. */
function toRequiredConfirmations(listAssertions: readonly RallarBlackBoxTestAssertCommand[]): number {
    return Math.max(
        0,
        ...listAssertions
            .filter((assertion) => assertion.source.endsWith('.confirmedRecipientPeerIds.length'))
            .map(({ operator, expected }) =>
                typeof expected !== 'number' ? 0 : operator === 'gt'
                    ? expected + 1
                    : operator === 'equals' || operator === 'gte'
                    ? expected
                    : 0
            )
    );
}

/** A terminal observe of the read's handle, or the committed confirmation of as many recipients as the read requires. */
function settlesReceiptListRead(command: RallarBlackBoxTestCommand, read: ReceiptListRead): boolean {
    return isTerminalObserve(command, read.handleId) || isRecipientConfirmationWait(command, read);
}

describe('alm-conformance recipe family', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)('names each %s scenario the lane family whose agents it needs', (carrier) => {
        const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));

        for (const scenario of scenarios) {
            const fourRole = scenario.roles.includes('publisher-b');
            expect(scenario.laneFamily === 'three-agent', scenario.scenarioKey).toBe(scenario.roles.includes('recipient-b'));
            expect(scenario.laneFamily === 'same-context', scenario.scenarioKey).toBe(scenario.roles.includes('successor'));
            expect(scenario.laneFamily === 'four-role', scenario.scenarioKey).toBe(fourRole);
            expect(scenario.laneFamily === 'same-principal', scenario.scenarioKey)
                .toBe(scenario.roles.includes('sibling') && !fourRole);
        }
        expect(scenarios.filter((scenario) => scenario.laneFamily === 'addressed').map(({ scenarioId }) => scenarioId))
            .toEqual(
                carrier === 'ws'
                    ? [
                        'ws-unicast-receipt',
                        'room-less-unicast-receipt',
                        'server-command',
                        ...VOLATILE_BOUND_KEYS,
                        ...REPLY_ADDRESSED_KEYS_BY_CARRIER.ws
                    ]
                    : carrier === 'rtc'
                    ? [
                        'ws-unicast-receipt',
                        'server-command-refused-at-call',
                        'capacity',
                        'capacity-age',
                        ...REPLY_ADDRESSED_KEYS_BY_CARRIER.rtc
                    ]
                    : [
                        'ws-unicast-receipt',
                        'unicast-fallback',
                        'server-command',
                        ...VOLATILE_BOUND_KEYS,
                        ...REPLY_ADDRESSED_KEYS_BY_CARRIER['rtc-with-ws-fallback']
                    ]
            );
    });

    it('generates the pinned recipe list for every carrier, in scenario order', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            expect(toAllRoleRecipes(createAlmConformanceRecipes(toConformanceInput(carrier))).map((recipe) => recipe.recipeId), carrier)
                .toEqual([
                    // The exhausted repair sits among the ordering cells over `ws` and `rtc`, with a second receiver.
                    // The paced list-isolation cell sits among the paced cells, the one of them with a second recipient;
                    // the server-ordered entry cell sits beside the server-originated one, with the principal's sibling.
                    ...SCENARIO_KEYS_BY_CARRIER[carrier].flatMap((key) => toInterleavedRoles(key).map((role) => `alm-${carrier}-${key}-${role}`)),
                    ...[
                        ...RECEIPTED_AUDIENCE_KEYS_BY_CARRIER[carrier],
                        ...MEMBERSHIP_FENCE_KEYS_BY_CARRIER[carrier],
                        ...HAND_OVER_THREE_AGENT_KEYS_BY_CARRIER[carrier]
                    ].flatMap((key) => ['sender', 'receiver', 'recipient-b'].map((role) => `alm-${carrier}-${key}-${role}`)),
                    ...[...AUDIENCE_KEYS, ...(carrier === 'rtc' ? [GRANTED_RTC_PRINCIPAL_KEY] : [])].flatMap((key) =>
                        ['sender', 'receiver', 'sibling'].map((role) => `alm-${carrier}-${key}-${role}`)
                    ),
                    ...[
                        ...LEADER_ACK_KEYS_BY_CARRIER[carrier],
                        ...CLAIM_KEYS_BY_CARRIER[carrier],
                        ...REPLY_THREE_AGENT_KEYS_BY_CARRIER[carrier],
                        FAST_KEY
                    ].flatMap((key) => ['sender', 'receiver', 'recipient-b'].map((role) => `alm-${carrier}-${key}-${role}`)),
                    ...['sender', 'receiver', 'successor'].map((role) => `alm-${carrier}-durable-takeover-${role}`),
                    ...(carrier === 'rtc-with-ws-fallback'
                        ? []
                        : ['sender', 'receiver', 'successor'].map((role) => `alm-${carrier}-flush-on-hide-${role}`)),
                    ...FOUR_ROLE_KEYS.flatMap((key) => ['sender', 'receiver', 'sibling', 'publisher-b'].map((role) => `alm-${carrier}-${key}-${role}`)),
                    // One RTC peer per session: the successor page runs over ws alone.
                    ...(carrier === 'ws'
                        ? ['sender', 'receiver', 'successor'].map((role) => `alm-${carrier}-subscription-successor-${role}`)
                        : []),
                    // The path cells close the list: each reshapes the room's topology until its own last step.
                    ...(carrier === 'rtc' ? RTC_THREE_AGENT_KEYS_IN_ORDER : carrier === 'rtc-with-ws-fallback' ? ROOM_RTC_KEYS : []).flatMap((key) =>
                        ['sender', 'receiver', 'recipient-b'].map((role) => `alm-${carrier}-${key}-${role}`)
                    )
                ]);
        }
    });

    it('declares recipient-b on the receipted-audience, membership fence, leader, claim, reply-first-wins, fast-delivery, paced-isolation-lists and repair-exhausted scenarios, successor on durable-takeover, flush-on-hide and subscription-successor, sibling on the audiences and publisher-b with sibling on the four-role cells; every other scenario keeps one sender and one receiver', () => {
        const threeAgentIds = [
            'receipted-audience',
            'fenced-delivery',
            'fenced-catch-up',
            'fenced-rejection',
            'left-sender-own-refusal',
            'leader-confirms',
            'no-leader-refused',
            'leader-outside-list',
            'claim-first-wins',
            'claim-expires-reclaims',
            'claim-refused-on-rtc',
            'reply-first-wins',
            FAST_KEY,
            'paced-isolation-lists',
            'repair-exhausted',
            'hand-over-mid-stream',
            'hand-over-left-out',
            'hand-over-late-joiner',
            'hand-over-frozen-unsubscribed',
            ...GRANTED_RTC_THREE_AGENT_KEYS,
            ...ROOM_RTC_KEYS,
            'receipted-relay-path',
            ...RELAYED_GAP_RENEWAL_KEYS
        ];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const scenario of createAlmConformanceRecipes(toConformanceInput(carrier))) {
                const threeRoles = threeAgentIds.includes(scenario.scenarioId);
                const twoPages = ['durable-takeover', 'flush-on-hide', 'subscription-successor'].includes(scenario.scenarioId);
                const fourRoles = FOUR_ROLE_KEYS.some((scenarioId) => scenarioId === scenario.scenarioId);
                const twoSessions = fourRoles || scenario.scenarioId.startsWith('server-ordered-') ||
                    scenario.scenarioId === GRANTED_RTC_PRINCIPAL_KEY ||
                    AUDIENCE_KEYS.some((scenarioId) => scenarioId === scenario.scenarioId);
                expect(scenario.roles, scenario.scenarioKey).toEqual(
                    threeRoles
                        ? ['sender', 'receiver', 'recipient-b']
                        : twoPages
                        ? ['sender', 'receiver', 'successor']
                        : fourRoles
                        ? ['sender', 'publisher-b', 'receiver', 'sibling']
                        : twoSessions
                        ? ['sender', 'receiver', 'sibling']
                        : ['sender', 'receiver']
                );
                expect(scenario.laneFamily === 'three-agent', scenario.scenarioKey).toBe(threeRoles);
                expect(toAlmConformanceRoleRecipe(scenario, 'sender')).toBe(scenario.sender);
                expect(toAlmConformanceRoleRecipe(scenario, 'receiver')).toBe(scenario.receiver);
                expect(toAlmConformanceRoleRecipe(scenario, 'recipient-b')).toBe(scenario.recipientB);
                expect(toAlmConformanceRoleRecipe(scenario, 'successor')).toBe(scenario.successor);
                expect(scenario.recipientB?.recipeId).toBe(threeRoles ? `alm-${carrier}-${scenario.scenarioKey}-recipient-b` : undefined);
                expect(scenario.successor?.recipeId).toBe(twoPages ? `alm-${carrier}-${scenario.scenarioKey}-successor` : undefined);
                expect(toAlmConformanceRoleRecipe(scenario, 'sibling')).toBe(scenario.sibling);
                expect(scenario.sibling?.recipeId).toBe(twoSessions ? `alm-${carrier}-${scenario.scenarioKey}-sibling` : undefined);
                expect(toAlmConformanceRoleRecipe(scenario, 'publisher-b')).toBe(scenario.publisherB);
                expect(scenario.publisherB?.recipeId)
                    .toBe(fourRoles ? `alm-${carrier}-${scenario.scenarioKey}-publisher-b` : undefined);
            }
        }
    });

    it('lets the sender connect only once every declared recipient is ready, so its audience never freezes short', () => {
        const readinessOf = (roles: readonly AlmConformanceRole[], role: AlmConformanceRole) =>
            toConnectCommand({
                input: toConformanceInput('rtc'),
                scenarioId: 'delivery-baseline',
                scenarioKey: 'probe',
                role,
                roles,
                messages: {},
                connect: undefined
            })
                .readiness?.minReadyPeers;
        const threeRoles = ['sender', 'receiver', 'recipient-b'] as const;

        expect(readinessOf(['sender', 'receiver'], 'sender')).toBe(1);
        expect(readinessOf(['sender', 'receiver'], 'receiver')).toBe(1);
        expect(readinessOf(threeRoles, 'sender')).toBe(2);
        // A recipient of three arms its faults right after it connects; the sender starts only after that connect.
        expect(readinessOf(threeRoles, 'receiver')).toBeUndefined();
        expect(readinessOf(threeRoles, 'recipient-b')).toBeUndefined();
        expect(
            toConnectCommand({
                input: toConformanceInput('ws'),
                scenarioId: 'delivery-baseline',
                scenarioKey: 'probe',
                role: 'sender',
                roles: threeRoles,
                messages: {},
                connect: undefined
            })
                .readiness
        ).toBeUndefined();
    });

    it('waits for the ready peers a scenario names in place of every other role, wherever the role waits at all', () => {
        const threeRoles = ['sender', 'receiver', 'recipient-b'] as const;
        const readinessOf = (role: AlmConformanceRole, carrier: AlmConformanceCarrier) =>
            toConnectCommand({
                input: toConformanceInput(carrier),
                scenarioId: 'granted-rtc-relay-only',
                scenarioKey: 'probe',
                role,
                roles: threeRoles,
                messages: {},
                connect: { minReadyPeers: 1 }
            })
                .readiness?.minReadyPeers;

        expect(readinessOf('sender', 'rtc')).toBe(1);
        expect(readinessOf('receiver', 'rtc')).toBeUndefined();
        expect(readinessOf('recipient-b', 'rtc')).toBeUndefined();
        expect(readinessOf('sender', 'ws')).toBeUndefined();
    });

    // The successor is the sender's own session on a second page, so it is never a peer to wait for.
    it('counts one ready peer for every page of a same-context scenario', () => {
        const sameContext = ['sender', 'receiver', 'successor'] as const;

        for (const role of sameContext) {
            expect(
                toConnectCommand({
                    input: toConformanceInput('rtc'),
                    scenarioId: 'delivery-baseline',
                    scenarioKey: 'probe',
                    role,
                    roles: sameContext,
                    messages: {},
                    connect: undefined
                })
                    .readiness?.minReadyPeers,
                role
            ).toBe(1);
        }
    });

    it('connects the successor on the sender\'s connection and restores the session the shared context holds', () => {
        const connect = toConnectCommand({
            input: toConformanceInput('ws'),
            scenarioId: 'delivery-baseline',
            scenarioKey: 'probe',
            role: 'successor',
            roles: ['sender', 'receiver', 'successor'],
            messages: {},
            connect: undefined
        });

        expect(connect.commandId).toBe('alm-ws-probe-successor-connect');
        expect(connect.connection).toBe('sender');
        expect(connect.rallar).toEqual({
            almDiagnostics: true,
            typeId: 'alm.conformance.ws.probe',
            topicId: CONFORMANCE_TOPIC_ID,
            username: '',
            password: '',
            restoreSession: true
        });
    });

    it('connects both roles on the carrier transport that subscribes the typed inbound channel', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
            const connects = toConnectCommands(scenarios);

            for (const recipe of toRecipes(scenarios)) {
                expect(recipe.commands.some((command) => command.kind === 'rtc.connect'), recipe.recipeId).toBe(true);
            }
            for (const connect of connects) {
                expect(connect.transport).toBe(CARRIER_CONNECT_TRANSPORTS[carrier]);
                expect(connect.rallar?.typeId).toMatch(/^alm\.conformance\./);
            }
        }
    });

    it('scopes every matched field of a recipe pair to that pair\'s typeId', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const scenario of createAlmConformanceRecipes(toConformanceInput(carrier))) {
                const routed = toRecipes([scenario])
                    .flatMap((recipe) => recipe.commands.flatMap(toRoutedTypeIds));

                const pairTypeId = `alm.conformance.${carrier}.${scenario.scenarioKey}`;
                const foreignTypeIds = FOREIGN_TYPE_IDS_BY_KEY[scenario.scenarioKey] ?? [];

                expect(routed.length).toBeGreaterThan(0);
                // A cell's cues may travel on a type of their own, which is still the pair's.
                expect(new Set(routed.filter((typeId) => typeId !== `${pairTypeId}-cues`))).toEqual(new Set([pairTypeId, ...foreignTypeIds]));
            }
        }
    });

    it('claims no wait for a key whose authored ids another key\'s prefix would match', () => {
        const ageWait: RallarBlackBoxTestWaitMatch = {
            kind: 'message',
            payloadFields: { 'data.traceId': 'alm-ws-capacity-age-sender-trace-active' }
        };

        expect(isPairScopedMessageWait(ageWait, 'ws', 'capacity-age')).toBe(true);
        expect(isPairScopedMessageWait(ageWait, 'ws', 'capacity')).toBe(false);
    });

    it('scopes every message wait to its pair: its payload marker and carrier, the pair typeId in a field or its text, or an id the pair authored', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
            for (const scenario of scenarios) {
                const recipes = [
                    ...toAllRoleRecipes([scenario]),
                    ...(scenario.continuation ? [scenario.continuation.recipe] : [])
                ];
                const waits = recipes.flatMap((recipe) => toNestedCommands(recipe.commands))
                    .filter((command): command is RallarBlackBoxTestWaitCommand => command.kind === 'wait' && command.match.kind === 'message');
                for (const wait of waits) {
                    expect(isPairScopedMessageWait(wait.match, carrier, scenario.scenarioKey), wait.commandId).toBe(true);
                }
            }
        }
    });

    it('routes every carrier over one room WS topic the product admits, the world and the fast cell each over an app topic of its own, the granted cells over the granted topic, the topic-policy cells from a members connect onto it, the declared-limit cell onto the CRDT topic, and the room-scoped cell\'s world send onto the room-scoped topic', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
            const topicIdsOf = (cell: ReturnType<typeof toTopicCell>) =>
                toAllRoleRecipes(scenarios.filter((scenario) => toTopicCell(scenario) === cell))
                    .flatMap((recipe) => recipe.commands.filter((command) => !isWorldSend(command)).flatMap(toRoutedTopicIds));
            const worldSendsOf = (selected: readonly AlmConformanceScenario[]) =>
                toAllRoleRecipes(selected).flatMap((recipe) => recipe.commands.filter(isWorldSend));
            const roomScoped = scenarios.filter((scenario) => toTopicCell(scenario) === 'room-scoped');
            const worldSends = worldSendsOf(scenarios.filter((scenario) => toTopicCell(scenario) !== 'room-scoped'));

            expect(topicIdsOf('members').length).toBeGreaterThan(0);
            expect(new Set(topicIdsOf('members'))).toEqual(new Set([CONFORMANCE_TOPIC_ID]));
            expect(new Set(topicIdsOf('world'))).toEqual(new Set([WORLD_TOPIC_ID]));
            expect(new Set(topicIdsOf('fast'))).toEqual(new Set([FAST_TOPIC_ID]));
            // A world send names no room, so every cell but the room-scoped one publishes it on the world topic.
            expect(new Set(worldSends.flatMap(toRoutedTopicIds))).toEqual(new Set([WORLD_TOPIC_ID]));
            // A cell's cues travel on the members topic, beside its granted publications.
            expect(new Set(topicIdsOf('granted'))).toEqual(new Set([GRANTED_TOPIC_ID, CONFORMANCE_TOPIC_ID]));
            // A topic-policy cell's connect declares the members topic, and its refused send names the granted one.
            expect(new Set(topicIdsOf('topic-policy'))).toEqual(new Set([CONFORMANCE_TOPIC_ID, GRANTED_TOPIC_ID]));
            // The declared-limit cell's connect declares the members topic, and its refused send names the CRDT one.
            expect(new Set(topicIdsOf('declared-limit'))).toEqual(new Set([CONFORMANCE_TOPIC_ID, RALLAR_CRDT_ROOM_TOPIC_ID]));
            // The room-scoped cell's connect declares the members topic, and its refused world send names the room-scoped one.
            expect(new Set(topicIdsOf('room-scoped'))).toEqual(new Set([CONFORMANCE_TOPIC_ID]));
            expect(new Set(worldSendsOf(roomScoped).flatMap(toRoutedTopicIds))).toEqual(new Set([ROOM_SCOPED_TOPIC_ID]));
        }
        for (
            const topicId of [
                CONFORMANCE_TOPIC_ID,
                WORLD_TOPIC_ID,
                FAST_TOPIC_ID,
                GRANTED_TOPIC_ID,
                RALLAR_CRDT_ROOM_TOPIC_ID,
                ROOM_SCOPED_TOPIC_ID
            ]
        ) {
            expect(validateRallarWsUserTopicId(topicId).errors).toEqual([]);
        }
    });

    it('adds the send budget only to positive receive windows; a not-yet-in-sync expiry absence starts at the refusal', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const received = toReceivedCommands(
                createAlmConformanceRecipes({ ...toConformanceInput(carrier), deadlineMs: 18_000 })
            );

            expect(received.length).toBeGreaterThan(0);
            for (const command of received) {
                const pastExpiry = command.commandId?.includes('not-yet-in-sync-expires') === true ||
                    command.commandId?.includes('frozen-audience-membership-recipient-b') === true;
                // R-S3b-20: durable-opt-in's received-1 carries the durable path's own budget; pinned separately below.
                const durableOptInReceived1 = command.commandId?.endsWith('durable-opt-in-receiver-received-1') === true;
                // The capacity sender reconnects before it sends; that wait is pinned in
                // alm-conformance-addressed-scenarios.
                const capacityReceived1 = /-capacity-receiver-received-1$/.test(command.commandId ?? '');
                // The own-share cell's sender counts across its receiver's reconnect, and the churn's receiver across the
                // sender's whole body; pinned in alm-conformance-fairness.
                const fairnessWindow = /-(own-share-under-inbound-sender|churn-bounded-tracks-receiver)-received-1$/
                    .test(command.commandId ?? '');
                // The paced cells' windows span their opportunities and open their absence at the last expected
                // arrival; pinned in alm-conformance-publication-scenarios, and the edge-ordered live stream's in
                // alm-conformance-edge-order.
                const pacedWindow = /-(paced-[a-z-]+|edge-order-live-stream)-receiver-received-\d+$/
                    .test(command.commandId ?? '');
                // edge-order-reload's arrivals wait out its held send, which outlives the reload's re-settle; pinned in
                // alm-cell-resettle.
                const reloadResettleWindow = /-edge-order-reload-receiver-received-7$/.test(command.commandId ?? '');
                // ordering-skips-told's second arrival waits out the latest give-up; pinned in
                // alm-conformance-ordering-skips-told.
                const giveUpWindow = /-ordering-skips-told-receiver-received-2$/.test(command.commandId ?? '');
                if (
                    durableOptInReceived1 || capacityReceived1 || fairnessWindow || pacedWindow || reloadResettleWindow ||
                    giveUpWindow
                ) {
                    continue;
                }
                expect({ windowMs: command.windowMs, timeoutMs: command.timeoutMs })
                    .toEqual(
                        pastExpiry
                            ? { windowMs: 10_000, timeoutMs: 11_000 }
                            : command.absent
                            ? { windowMs: 17_000, timeoutMs: 18_000 }
                            : { windowMs: 27_000, timeoutMs: 28_000 }
                    );
            }
        }
    });

    it('gives durable-opt-in\'s positive wait one more non-expiring send budget for the durable path (R-S3b-20)', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const received = toReceivedCommands(
                createAlmConformanceRecipes({ ...toConformanceInput(carrier), deadlineMs: ALM_CONFORMANCE_DEADLINE_MS })
            );
            const durableReceived1 = received.find((command) => command.commandId?.endsWith('durable-opt-in-receiver-received-1') === true);
            const baselineReceived1 = received.find((command) => command.commandId?.endsWith('delivery-baseline-receiver-received-1') === true);

            expect({ windowMs: durableReceived1?.windowMs, timeoutMs: durableReceived1?.timeoutMs }, carrier).toEqual({
                windowMs: ALM_CONFORMANCE_DEADLINE_MS + 2 * NON_EXPIRING_SEND_TIMEOUT_MS - RESPONSE_MARGIN_MS,
                timeoutMs: ALM_CONFORMANCE_DEADLINE_MS + 2 * NON_EXPIRING_SEND_TIMEOUT_MS
            });
            expect({ windowMs: baselineReceived1?.windowMs, timeoutMs: baselineReceived1?.timeoutMs }, carrier).toEqual({
                windowMs: ALM_CONFORMANCE_DEADLINE_MS + NON_EXPIRING_SEND_TIMEOUT_MS - RESPONSE_MARGIN_MS,
                timeoutMs: ALM_CONFORMANCE_DEADLINE_MS + NON_EXPIRING_SEND_TIMEOUT_MS
            });
        }
    });

    it('gives carrier acceptance the non-expiring send budget', () => {
        const lifecycle = createAlmConformanceRecipes(toConformanceInput('ws'))
            .find((scenario) => scenario.scenarioId === 'delivery-lifecycle');
        const commands = lifecycle?.sender.commands ?? [];
        const submitted = commands.find((command) =>
            command.kind === 'messages.observe' &&
            command.commandId?.endsWith('observe-transport-accepted-4') === true
        );
        const admitted = commands.find((command) =>
            command.kind === 'messages.observe' &&
            command.commandId?.endsWith('observe-admitted-2') === true
        );

        expect(submitted).toMatchObject({ timeoutMs: 10_000 });
        expect(admitted).toMatchObject({ timeoutMs: 3_000 });
    });

    it('asks for the logical receiver by its own name on every carrier, now that the RTC overlay tracks it', () => {
        const sendsOf = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            toRecipes(createAlmConformanceRecipes(toConformanceInput(carrier))).flatMap((recipe) =>
                recipe.commands.flatMap((command) => command.kind === 'messages.send' && !('replayOnCarrier' in command) ? [command] : [])
            );
        const submission = sendsOf('rtc').find((command) => command.commandId === 'alm-rtc-delivery-lifecycle-sender-send-1');

        expect(submission).toMatchObject({ ack: 'receiver' });
        expect(submission?.qos).toBeUndefined();
        for (const carrier of ['ws', 'rtc', 'rtc-with-ws-fallback'] as const) {
            const sends = sendsOf(carrier);
            expect(sends.some((command) => command.ack === 'receiver'), carrier).toBe(true);
            expect(sends.every((command) => command.qos === undefined), carrier).toBe(true);
        }
    });

    it('keeps reload, storage-unavailable, the checkpoint scenarios, the ordering scenarios and the takeover full-only while preserving the smoke scenarios', () => {
        expect(
            createAlmConformanceRecipes(toConformanceInput('ws'))
                .filter((scenario) => scenario.tags.includes('smoke'))
                .map((scenario) => scenario.scenarioId)
        ).toEqual([
            'volatile-default',
            'bounded-rejection',
            'deadline-expiry',
            'delivery-baseline',
            'delivery-lifecycle',
            'durable-opt-in',
            'server-originated',
            'paced-latest',
            'paced-newest-n',
            'paced-expiry',
            'paced-capacity',
            'paced-fairness',
            'paced-cancel',
            'paced-isolation-resources',
            'paced-isolation-lists'
        ]);
        expect(
            createAlmConformanceRecipes(toConformanceInput('rtc-with-ws-fallback'))
                .filter((scenario) => !scenario.tags.includes('smoke'))
                .map((scenario) => scenario.scenarioId)
        ).toEqual([
            'delivery-reload',
            'storage-unavailable',
            'checkpoint-recovery',
            'checkpoint-lag',
            'ordering-resync',
            'ordering-gap-repair',
            'repair-exhausted',
            'edge-order-stream',
            'edge-order-loss-stream',
            'edge-order-reload',
            'edge-order-late-join',
            'edge-order-unretried-loss-stream',
            'edge-order-supersedence',
            'edge-order-live-stream',
            'cross-carrier-duplicate',
            'not-yet-in-sync',
            'receipt-exhausted-fallback',
            'no-fallback-after-deadline',
            'hand-over-ws-leg-reorder',
            'hand-over-track-order',
            'hand-over-reload-checkpoint',
            'ws-unicast-receipt',
            'unicast-fallback',
            'server-command',
            ...VOLATILE_BOUND_KEYS,
            'ordered-track-rate',
            ...REPLY_ADDRESSED_KEYS_BY_CARRIER['rtc-with-ws-fallback'],
            'granted-rtc-revoked-publisher',
            ...TOPIC_POLICY_KEYS,
            'backpressure-hands-over',
            'receipted-audience',
            'receipted-audience',
            'receipted-audience',
            'receipted-audience',
            'receipted-audience',
            'fenced-catch-up',
            'left-sender-own-refusal',
            'hand-over-left-out',
            'hand-over-late-joiner',
            'hand-over-frozen-unsubscribed',
            ...AUDIENCE_KEYS,
            ...LEADER_ACK_KEYS_BY_CARRIER['rtc-with-ws-fallback'],
            ...CLAIM_KEYS_BY_CARRIER['rtc-with-ws-fallback'],
            FAST_KEY,
            'durable-takeover',
            ...FOUR_ROLE_KEYS,
            ...ROOM_RTC_KEYS
        ]);
        expect(
            createAlmConformanceRecipes(toConformanceInput('rtc')).map((scenario) => scenario.tags)
        ).toEqual([
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            // The edge order cells after the swapped stream.
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            // The server command refused at its call, after the WS unicast receipt.
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ...REPLY_ADDRESSED_KEYS_BY_CARRIER.rtc.map(() => ['full']),
            // The paced cells, after the volatile bound cells and the correlated reply.
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['smoke', 'full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            ['full'],
            // The granted rtc cells.
            ...[...GRANTED_RTC_TWO_AGENT_KEYS, GRANTED_RTC_PRINCIPAL_KEY, ...GRANTED_RTC_THREE_AGENT_KEYS].map(() => ['full']),
            // The topic-policy cells.
            ...TOPIC_POLICY_KEYS.map(() => ['full']),
            // The topic subscription cells, now that a receipted granted send rides rtc.
            ...FOUR_ROLE_KEYS.map(() => ['full']),
            // The room frame proof cells, after the granted cells that keep the room's topology.
            ...ROOM_RTC_KEYS.map(() => ['full']),
            // The receipted relay-path cell, after the granted relay cells.
            ['full'],
            // The gap renewal cells, after the granted relay cells.
            ...RELAYED_GAP_RENEWAL_KEYS.map(() => ['full']),
            // The fast cell, after the claim refused on rtc.
            ['full']
        ]);
    });

    // ws-then-rtc is unreachable (D56): no carrier admits a message its other carrier still owns, so only rtc-then-ws runs.
    it('runs the cross-carrier duplicate in rtc-then-ws only, over the fallback carrier only, in the full scope', () => {
        const recipeIds = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            toRecipes(
                createAlmConformanceRecipes(toConformanceInput(carrier))
                    .filter((scenario) => scenario.scenarioId === 'cross-carrier-duplicate')
                    .filter((scenario) => !scenario.tags.includes('smoke'))
            ).map((recipe) => recipe.recipeId);

        expect(recipeIds('rtc-with-ws-fallback')).toEqual([
            'alm-rtc-with-ws-fallback-cross-carrier-duplicate-rtc-then-ws-sender',
            'alm-rtc-with-ws-fallback-cross-carrier-duplicate-rtc-then-ws-receiver'
        ]);
        expect(recipeIds('rtc')).toEqual([]);
        expect(recipeIds('ws')).toEqual([]);
    });

    it('replays the first RTC send on WS and never polls the replayed handle', () => {
        const [rtcThenWs, ...others] = createAlmConformanceRecipes(toConformanceInput('rtc-with-ws-fallback'))
            .filter((scenario) => scenario.scenarioId === 'cross-carrier-duplicate');
        const sendsOf = (scenario: AlmConformanceScenario | undefined) => toSendShapes(scenario?.sender.commands ?? []);

        expect(sendsOf(rtcThenWs)).toEqual([
            { carrier: 'rtc', replayOnCarrier: undefined, handleId: 'alm-rtc-with-ws-fallback-cross-carrier-duplicate-rtc-then-ws-send-1' },
            {
                carrier: undefined,
                replayOnCarrier: { handleId: 'alm-rtc-with-ws-fallback-cross-carrier-duplicate-rtc-then-ws-send-1', carrier: 'ws' },
                handleId: undefined
            }
        ]);
        expect(others).toEqual([]);
        const observed = (rtcThenWs?.sender.commands ?? []).flatMap((command) => command.kind === 'messages.observe' ? command.state : []);
        expect(observed).not.toContain('acknowledged');
        expect(rtcThenWs?.receiver.commands.filter((command) => command.kind === 'messages.received'))
            .toMatchObject([{ count: 1, absent: false }, { count: 2, absent: true }]);
    });

    it('runs ordering-resync over every carrier in the full scope, with its identities distinct per carrier', () => {
        const orderingOf = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            createAlmConformanceRecipes(toConformanceInput(carrier)).filter((scenario) => scenario.scenarioId === 'ordering-resync');
        const idsOf = (scenario: AlmConformanceScenario) =>
            toRecipes([scenario]).flatMap((recipe) => [recipe.recipeId, ...recipe.commands.flatMap((command) => command.commandId ?? [])]);

        const scenarios = ALM_CONFORMANCE_CARRIERS.flatMap(orderingOf);
        expect(scenarios.map((scenario) => scenario.tags)).toEqual(ALM_CONFORMANCE_CARRIERS.map(() => ['full']));
        const ids = scenarios.flatMap(idsOf);
        expect(new Set(ids).size).toBe(ids.length);
        expect(orderingOf('ws')[0]?.sender.commands.filter((command) => command.kind === 'messages.send')).toMatchObject([
            { carrier: 'ws', reliability: 'at-least-once', orderingKey: 'alm-ws-ordering-resync', seq: 1 },
            { carrier: 'ws', reliability: 'at-least-once', orderingKey: 'alm-ws-ordering-resync', seq: 300 }
        ]);
    });

    it('waits for the resync verdict where it is made: the relay\'s NACK at the ws sender, the receiver\'s own over RTC', () => {
        const orderingOf = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            createAlmConformanceRecipes(toConformanceInput(carrier)).find((scenario) => scenario.scenarioId === 'ordering-resync');
        const receiverTail = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            (orderingOf(carrier)?.receiver.commands ?? []).slice(0, -1).filter((command) => ['messages.received', 'wait'].includes(command.kind));

        expect((orderingOf('ws')?.sender.commands ?? []).slice(-2, -1)).toEqual([{
            kind: 'wait',
            commandId: 'alm-ws-ordering-resync-sender-relay-resync-nack',
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.outbound_diagnostics',
                payloadPath: 'data',
                contains: '"typeId":"al.control.nack.v5","targetMsgId":"{resultCache.alm-ws-ordering-resync-sender-send-2.value.msgId}",' +
                    '"outcome":"committed"',
                sinceCommandIdPrefix: 'alm-ws-ordering-resync-sender-'
            },
            timeoutMs: 27_000
        }]);
        expect(receiverTail('ws')).toMatchObject([
            { kind: 'messages.received', count: 1, absent: false },
            { kind: 'messages.received', count: 2, absent: true }
        ]);
        for (const carrier of ['rtc', 'rtc-with-ws-fallback'] as const) {
            // The sender waits for no verdict: its one wait is the refill of the track's bucket before the gap.
            expect(
                orderingOf(carrier)?.sender.commands.filter((command) => command.kind === 'wait').map(({ commandId }) => commandId),
                carrier
            ).toEqual([`alm-${carrier}-ordering-resync-sender-ordered-track-refill-held-gap`]);
            expect(receiverTail(carrier), carrier).toMatchObject([
                { kind: 'messages.received', count: 1, absent: false },
                {
                    kind: 'wait',
                    commandId: `alm-${carrier}-ordering-resync-receiver-resync-outcome`,
                    match: {
                        kind: 'diagnostic',
                        topic: INBOUND_DIAGNOSTICS_TOPIC,
                        payloadPath: 'data',
                        contains: `"typeId":"alm.conformance.${carrier}.ordering-resync","carrier":"rtc","outcome":"not-handled",` +
                            '"reason":"resync-required"'
                    },
                    timeoutMs: 27_000
                },
                { kind: 'messages.received', count: 2, absent: true }
            ]);
        }
    });

    it('runs the not-yet-in-sync expiry over the RTC carriers only, in the full scope', () => {
        const recipeIds = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
            toRecipes(
                createAlmConformanceRecipes(toConformanceInput(carrier))
                    .filter((scenario) => scenario.scenarioId === 'not-yet-in-sync')
                    .filter((scenario) => !scenario.tags.includes('smoke'))
            ).map((recipe) => recipe.recipeId);

        for (const carrier of ['rtc', 'rtc-with-ws-fallback'] as const) {
            expect(recipeIds(carrier)).toEqual([
                `alm-${carrier}-not-yet-in-sync-expires-sender`,
                `alm-${carrier}-not-yet-in-sync-expires-receiver`
            ]);
        }
        expect(recipeIds('ws')).toEqual([]);
    });

    it('sends above every snapshot the group reaches with no in-scenario request, and observes the expiry', () => {
        const expires = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((scenario) => scenario.scenarioId === 'not-yet-in-sync');
        const commands = expires?.sender.commands ?? [];

        expect(commands.find((command) => command.kind === 'messages.send'))
            .toMatchObject({ carrier: 'rtc', minSnapshotVersion: { absolute: 999_999 }, ack: 'receiver', ttlMs: 7_500 });
        expect(commands.filter((command) => command.kind === 'http.request').map((command) => command.commandId)).toEqual([
            'alm-rtc-not-yet-in-sync-expires-sender-ensure-group',
            'alm-rtc-not-yet-in-sync-expires-sender-ensure-member'
        ]);
        expect(commands.flatMap((command) => command.kind === 'messages.observe' ? [command.state] : []))
            .toEqual([AL_DELIVERY_ADMITTED_STATES, ['expired']]);
    });

    it('waits for the receiver\'s not-yet-in-sync refusal over RTC, then for absence past expiry', () => {
        const expires = createAlmConformanceRecipes(toConformanceInput('rtc-with-ws-fallback'))
            .find((scenario) => scenario.scenarioId === 'not-yet-in-sync');

        expect((expires?.receiver.commands ?? []).slice(-3, -1)).toMatchObject([
            {
                kind: 'wait',
                match: {
                    kind: 'diagnostic',
                    topic: 'rallar.browser.alm.inbound_diagnostics',
                    payloadPath: 'data',
                    contains: '"typeId":"alm.conformance.rtc-with-ws-fallback.not-yet-in-sync-expires",' +
                        '"carrier":"rtc","outcome":"rejected","reason":"not-yet-in-sync'
                },
                timeoutMs: 27_000
            },
            { kind: 'messages.received', count: 1, absent: true, windowMs: 10_000 }
        ]);
    });

    it('keeps the delivery baseline\'s storage reading as evidence without asserting a total (the default is volatile)', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const baseline = createAlmConformanceRecipes(toConformanceInput(carrier))
                .find((scenario) => scenario.scenarioId === 'delivery-baseline')!;
            expect(baseline.sender.commands.some((command) => command.kind === 'storage.counters'), carrier).toBe(true);
            expect(
                baseline.sender.commands.some((command) => command.kind === 'assert' && command.source.endsWith('.value.total')),
                carrier
            ).toBe(false);
        }
    });

    // Review m3: a window that opens after the send, or reads before the arrival, would pass its zero vacuously.
    it.each(ALM_CONFORMANCE_CARRIERS)('opens each storage window before the send and reads it after the outcome over %s', (carrier) => {
        const indexOf = (recipe: RallarBlackBoxTestRecipe, suffix: string) =>
            recipe.commands.findIndex((command) => command.commandId?.endsWith(suffix) === true);
        for (const scenarioId of ['volatile-default', 'durable-opt-in']) {
            const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
                .find((candidate) => candidate.scenarioId === scenarioId)!;
            const outcome = scenarioId === 'volatile-default' ? '-observe-acknowledged-1' : '-receipts-1';
            const sender = ['-storage-window-open', '-send-1', outcome, '-storage-window']
                .map((suffix) => indexOf(scenario.sender, suffix));
            const receiver = ['-storage-window-open', '-received-1', '-storage-window']
                .map((suffix) => indexOf(scenario.receiver, suffix));
            for (const indices of [sender, receiver]) {
                expect(indices.every((index) => index >= 0), `${scenarioId} ${indices.join(',')}`).toBe(true);
                expect(indices, scenarioId).toEqual([...indices].sort((left, right) => left - right));
            }
        }
    });

    // A connect after the prologue re-enters the page's room presence, which re-plans the room's layout: over an RTC
    // carrier a page that sends afterwards waits for its ready peers first, so its links to every peer stand again.
    it.each(ALM_CONFORMANCE_CARRIERS.filter((carrier) => carrier !== 'ws'))(
        'waits for ready peers at every connect after a page\'s prologue that the page sends after over %s',
        (carrier) => {
            const recipes = toAllRoleRecipes(createAlmConformanceRecipes(toConformanceInput(carrier)));
            const reentries = recipes.flatMap((recipe) => {
                const commands = toNestedCommands(recipe.commands);
                const connects = commands.flatMap((command, index) => command.kind === 'rtc.connect' ? [{ command, index }] : []);
                return connects.slice(1).filter(({ index }) => commands.slice(index + 1).some((command) => isRallarBlackBoxTestMessagesSendCommand(command)));
            });

            expect(reentries.length).toBeGreaterThan(0);
            expect(
                reentries.filter(({ command }) => command.kind === 'rtc.connect' && command.readiness === undefined)
                    .map(({ command }) => command.commandId)
            ).toEqual([]);
        }
    );

    // A refusal, an admission or an elapsed window says nothing of another control's commit: a receipt read is ordered
    // by its own fact.
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'reads a receipt whose recipient lists a role asserts only after an event that settles them over %s: a terminal observe of the handle, or the committed admission of the control that confirms recipients of its send',
        (carrier) => {
            const recipes = toAllRoleRecipes(createAlmConformanceRecipes(toConformanceInput(carrier)));
            const listReads = recipes.flatMap((recipe) => {
                const commands = toNestedCommands(recipe.commands);
                return commands.flatMap((read, readIndex) => {
                    const listAssertions = commands.filter((command): command is RallarBlackBoxTestAssertCommand =>
                        command.kind === 'assert' && command.source.startsWith(`resultCache.${read.commandId}.value.`) &&
                        command.source.includes('RecipientPeerIds')
                    );
                    if (read.kind !== 'messages.receipts' || listAssertions.length === 0) {
                        return [];
                    }
                    const sendIndex = commands.findIndex((command) => isRallarBlackBoxTestMessagesSendCommand(command) && command.handleId === read.handleId);
                    const listRead = { carrier, handleId: read.handleId, sendId: commands[sendIndex]?.commandId ?? '', listAssertions };
                    const settled = sendIndex >= 0 &&
                        commands.slice(sendIndex + 1, readIndex).some((command) => settlesReceiptListRead(command, listRead));
                    return [[read.commandId, settled] as const];
                });
            });
            expect(listReads.length).toBeGreaterThan(0);
            expect(listReads.filter(([, settled]) => !settled).map(([commandId]) => commandId)).toEqual([]);
        }
    );

    it('counts one recipient\'s committed ACK as settling a read that requires at most one confirmed recipient, and the server\'s complete receipt as settling any', () => {
        const confirmedAtLeast = (expected: number): RallarBlackBoxTestAssertCommand => ({
            kind: 'assert',
            commandId: 'assert-confirmed',
            source: 'resultCache.read.value.confirmedRecipientPeerIds.length',
            operator: 'gte',
            expected
        });
        const committed = (typeId: string, phase: string): RallarBlackBoxTestWaitCommand => ({
            kind: 'wait',
            commandId: 'confirmation',
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.inbound',
                contains: `"typeId":"${typeId}","targetMsgId":"{resultCache.send.value.msgId}","outcome":"committed"${phase}`
            },
            timeoutMs: 1_000
        });
        const ack = committed(AL_CONTROL_ACK_TYPE_ID, '');
        const receipt = committed(AL_CONTROL_RECEIPT_TYPE_ID, ',"reason":"none","phase":"complete"');
        const read = (carrier: AlmConformanceCarrier, expected: number) => ({
            carrier,
            handleId: 'handle',
            sendId: 'send',
            listAssertions: [confirmedAtLeast(expected)]
        });

        expect(settlesReceiptListRead(ack, read('rtc', 1))).toBe(true);
        expect(settlesReceiptListRead(ack, read('rtc', 2))).toBe(false);
        expect(settlesReceiptListRead(ack, read('rtc-with-ws-fallback', 2))).toBe(false);
        expect(settlesReceiptListRead(receipt, read('ws', 2))).toBe(true);
    });

    describe('receipted-audience scenarios (three agents)', () => {
        const receiptedOf = (carrier: CreateAlmConformanceRecipesInput['carrier'], key: string) => {
            const scenario = createAlmConformanceRecipes(toConformanceInput(carrier)).find((candidate) => candidate.scenarioKey === key);
            if (scenario?.recipientB === undefined) {
                throw new Error(`${carrier} ${key} must declare recipient-b.`);
            }
            return { ...scenario, recipientB: scenario.recipientB };
        };
        const bodyOf = (recipe: RallarBlackBoxTestRecipe) =>
            recipe.commands.slice(recipe.commands.findIndex((command) => command.kind === 'rtc.connect') + 1, -1);
        const shapeOf = (command: RallarBlackBoxTestCommand) =>
            command.kind === 'fault.inject'
                ? toFaultInjectShape(command)
                : command.kind === 'wait'
                ? `wait:${command.match.kind}${command.absent === true ? ':absent' : ''}`
                : command.kind === 'messages.received'
                ? `received:${command.count}${command.absent === true ? ':absent' : ''}`
                : command.kind;

        it('reads every receipt only after the scenario window and the ending of its handle, pinning its mode and the length of each recipient list', () => {
            // expected = confirmed + unconfirmed + outside the audience
            const tails = {
                'aggregated-receipt': ['acknowledged', 2, 2, 0, 0],
                'unknown-ack-version': ['acknowledged', 2, 2, 0, 0],
                'unsigned-ack-refused': ['acknowledged', 2, 2, 0, 0],
                'forged-recipient-ack': ['acknowledged', 2, 2, 0, 0],
                'frozen-audience-membership': ['expired', 2, 1, 1, 0]
            } as const;
            for (const [key, [ending, expected, confirmed, unconfirmed, outside]] of Object.entries(tails)) {
                const tail = receiptedOf('rtc', key).sender.commands.slice(-10, -1);
                expect(tail.map(shapeOf), key).toEqual([
                    'received:1:absent',
                    'messages.observe',
                    'messages.receipts',
                    'assert',
                    'assert',
                    'assert',
                    'assert',
                    'assert',
                    'assert'
                ]);
                expect(tail.flatMap((command) => command.kind === 'messages.observe' ? command.state : []), key)
                    .toEqual([ending]);
                expect(tail.flatMap((command) => command.kind === 'assert' ? [command.expected] : []), key)
                    .toEqual([ending, 'receiver', expected, confirmed, unconfirmed, outside]);
            }
            const retryCounts = (carrier: CreateAlmConformanceRecipesInput['carrier']) =>
                receiptedOf(carrier, 'missing-recipient-retry').sender.commands.flatMap((command) =>
                    command.kind === 'assert' && command.source.includes('RecipientPeerIds') ? [command.expected] : []
                );
            expect(retryCounts('ws')).toEqual([2, 1, 1, 0]);
            expect(retryCounts('rtc')).toEqual([2, 2, 0, 0]);
            expect(retryCounts('rtc-with-ws-fallback')).toEqual([2, 2, 0, 0]);
        });

        it.each(
            [
                ['ws', 'expired', 'acknowledged'],
                ['rtc', 'acknowledged', 'expired'],
                ['rtc-with-ws-fallback', 'acknowledged', 'expired']
            ] as const
        )('ends the %s retry receipt %s and fails it when the handle reads %s', async (carrier, ending, other) => {
            const sender = receiptedOf(carrier, 'missing-recipient-retry').sender;
            const receiptsAt = sender.commands.findIndex((command) => command.kind === 'messages.receipts');
            const lists = carrier === 'ws'
                ? { expected: ['r', 'b'], confirmed: ['r'], unconfirmed: ['b'] }
                : { expected: ['r', 'b'], confirmed: ['r', 'b'], unconfirmed: [] };
            const readTail = async (state: string) => {
                const runtime = createDefaultRallarBlackBoxTestRuntime({
                    commandRunner: (command) =>
                        command.kind === 'messages.receipts'
                            ? {
                                status: 'ok',
                                value: {
                                    state,
                                    receiptMode: 'receiver',
                                    expectedRecipientPeerIds: lists.expected,
                                    confirmedRecipientPeerIds: lists.confirmed,
                                    unconfirmedRecipientPeerIds: lists.unconfirmed,
                                    refusedRecipientPeerIds: [],
                                    outsideAudienceRecipientPeerIds: []
                                }
                            }
                            : undefined
                });
                const tail = { ...sender, commands: sender.commands.slice(receiptsAt, -1) };
                return (await runtime.run({ kind: 'recipe.run', recipe: tail })).ok;
            };

            expect(await readTail(ending)).toBe(true);
            expect(await readTail(other)).toBe(false);
        });

        it('ends the frozen-audience receipt expired and every completing receipt acknowledged, on every carrier', () => {
            const endingOf = (carrier: CreateAlmConformanceRecipesInput['carrier'], key: string) =>
                receiptedOf(carrier, key).sender.commands.flatMap((command) =>
                    command.kind === 'assert' && command.source.endsWith('receipts-1.value.state') ? [command.expected] : []
                );
            for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                expect(endingOf(carrier, 'frozen-audience-membership'), carrier).toEqual(['expired']);
                expect(endingOf(carrier, 'aggregated-receipt'), carrier).toEqual(['acknowledged']);
            }
            expect(endingOf('rtc', 'unknown-ack-version')).toEqual(['acknowledged']);
        });

        it('scopes each unknown-ack-version wait to its own carrier, so a combined recipe cannot match an earlier carrier', () => {
            const waitsOf = (carrier: CreateAlmConformanceRecipesInput['carrier']) => {
                const scenario = receiptedOf(carrier, 'unknown-ack-version');
                const arrival = bodyOf(scenario.recipientB).find((command) => command.kind === 'wait');
                const control = bodyOf(scenario.recipientB).find((command) => command.kind === 'messages.control');
                const refusal = scenario.sender.commands.find((command) =>
                    command.kind === 'wait' && command.match.contains?.includes('al.control.ack.v2') === true
                );
                return {
                    arrival: arrival?.kind === 'wait' ? JSON.stringify(arrival.match.equals) : undefined,
                    controlMsgId: control?.kind === 'messages.control' ? control.msgId : undefined,
                    refusal: refusal?.kind === 'wait' ? refusal.match.contains : undefined
                };
            };
            const rtc = waitsOf('rtc');
            const fallback = waitsOf('rtc-with-ws-fallback');

            expect(rtc.arrival).not.toBe(fallback.arrival);
            expect(rtc.controlMsgId).not.toBe(fallback.controlMsgId);
            expect(rtc.refusal).toContain('"msgId":"alm-rtc-unknown-ack-version-retired-ack-');
            expect(fallback.refusal).toContain('"msgId":"alm-rtc-with-ws-fallback-unknown-ack-version-retired-ack-');
        });

        it('holds the ACK of recipient-b until the retried copy arrives, over RTC from the origin and over ws from the server\'s live resend', () => {
            // Over ws the resent copy reaches recipient-b alone, as a duplicate that draws no ACK, so the receipt of the
            // short-lived send ends expired with recipient-b unconfirmed (limit 7 of the WS server README).
            expect(bodyOf(receiptedOf('rtc', 'missing-recipient-retry').recipientB).map(shapeOf))
                .toEqual(['fault.inject:rtc:until-cleared', 'received:1', 'wait:diagnostic', 'fault.inject:rtc:0']);
            expect(bodyOf(receiptedOf('ws', 'missing-recipient-retry').recipientB).map(shapeOf))
                .toEqual(['fault.inject:ws:until-cleared', 'received:1', 'wait:diagnostic', 'fault.inject:ws:0']);
            expect(receiptedOf('ws', 'missing-recipient-retry').sender.commands).toContainEqual(
                expect.objectContaining({ kind: 'messages.send', ack: 'all-logical-recipients', ttlMs: 7_500 })
            );
            for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                expect(bodyOf(receiptedOf(carrier, 'missing-recipient-retry').receiver).map(shapeOf), carrier)
                    .toEqual(['received:1', 'wait:diagnostic:absent']);
            }
        });

        it('answers the send with a raw retired ACK over the rtc leg, admitted, and waits for the origin to refuse it unsupported', () => {
            const scenario = receiptedOf('rtc-with-ws-fallback', 'unknown-ack-version');
            const arrival = '{resultCache.alm-rtc-with-ws-fallback-unknown-ack-version-recipient-b-received-send-1.value.event.payload';
            expect(bodyOf(scenario.recipientB)).toMatchObject([
                { kind: 'wait', commandId: 'alm-rtc-with-ws-fallback-unknown-ack-version-recipient-b-received-send-1' },
                {
                    kind: 'messages.control',
                    commandId: 'alm-rtc-with-ws-fallback-unknown-ack-version-recipient-b-unknown-ack-version-1',
                    carrier: 'rtc',
                    typeId: 'al.control.ack.v2',
                    msgId: `alm-rtc-with-ws-fallback-unknown-ack-version-retired-ack-${arrival}.data.msgId}`,
                    ackedMsgId: `${arrival}.data.msgId}`,
                    toPeerId: `${arrival}.senderId}`
                },
                {
                    kind: 'assert',
                    source: 'resultCache.alm-rtc-with-ws-fallback-unknown-ack-version-recipient-b-unknown-ack-version-1.value.verdict',
                    operator: 'equals',
                    expected: 'admitted'
                },
                { kind: 'messages.received', count: 2, absent: true }
            ]);
            expect(scenario.sender.commands).toContainEqual(expect.objectContaining({
                kind: 'wait',
                match: expect.objectContaining({
                    topic: INBOUND_DIAGNOSTICS_TOPIC,
                    contains: '"msgId":"alm-rtc-with-ws-fallback-unknown-ack-version-retired-ack-' +
                        '{resultCache.alm-rtc-with-ws-fallback-unknown-ack-version-sender-send-1.value.msgId}",' +
                        '"typeId":"al.control.ack.v2","carrier":"rtc","outcome":"rejected","reason":"unsupported"'
                })
            }));
        });

        it('answers the send with an unsigned v3 ACK over the rtc leg, admitted, and waits for the origin to refuse its proof missing-proof', () => {
            for (const carrier of ['rtc', 'rtc-with-ws-fallback'] as const) {
                const scenario = receiptedOf(carrier, 'unsigned-ack-refused');
                const arrival = `{resultCache.alm-${carrier}-unsigned-ack-refused-recipient-b-received-send-1.value.event.payload`;
                const body = bodyOf(scenario.recipientB);
                expect(body).toMatchObject([
                    { kind: 'wait' },
                    {
                        kind: 'messages.control',
                        carrier: 'rtc',
                        typeId: 'al.control.ack.v3',
                        msgId: `alm-${carrier}-unsigned-ack-refused-unsigned-ack-${arrival}.data.msgId}`,
                        ackedMsgId: `${arrival}.data.msgId}`,
                        toPeerId: `${arrival}.senderId}`
                    },
                    { kind: 'assert', expected: 'admitted' },
                    { kind: 'messages.received', count: 2, absent: true }
                ]);
                expect(body[1]).not.toHaveProperty('logicalRecipientPeerId');
            }
            expect(receiptedOf('rtc', 'unsigned-ack-refused').sender.commands).toContainEqual(expect.objectContaining({
                kind: 'wait',
                match: expect.objectContaining({
                    topic: 'rallar.browser.alm.outbound_diagnostics',
                    contains: '"msgId":"alm-rtc-unsigned-ack-refused-unsigned-ack-' +
                        '{resultCache.alm-rtc-unsigned-ack-refused-sender-send-1.value.msgId}",' +
                        '"typeId":"al.control.ack.v3",' +
                        '"targetMsgId":"{resultCache.alm-rtc-unsigned-ack-refused-sender-send-1.value.msgId}",' +
                        '"outcome":"rejected","reason":"',
                    payloadFields: { 'data.kind': 'control-admission', 'data.proofRefusal': 'missing-proof' }
                })
            }));
        });

        it('has the receiver forge recipient-b\'s ACK from its cue while recipient-b holds its own until the sender read the receipt mid-window', () => {
            const scenario = receiptedOf('rtc', 'forged-recipient-ack');
            const forgery = bodyOf(scenario.receiver).find((command) => command.kind === 'messages.control');
            expect(forgery).toMatchObject({
                kind: 'messages.control',
                typeId: 'al.control.ack.v3',
                logicalRecipientPeerId: '{resultCache.alm-rtc-forged-recipient-ack-cues-receiver-cue-victim-received.value.event.payload.senderId}'
            });
            expect(bodyOf(scenario.recipientB).map(shapeOf)).toEqual([
                'fault.inject:rtc:until-cleared',
                'messages.send',
                'messages.observe',
                'wait:message',
                'messages.send',
                'messages.observe',
                'received:1',
                'wait:message',
                'fault.inject:rtc:0'
            ]);
            const cueSends = [scenario.sender, scenario.receiver, scenario.recipientB].flatMap((recipe) =>
                recipe.commands.filter(isRallarBlackBoxTestMessagesSendCommand).filter((command) => command.commandId?.includes('-cue-') === true)
            );
            expect(cueSends.length).toBeGreaterThan(0);
            for (const command of cueSends) {
                expect(command.typeId, command.commandId).toMatch(/\.forged-recipient-ack-cues$/);
            }
            const indexOf = (suffix: string) => scenario.sender.commands.findIndex((command) => command.commandId?.endsWith(suffix) === true);
            const refusal = scenario.sender.commands.findIndex((command) =>
                command.kind === 'wait' && command.match.kind === 'diagnostic' &&
                command.match.payloadFields?.['data.proofRefusal'] === 'missing-proof'
            );
            const midWindow = indexOf('-sender-receipts-mid-window');
            const release = indexOf('-sender-cue-release');
            expect(refusal).toBeGreaterThan(-1);
            expect(scenario.sender.commands[midWindow]?.kind).toBe('messages.receipts');
            expect(refusal).toBeLessThan(midWindow);
            expect(midWindow).toBeLessThan(release);
            // The pin describes the receipt the handle ended in: the last read of the pinned handle is the window read.
            const [pin] = readAlmReceiptRolesEntries(scenario.sender);
            const pinnedReads = scenario.sender.commands.filter((command) => command.kind === 'messages.receipts' && command.handleId === pin?.handleId);
            expect(pinnedReads.map((command) => command.commandId)).toEqual([
                'alm-rtc-forged-recipient-ack-sender-receipts-mid-window',
                'alm-rtc-forged-recipient-ack-sender-receipts-1'
            ]);
            for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                const keys = createAlmConformanceRecipes(toConformanceInput(carrier)).map((candidate) => candidate.scenarioKey);
                expect(keys.includes('forged-recipient-ack'), carrier).toBe(carrier === 'rtc');
            }
        });

        // The refusal of a proofless ACK runs before any await, so it can overtake the commit of the genuine one.
        it('reads the forged-ACK receipt mid-window only once its own page committed the receiver\'s genuine ACK of the send, in the cell\'s history', () => {
            const sender = receiptedOf('rtc', 'forged-recipient-ack').sender.commands;
            const indexOf = (suffix: string) => sender.findIndex((command) => command.commandId?.endsWith(suffix) === true);
            const genuine = indexOf('-sender-genuine-ack-admitted-1');
            expect(sender[genuine]).toEqual({
                kind: 'wait',
                commandId: 'alm-rtc-forged-recipient-ack-sender-genuine-ack-admitted-1',
                match: {
                    kind: 'diagnostic',
                    topic: 'rallar.browser.alm.outbound_diagnostics',
                    payloadPath: 'data',
                    contains: '"typeId":"al.control.ack.v3",' +
                        '"targetMsgId":"{resultCache.alm-rtc-forged-recipient-ack-sender-send-1.value.msgId}","outcome":"committed"',
                    sinceCommandIdPrefix: 'alm-rtc-forged-recipient-ack-sender-'
                },
                timeoutMs: expect.any(Number)
            });
            const send = indexOf('-sender-send-1');
            expect(send).toBeGreaterThan(-1);
            expect(indexOf('-sender-forged-recipient-ack-refused')).toBe(genuine - 1);
            expect(indexOf('-sender-receipts-mid-window')).toBe(genuine + 1);
            expect(send).toBeLessThan(genuine);
        });

        // A refused raw ACK says nothing of the genuine ones, and the window only lets time pass.
        it.each(
            [
                ['rtc', 'unknown-ack-version', 'unknown-ack-version-refused'],
                ['rtc', 'unsigned-ack-refused', 'unsigned-ack-refused'],
                ['rtc-with-ws-fallback', 'unknown-ack-version', 'unknown-ack-version-refused'],
                ['rtc-with-ws-fallback', 'unsigned-ack-refused', 'unsigned-ack-refused']
            ] as const
        )('reads the %s %s receipt after the refusal and the window only once its handle is acknowledged', (carrier, key, refusal) => {
            const sender = receiptedOf(carrier, key).sender.commands;
            const prefix = `alm-${carrier}-${key}-sender-`;
            const indexOf = (name: string) => sender.findIndex((command) => command.commandId === `${prefix}${name}`);
            const observe = indexOf('observe-acknowledged-1');
            expect(sender[observe]).toEqual({
                kind: 'messages.observe',
                commandId: `${prefix}observe-acknowledged-1`,
                connection: expect.any(String),
                handleId: `alm-${carrier}-${key}-send-1`,
                state: ['acknowledged'],
                timeoutMs: expect.any(Number)
            });
            expect(indexOf(refusal)).toBeGreaterThan(-1);
            expect(indexOf(refusal)).toBeLessThan(indexOf('received-self-1'));
            expect(indexOf('received-self-1')).toBe(observe - 1);
            expect(indexOf('receipts-1')).toBe(observe + 1);
        });

        it('reshapes the room into a path, has the sender and the owner each send a non-granted receipted multicast and read its own receipt after its window, and resets the config after both read', () => {
            const scenario = receiptedOf('rtc', 'receipted-relay-path');
            const cellTypeId = 'alm.conformance.rtc.receipted-relay-path';
            const receiver = bodyOf(scenario.receiver);
            // The owner subscribes to the cues first, then PUTs the path.
            expect(receiver.slice(0, 2).map((command) => command.metadata?.cellArming)).toEqual(['cue-subscription', 'cue-subscription']);
            expect(receiver[2]).toMatchObject({
                kind: 'http.request',
                request: { method: 'PUT', body: { config: { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 } } }
            });
            expect(receiver.at(-1)).toMatchObject({ kind: 'http.request', request: { method: 'DELETE' } });
            expect(receiver.at(-1)).not.toHaveProperty(['request', 'body']);
            const indexOf = (recipe: RallarBlackBoxTestRecipe, suffix: string) =>
                recipe.commands.findIndex((command) => command.commandId?.endsWith(suffix) === true);
            for (const recipe of [scenario.sender, scenario.receiver]) {
                const cellSends = recipe.commands.filter(isRallarBlackBoxTestMessagesSendCommand)
                    .filter((command) => command.typeId === cellTypeId);
                expect(cellSends, recipe.recipeId).toEqual([
                    expect.objectContaining({ ack: 'all-logical-recipients', topicId: CONFORMANCE_TOPIC_ID })
                ]);
                const received = recipe.commands.filter((command): command is RallarBlackBoxTestMessagesReceivedCommand =>
                    command.kind === 'messages.received' && command.typeId === cellTypeId
                );
                expect(received.map((command) => [command.count, command.absent === true]), recipe.recipeId)
                    .toEqual([[1, false], [2, true]]);
                expect(received[1]?.commandId, recipe.recipeId).toBe(`${recipe.recipeId}-received-self-1`);
                expect(recipe.commands.filter((command) => command.kind === 'health'), recipe.recipeId)
                    .toEqual([expect.objectContaining({ commandId: `${recipe.recipeId}-overlay-next-hops` })]);
                const absence = indexOf(recipe, '-received-self-1');
                const reads = recipe.commands.filter((command) => command.kind === 'messages.receipts');
                expect(reads, recipe.recipeId).toHaveLength(1);
                const read = recipe.commands.indexOf(reads[0]!);
                expect(read, recipe.recipeId).toBeGreaterThan(absence);
                expect(
                    recipe.commands.slice(read + 1, read + 7).map((command) => command.kind === 'assert' ? command.expected : command.kind),
                    recipe.recipeId
                ).toEqual(['acknowledged', 'receiver', 2, 2, 0, 0]);
            }
            const recipientB = bodyOf(scenario.recipientB);
            expect(recipientB.filter((command) => command.kind === 'messages.send')).toEqual([]);
            expect(recipientB.filter((command) => command.kind === 'health'))
                .toEqual([expect.objectContaining({ commandId: `${scenario.recipientB.recipeId}-overlay-next-hops` })]);
            expect(recipientB.filter((command) => command.kind === 'messages.received').map(shapeOf))
                .toEqual(['received:2', 'received:3:absent']);
            expect(shapeOf(recipientB.at(-1)!)).toBe('received:3:absent');
            // Each origin sends only once both origins listen: the owner after it sent `start`, the sender after it heard it.
            const ownerStart = indexOf(scenario.receiver, '-receiver-cue-start');
            expect(scenario.receiver.commands[ownerStart]?.kind).toBe('messages.send');
            expect(ownerStart).toBeGreaterThan(-1);
            expect(indexOf(scenario.receiver, '-receiver-send-1')).toBeGreaterThan(ownerStart);
            const senderStart = indexOf(scenario.sender, '-sender-cue-start-received');
            expect(senderStart).toBeGreaterThan(-1);
            expect(indexOf(scenario.sender, '-sender-send-1')).toBeGreaterThan(senderStart);
            // The owner resets the path only after its own receipt assertions and the sender's `sender-read` cue.
            const ownerAsserts = scenario.receiver.commands.map((command, index) => command.kind === 'assert' ? index : -1);
            const senderRead = indexOf(scenario.receiver, '-receiver-cue-sender-read-received');
            const reset = indexOf(scenario.receiver, '-receiver-topology-reset');
            expect(senderRead).toBeGreaterThan(Math.max(...ownerAsserts));
            expect(reset).toBeGreaterThan(senderRead);
            expect(bodyOf(scenario.sender).at(-2)?.commandId).toMatch(/-cues-sender-cue-sender-read$/);
            const cueCommands = [scenario.sender, scenario.receiver, scenario.recipientB].flatMap((recipe) =>
                recipe.commands.filter((command) => command.commandId?.includes('-cue-') === true)
            );
            expect(cueCommands.length).toBeGreaterThan(0);
            expect(scenario.recipientB.commands.filter((command) => command.commandId?.includes('-cue-') === true)).toEqual([]);
            for (const command of cueCommands.filter(isRallarBlackBoxTestMessagesSendCommand)) {
                expect(command.typeId, command.commandId).toMatch(/\.receipted-relay-path-cues$/);
            }
            for (const recipe of [scenario.sender, scenario.receiver, scenario.recipientB]) {
                // No principal is granted or named: the sends need no grant, and the owner's PUT no principal token.
                expect(JSON.stringify(recipe), recipe.recipeId).not.toContain('{principal:');
            }
            expect(scenario.sender.commands.find((command) => command.kind === 'rtc.connect'))
                .toMatchObject({ readiness: { minReadyPeers: 1 } });
            const unprincipaled = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), principalIdsByRole: {} });
            expect(unprincipaled.map((candidate) => candidate.scenarioKey)).toContain('receipted-relay-path');
            for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                const keys = createAlmConformanceRecipes(toConformanceInput(carrier)).map((candidate) => candidate.scenarioKey);
                expect(keys.includes('receipted-relay-path'), carrier).toBe(carrier === 'rtc');
            }
        });

        it('sends from each relay-path origin only once every page accepted the reshape\'s layout, in the lane\'s settle, and pins that one origin relayed', () => {
            const scenario = receiptedOf('rtc', 'receipted-relay-path');
            const settled = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), cellSettle: CONFORMANCE_BARRIERED_SETTLE })
                .find((candidate) => candidate.scenarioKey === 'receipted-relay-path')!;
            const indexOf = (recipe: RallarBlackBoxTestRecipe, suffix: string) =>
                recipe.commands.findIndex((command) => command.commandId?.endsWith(suffix) === true);
            for (const role of settled.roles) {
                const recipe = toAlmConformanceRoleRecipe(settled, role)!;
                const poll = indexOf(recipe, `-${role}-reshape-in-force`);
                // The settle owns the poll: the cell's own body reads no overlay before it sends.
                expect(toAlmConformanceRoleRecipe(scenario, role)!.commands.some((command) => command.commandId?.includes('reshape-in-force')))
                    .toBe(false);
                expect(poll, recipe.recipeId).toBeGreaterThan(indexOf(recipe, `-${role}-head-applied`));
                expect(poll, recipe.recipeId).toBeLessThan(indexOf(recipe, `-${role}-armed`));
                expect(recipe.commands[poll], recipe.recipeId)
                    .toMatchObject({ kind: 'loop', until: 'first-success', count: 360, intervalMs: 250 });
            }
            for (const [role, recipe] of [['sender', scenario.sender], ['receiver', scenario.receiver]] as const) {
                const startCue = role === 'sender' ? '-sender-cue-start-received' : '-receiver-cue-start-sent';
                expect(indexOf(recipe, `-${role}-send-1`), recipe.recipeId).toBe(indexOf(recipe, startCue) + 1);
            }
            expect(scenario.sender.metadata?.almRelayedReceiptOrigins).toEqual([
                { role: 'sender', handleId: 'alm-rtc-receipted-relay-path-send-1' },
                { role: 'receiver', handleId: 'alm-rtc-receipted-relay-path-receiver-send-1' }
            ]);
            expect(scenario.receiver.metadata?.almRelayedReceiptOrigins).toBeUndefined();
            expect(scenario.recipientB.metadata?.almRelayedReceiptOrigins).toBeUndefined();
        });

        it(
            'keeps a recipient-b block whose sender reads acknowledged inside its scenario until its own ACK has ' +
                'left, unless the block clears its hold explicitly',
            () => {
                let sawAcknowledged = false;
                for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                    for (const scenario of createAlmConformanceRecipes(toConformanceInput(carrier))) {
                        if (scenario.laneFamily !== 'three-agent') {
                            continue;
                        }
                        const endingAssert = scenario.sender.commands.find((command) =>
                            command.kind === 'assert' && command.source.endsWith('receipts-1.value.state')
                        );
                        if (endingAssert?.kind !== 'assert' || endingAssert.expected !== 'acknowledged') {
                            continue;
                        }
                        sawAcknowledged = true;
                        const senderWindow = scenario.sender.commands.find((command) =>
                            command.kind === 'messages.received' && command.commandId?.endsWith('received-self-1') === true
                        );
                        if (senderWindow?.kind !== 'messages.received') {
                            throw new Error(`${carrier} ${scenario.scenarioKey} sender is missing its receipt window.`);
                        }
                        const label = `${carrier} ${scenario.scenarioKey}`;
                        const last = bodyOf(scenario.recipientB!).at(-1);
                        const clearsHoldExplicitly = last?.kind === 'close' ||
                            (last?.kind === 'fault.inject' && last.carrier !== 'product-socket' && last.remaining === 0);
                        const endsWithLongEnoughAbsence = last?.kind === 'messages.received' &&
                            last.absent === true && (last.timeoutMs ?? 0) >= (senderWindow.timeoutMs ?? 0);

                        expect(clearsHoldExplicitly || endsWithLongEnoughAbsence, label).toBe(true);
                    }
                }
                expect(sawAcknowledged).toBe(true);
            }
        );

        it('lets recipient-b leave once the send reached it and reconnect only past the expiry of the send', () => {
            expect(bodyOf(receiptedOf('ws', 'frozen-audience-membership').recipientB).map(shapeOf))
                .toEqual(['fault.inject:ws:until-cleared', 'received:1', 'close', 'received:2:absent', 'rtc.connect']);
            expect(receiptedOf('rtc', 'frozen-audience-membership').sender.commands).toContainEqual(
                expect.objectContaining({ kind: 'messages.send', ack: 'all-logical-recipients', ttlMs: 7_500 })
            );
        });
    });

    it('opts the reload original into local-outbox and reads the lifecycle specimens as volatile', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
            const reload = scenarios.find((scenario) => scenario.scenarioId === 'delivery-reload')!;
            const lifecycle = scenarios.find((scenario) => scenario.scenarioId === 'delivery-lifecycle')!;
            const reloadSend = reload.sender.commands.find((command) => command.kind === 'messages.send');
            const enqueuedAsserts = (recipe: RallarBlackBoxTestRecipe) =>
                recipe.commands.filter((command): command is RallarBlackBoxTestAssertCommand =>
                    command.kind === 'assert' && command.source.endsWith('.value.enqueued')
                );

            expect(reloadSend, carrier).toMatchObject({ durability: 'local-outbox' });
            expect(enqueuedAsserts(reload.sender).map((command) => command.expected), carrier).toEqual([
                true
            ]);
            expect(enqueuedAsserts(lifecycle.sender).map((command) => command.expected), carrier)
                .toEqual([false, false]);
        }
    });

    // S3a (D54): the replay reads the first send's envelope back from IndexedDB, which a volatile send
    // never reaches -- its admission lands in the carrier's memory pair.
    it('opts the cross-carrier duplicate\'s first send into local-outbox, so its replay finds the envelope', () => {
        const duplicates = createAlmConformanceRecipes(toConformanceInput('rtc-with-ws-fallback'))
            .filter((scenario) => scenario.scenarioId === 'cross-carrier-duplicate');

        expect(duplicates).toHaveLength(1);
        const [first] = duplicates[0]!.sender.commands.filter((command) => command.kind === 'messages.send');
        expect(first).toMatchObject({ durability: 'local-outbox' });
    });

    it('starts every cell that reshapes its room from the reshaped room settled on every page: the owner\'s reshape request leads its formation poll, and every role that sends or waits for a publication applies the head after it and reads its path in force, before its first send or publication wait', () => {
        const reshaped: string[] = [];
        const unsettled: string[] = [];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const scenario of createAlmConformanceRecipes({ ...toConformanceInput(carrier), cellSettle: CONFORMANCE_BARRIERED_SETTLE })) {
                if (scenario.roomTopology !== 'reshaped') {
                    continue;
                }
                reshaped.push(`${carrier} ${scenario.scenarioKey}`);
                const cellPrefix = `alm-${carrier}-${scenario.scenarioKey}`;
                const owner = toAlmConformanceRoleRecipe(scenario, 'receiver')!.commands;
                const ownerIndexOf = (name: string) => owner.findIndex((command) => command.commandId === `${cellPrefix}-receiver-${name}`);
                const reshapes = owner.flatMap((command, index) => isReshapeRequest(command) ? [index] : []);

                expect(reshapes, `${carrier} ${scenario.scenarioKey}`).toHaveLength(1);
                if (!(reshapes[0]! > ownerIndexOf('connected') && reshapes[0]! < ownerIndexOf('formation-poll'))) {
                    unsettled.push(`${carrier} ${scenario.scenarioKey}`);
                }
                for (const role of scenario.roles) {
                    const commands = toAlmConformanceRoleRecipe(scenario, role)!.commands;
                    const indexOf = (name: string) => commands.findIndex((command) => command.commandId === `${cellPrefix}-${role}-${name}`);
                    const firstPublicationAt = commands.findIndex((command) => toNestedCommands([command]).some(isPublicationCommand));
                    const label = `${carrier} ${scenario.scenarioKey} ${role}`;

                    expect(firstPublicationAt, label).toBeGreaterThan(-1);
                    // Every role meets at `formation-settled` only once the owner's poll found the reshaped room settled.
                    expect(indexOf('head-applied'), label).toBeGreaterThan(indexOf('formation-settled'));
                    expect(indexOf('formation-settled'), label).toBeGreaterThan(-1);
                    // Then the page reads its own health until its accepted layout is the one its head read names.
                    expect(indexOf('reshape-in-force'), label).toBeGreaterThan(indexOf('head-applied'));
                    // Then it waits out the forwarding window of the layout the reshape replaced, before `armed`.
                    expect(indexOf('replaced-layout-forwarding'), label).toBeGreaterThan(indexOf('reshape-in-force'));
                    expect(indexOf('replaced-layout-forwarding'), label).toBeLessThan(indexOf('armed'));
                    expect(indexOf('replaced-layout-forwarding'), label).toBeLessThan(firstPublicationAt);
                }
            }
        }
        expect(reshaped).toEqual([
            'rtc receipted-relay-path',
            'rtc granted-rtc-relay-only',
            'rtc granted-rtc-ordered-relay',
            'rtc granted-rtc-edge-order-stream',
            ...RELAYED_GAP_RENEWAL_KEYS.map((key) => `rtc ${key}`)
        ]);
        expect(unsettled).toEqual([]);
    });

    it('holds a track only once its earlier send reached every expected recipient: its receipt acknowledged, or each expected recipient\'s cue that it arrived, unless the room gives the sender one next hop', () => {
        const held: string[] = [];
        const uncovered: string[] = [];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const scenario of createAlmConformanceRecipes(toConformanceInput(carrier))) {
                for (const role of scenario.roles) {
                    const commands = toAlmConformanceRoleRecipe(scenario, role)!.commands;
                    for (const { send, hold, between } of toHeldTrackSends(commands)) {
                        const label = `${carrier} ${scenario.scenarioKey} ${role} ${hold.commandId}`;
                        held.push(label);
                        // A room of two pages, where the sender's one peer, or over ws the server, is its only next hop.
                        const oneNextHop = scenario.roles.length === 2;
                        if (
                            !oneNextHop && !isAcknowledgedPoint(between, 'handleId' in send ? send.handleId : undefined) &&
                            !isArrivalCuePoint(between, scenario, role)
                        ) {
                            uncovered.push(label);
                        }
                    }
                }
            }
        }
        expect(held).toEqual([
            'ws ordering-gap-repair sender alm-ws-ordering-gap-repair-sender-hold-ws',
            'ws repair-exhausted sender alm-ws-repair-exhausted-sender-hold-ws',
            'ws seeded-jitter-stream sender alm-ws-seeded-jitter-stream-sender-hold-ws',
            'ws buffered-track-drains sender alm-ws-buffered-track-drains-sender-hold-ws',
            'rtc ordering-resync sender alm-rtc-ordering-resync-sender-hold-rtc',
            'rtc ordering-gap-repair sender alm-rtc-ordering-gap-repair-sender-hold-rtc',
            'rtc repair-exhausted sender alm-rtc-repair-exhausted-sender-hold-rtc',
            'rtc seeded-loss-stream sender alm-rtc-seeded-loss-stream-sender-loss-arm',
            'rtc ordering-skips-told sender alm-rtc-ordering-skips-told-sender-hold-rtc',
            'rtc buffered-track-drains sender alm-rtc-buffered-track-drains-sender-hold-rtc',
            'rtc buffered-track-drains sender alm-rtc-buffered-track-drains-sender-hold-buffered-rtc',
            'rtc granted-rtc-ordered-relay sender alm-rtc-granted-rtc-ordered-relay-sender-hold-rtc',
            // Both origins of each gap renewal cell hold their own second send.
            ...RELAYED_GAP_RENEWAL_KEYS.flatMap((key) => ['sender', 'receiver'].map((role) => `rtc ${key} ${role} alm-rtc-${key}-${role}-hold-rtc`)),
            'rtc-with-ws-fallback ordering-resync sender alm-rtc-with-ws-fallback-ordering-resync-sender-hold-rtc',
            'rtc-with-ws-fallback ordering-resync sender alm-rtc-with-ws-fallback-ordering-resync-sender-hold-ws',
            'rtc-with-ws-fallback ordering-gap-repair sender alm-rtc-with-ws-fallback-ordering-gap-repair-sender-hold-rtc',
            'rtc-with-ws-fallback ordering-gap-repair sender alm-rtc-with-ws-fallback-ordering-gap-repair-sender-hold-ws',
            // The exhausted repair's fallback half holds send 2 on its RTC leg alone, once both recipients cued send 1.
            'rtc-with-ws-fallback repair-exhausted sender alm-rtc-with-ws-fallback-repair-exhausted-sender-hold-2-rtc',
            // The WS-leg reorder holds send 2 on both legs, then send 3 on its RTC leg alone.
            ...['hold-rtc', 'hold-ws', 'hold-3-rtc'].map((hold) =>
                `rtc-with-ws-fallback hand-over-ws-leg-reorder sender alm-rtc-with-ws-fallback-hand-over-ws-leg-reorder-sender-${hold}`
            ),
            // The track-order cell holds send 2 on RTC, then RTC at its watermark for send 3, in a room of two pages.
            ...['hold-2-3-rtc', 'hold-backpressure'].map((hold) =>
                `rtc-with-ws-fallback hand-over-track-order sender alm-rtc-with-ws-fallback-hand-over-track-order-sender-${hold}`
            ),
            // The mid-stream hand-over holds sends 4 to 6 on their RTC leg alone, once send 3 was acknowledged.
            'rtc-with-ws-fallback hand-over-mid-stream sender alm-rtc-with-ws-fallback-hand-over-mid-stream-sender-hold-4-5-6-rtc',
            // The left-out cell holds RTC at its watermark for send 2 once send 1 was acknowledged, and for send 4 once send 3 was.
            ...['hold-backpressure-2', 'hold-backpressure-4'].map((hold) =>
                `rtc-with-ws-fallback hand-over-left-out sender alm-rtc-with-ws-fallback-hand-over-left-out-sender-${hold}`
            )
        ]);
        expect(uncovered).toEqual([]);
    });

    it('the held-track scan sees a send and its hold wherever a recipe nests them', () => {
        const sender = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((scenario) => scenario.scenarioKey === 'granted-rtc-ordered-relay')!.sender;
        const nested: RallarBlackBoxTestCommand = { kind: 'loop', commandId: 'nesting-loop', count: 1, timeoutMs: 1_000, commands: sender.commands };
        const toHolds = (commands: readonly RallarBlackBoxTestCommand[]) => toHeldTrackSends(commands).map(({ hold }) => hold.commandId);

        expect(toHolds([nested])).toEqual(['alm-rtc-granted-rtc-ordered-relay-sender-hold-rtc']);
        expect(toHolds([nested])).toEqual(toHolds(sender.commands));
    });
});

interface HeldTrackSend {
    readonly send: RallarBlackBoxTestCommand & { readonly kind: 'messages.send'; };
    readonly hold: RallarBlackBoxTestCommand;
    readonly between: readonly RallarBlackBoxTestCommand[];
}

/**
 * Each type-wide hold a recipe arms after a send on a track of that type, with the commands between the two, in the
 * order the recipe runs them with every loop's and parallel group's children.
 */
function toHeldTrackSends(recipeCommands: readonly RallarBlackBoxTestCommand[]): readonly HeldTrackSend[] {
    const commands = toNestedCommands(recipeCommands);
    const sendAts = commands.flatMap((command, index) => isRallarBlackBoxTestMessagesSendCommand(command) && command.orderingKey !== undefined ? [index] : []);
    return commands.flatMap((hold, holdAt): readonly HeldTrackSend[] => {
        if (
            hold.kind !== 'fault.inject' || hold.carrier === 'storage' || hold.carrier === 'product-socket' ||
            hold.match.msgId !== undefined || hold.remaining !== 'until-cleared'
        ) {
            return [];
        }
        const sendAt = sendAts.filter((index) => index < holdAt).at(-1);
        const send = sendAt === undefined ? undefined : commands[sendAt];
        return send !== undefined && isRallarBlackBoxTestMessagesSendCommand(send) && send.typeId === hold.match.typeId
            ? [{ send, hold, between: commands.slice(sendAt! + 1, holdAt) }]
            : [];
    });
}

/** The send's handle observed until `acknowledged`, and its state asserted to be that ending. */
function isAcknowledgedPoint(between: readonly RallarBlackBoxTestCommand[], handleId: string | undefined): boolean {
    const observe = between.find((command) => command.kind === 'messages.observe' && command.handleId === handleId && command.state.join() === 'acknowledged');
    return handleId !== undefined && observe !== undefined &&
        between.some((command) =>
            command.kind === 'assert' && command.source === `resultCache.${observe.commandId}.value.state` &&
            command.operator === 'equals' && command.expected === 'acknowledged'
        );
}

/** A cue from each expected recipient, which every one of them sends only once its own arrival wait passed. */
function isArrivalCuePoint(
    between: readonly RallarBlackBoxTestCommand[],
    scenario: AlmConformanceScenario,
    sender: AlmConformanceRole
): boolean {
    const awaitedCues = between.flatMap((command) => command.kind === 'wait' && isCuePayload(command.match.equals) ? [command.match.equals.cue] : []);
    const expected = scenario.roles.filter((role) => role !== sender).map((role) => toNestedCommands(toAlmConformanceRoleRecipe(scenario, role)!.commands))
        .filter((commands) => commands.some(isArrivalWait));
    return expected.length > 0 && expected.every((commands) => {
        const arrivalAt = commands.findIndex(isArrivalWait);
        return commands.some((command, index) =>
            index > arrivalAt && isRallarBlackBoxTestMessagesSendCommand(command) && isCuePayload(command.payload) &&
            awaitedCues.includes(command.payload.cue)
        );
    });
}

function isArrivalWait(command: RallarBlackBoxTestCommand): boolean {
    return (command.kind === 'messages.received' && command.absent !== true) ||
        (command.kind === 'wait' && command.absent !== true && command.match.kind === 'message' && !isCuePayload(command.match.equals));
}

function isCuePayload(value: unknown): value is Readonly<{ cue: string; }> {
    return isJsonRecordValue(value) && typeof value.cue === 'string';
}

/** A send, a received read, or a wait for a message: a role's own publication activity, cues included. */
function isPublicationCommand(command: RallarBlackBoxTestCommand): boolean {
    return command.kind === 'messages.send' || command.kind === 'messages.received' ||
        (command.kind === 'wait' && command.match.kind === 'message');
}
