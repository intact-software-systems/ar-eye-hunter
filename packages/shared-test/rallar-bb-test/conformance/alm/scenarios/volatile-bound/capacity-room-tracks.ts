import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, NON_EXPIRING_TTL_MS } from '../../alm-conformance-budgets.ts';
import {
    toObserveCommand,
    toResultAssertion,
    toSendCommand,
    type AlmConformanceVerdictFact
} from '../../alm-conformance-message-commands.ts';
import { toOrderingKey } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toStatsCommand } from '../../alm-conformance-session-commands.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import { toLimitsReconnectCommands, toLimitsReconnectResettle } from '../../to-limits-reconnect-commands.ts';
import { toSettledStateCommands } from '../../to-settled-state-commands.ts';
import { toReconnectedArrivalsCommand } from './volatile-bound-commands.ts';

/** Two held room tracks fill the lowered bound; the rate keeps its shipped figures, which one send a key never reaches. */
const ROOM_TRACK_LIMITS: ALOrderedTrackRateLimits = { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 2 };
/** Each send's index and the key it sends on: two keys fill the bound, a third is refused, the first passes again. */
const SENDS = [
    { index: 1, key: 1 },
    { index: 2, key: 2 },
    { index: 3, key: 3 },
    { index: 4, key: 1 }
] as const;
const REFUSED_INDEX = 3;
const ADMITTED_SENDS = SENDS.filter(({ index }) => index !== REFUSED_INDEX);
/** The refusal names its bound, and the send took no carrier leg, so none hands it to WS either. */
const ROOM_TRACKS_REFUSAL_FACTS: readonly AlmConformanceVerdictFact[] = [
    ['no-fallback', 'carrierFallback', 'exists', false],
    ['limit', 'failure.limit', 'equals', 'room-tracks']
];
const ROOM_TRACKS_HELD_FIELD = 'rallar.alm.orderedTrackRate.roomTracksHeld';

/**
 * D1127: a page holds at most `roomTracks` ordered room tracks, and a send that would open one more is refused at its
 * own call. The sender reconnects with the bound lowered to 2 and sends one ordered room send on each of three new keys,
 * each after the one before it was acknowledged, so the receiver reads the first two in their order. The third ends
 * `rejected`, `refused`/`capacity`, limit `room-tracks`, with no carrier attempt, so no carrier, WS included, carries
 * it. A fourth send on the first key passes, as a held track always does, and the page's usage then reads 2 held of 2.
 * The page keeps its held tracks through its reconnects for an hour after their sends, so the cell runs where no other
 * cell sends an ordered room send: the page holds none before it lowers the bound, whatever order the family runs in.
 */
export const capacityRoomTracks: AlmConformanceScenarioDefinition = {
    scenarioId: 'capacity-room-tracks',
    scenarioKey: 'capacity-room-tracks',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('capacity-room-tracks'),
    roles: ['sender', 'receiver'],
    laneFamily: 'addressed',
    resettles: [toLimitsReconnectResettle('sender', 'lowered')],
    toSenderCommands: toCapacityRoomTracksSenderCommands,
    toRecipientCommands: (receiver) => [
        {
            // The sender's two earlier sends each wait for an acknowledgement and the refused one for its refusal.
            ...toReconnectedArrivalsCommand(receiver, ADMITTED_SENDS.length, 3 * NON_EXPIRING_SEND_TIMEOUT_MS),
            ascendingBy: 'index'
        },
        toReceivedCommand({
            ...receiver,
            index: ADMITTED_SENDS.length + 1,
            count: ADMITTED_SENDS.length + 1,
            absent: true
        })
    ]
};

function toCapacityRoomTracksSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toRoomTracksHeldCommands(sender, 'before-lowered', [['held', ROOM_TRACKS_HELD_FIELD, 0]]),
        ...toLimitsReconnectCommands(sender, 'lowered', { almOrderedTrackRate: { ...ROOM_TRACK_LIMITS } }),
        ...SENDS.flatMap(({ index, key }) => [
            toRoomTrackSend(sender, index, key),
            ...(index === REFUSED_INDEX
                ? toRoomTracksRefusalCommands(sender)
                : toSettledStateCommands({ ...sender, index }, 'acknowledged'))
        ]),
        ...toRoomTracksHeldCommands(sender, 'at-the-bound', [
            ['held', ROOM_TRACKS_HELD_FIELD, ROOM_TRACK_LIMITS.roomTracks],
            ['bound', 'rallar.alm.orderedTrackRate.roomTracks', ROOM_TRACK_LIMITS.roomTracks]
        ]),
        ...toLimitsReconnectCommands(sender, 'restored', {})
    ];
}

/** The refused send's command result and observation, which the matrix's row states for every carrier. */
function toRoomTracksRefusalCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const outcome = ALM_CARRIER_MATRIX['ordered-room-tracks-past-their-bound'].cells[sender.input.carrier].outcome;
    return [
        toObserveCommand({ ...sender, index: REFUSED_INDEX, state: 'rejected' }),
        toResultAssertion({
            step: sender,
            name: `assert-status-${REFUSED_INDEX}`,
            resultName: `send-${REFUSED_INDEX}`,
            field: 'status',
            operator: 'equals',
            expected: 'rejected'
        }),
        ...[...toAlmCarrierOutcomeFacts(outcome), ...ROOM_TRACKS_REFUSAL_FACTS].map((
            [name, field, operator, expected]
        ) => toResultAssertion({
            step: sender,
            name: `assert-${name}-${REFUSED_INDEX}`,
            resultName: `observe-rejected-${REFUSED_INDEX}`,
            field,
            operator,
            expected
        }))
    ];
}

/** The page's own reading of its room tracks, named `name`, and each named fact's field and value in it. */
function toRoomTracksHeldCommands(
    sender: AlmConformanceStepInput,
    name: string,
    facts: readonly (readonly [factName: string, field: string, expected: number])[]
): readonly RallarBlackBoxTestCommand[] {
    return [
        toStatsCommand(sender, `stats-${name}`),
        ...facts.map(([factName, field, expected]) =>
            toResultAssertion({
                step: sender,
                name: `assert-${factName}-${name}`,
                resultName: `stats-${name}`,
                field,
                operator: 'equals',
                expected
            })
        )
    ];
}

/** An ordered room send on the cell's key `key` that states no sequence: the page mints the track's next. */
function toRoomTrackSend(sender: AlmConformanceStepInput, index: number, key: number): RallarBlackBoxTestCommand {
    return toSendCommand({
        ...sender,
        index,
        payload: { marker: sender.scenarioId, carrier: sender.input.carrier, index },
        delivery: {
            ack: 'receiver',
            reliability: 'at-least-once',
            ttlMs: NON_EXPIRING_TTL_MS,
            commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS,
            orderingKey: `${toOrderingKey(sender)}-${key}`
        }
    });
}
