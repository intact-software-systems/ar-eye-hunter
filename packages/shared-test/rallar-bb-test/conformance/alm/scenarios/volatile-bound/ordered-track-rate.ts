import { AL_ORDERED_TRACK_RATE_LIMITS } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, NON_EXPIRING_TTL_MS } from '../../alm-conformance-budgets.ts';
import { toOrderingPositionWait } from '../../alm-conformance-diagnostic-waits.ts';
import {
    toAdmissionCommands,
    toObserveCommand,
    toResultAssertion,
    toSendCommand,
    type AlmConformanceVerdictFact
} from '../../alm-conformance-message-commands.ts';
import { toOrderingKey } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { toAnsweredGapRequestCommands } from '../../alm-conformance-repair-waits.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import { toOrderedTrackRefillPause } from '../../to-ordered-track-rate-commands.ts';

/** One send past the shipped burst, all offered at once. */
const BURST_INDEXES = Array.from({ length: AL_ORDERED_TRACK_RATE_LIMITS.burst + 1 }, (_, offset) => offset + 1);
const REFUSED_INDEX = BURST_INDEXES.length;
const REFILLED_INDEX = REFUSED_INDEX + 1;
const ADMITTED_INDEXES = [...BURST_INDEXES.slice(0, -1), REFILLED_INDEX];
/** The limit the refusal names, beside the origin refusal the matrix states. */
const ORDERED_TRACK_RATE_LIMIT_FACT: AlmConformanceVerdictFact = [
    'limit',
    'failure.limit',
    'equals',
    'ordered-track-rate'
];

/**
 * R1: a session refuses a hop-ordered send past its track's rate at its own call, at the shipped figures (2 a second,
 * burst 2). The sender offers three ordered room sends on one key at once, each minting its sequence: the third ends
 * `rejected`, `refused`/`capacity`, limit `ordered-track-rate`, with no carrier attempt, so no carrier, WS included,
 * carries it. The sends run in parallel, so no admission commit stands between their charges and the bucket cannot
 * refill one: a runner whose storage is slow would otherwise space them out. Sends offered on one key in one tick are
 * charged in the order they were called (`browser-message-ordered-track-rate.test.ts`), so the third is the refused
 * one; the two admitted ones mint their sequences in commit order, which need not be call order, so no fact here
 * orders the arrivals by their send's index. A parallel group caches its sends' results under the group's ids, so the
 * refusal is read from the handle's observation alone. After the bucket refilled one send, one more send on the key is
 * admitted and takes the sequence the refused one would have: the receiver reads exactly the three admitted sends, at
 * sequences 1, 2 and 3 in that order, and omits nothing.
 *
 * The WS server and an RTC receiver each admit one connection's messages side by side, so on every carrier the hop
 * after the sender can admit sequence 2 before 1 and ask the sender for 1. The cell allows a gap NACK that asks for
 * sequences 1 and 2 alone and is answered (D1195). Nothing is sent after sequence 3, so no hop has cause to ask for
 * it: a request for 3 or above names a message never sent.
 *
 * A lane page keeps its session from cell to cell and a cell before this one may have raised the figure, so the
 * sender's prologue connects at the shipped one.
 */
export const orderedTrackRate: AlmConformanceScenarioDefinition = {
    scenarioId: 'ordered-track-rate',
    scenarioKey: 'ordered-track-rate',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('ordered-track-rate'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    orderedTrackRate: { figure: 'shipped', roles: ['sender'] },
    toSenderCommands: toOrderedTrackRateSenderCommands,
    toRecipientCommands: (receiver) => [
        toReceivedCommand({
            ...receiver,
            index: ADMITTED_INDEXES.length,
            count: ADMITTED_INDEXES.length,
            absent: false
        }),
        toReceivedCommand({
            ...receiver,
            index: ADMITTED_INDEXES.length + 1,
            count: ADMITTED_INDEXES.length + 1,
            absent: true
        }),
        ...toSequenceAssertions(receiver),
        toOrderingPositionWait(receiver, {
            name: 'no-omitted',
            status: 'omitted',
            track: toOrderingKey(receiver),
            absent: true
        })
    ]
};

function toOrderedTrackRateSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const outcome = ALM_CARRIER_MATRIX['ordered-track-past-its-rate'].cells[sender.input.carrier].outcome;
    return [
        {
            kind: 'parallel',
            commandId: toCommandId(sender, 'burst'),
            timeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS,
            groups: BURST_INDEXES.map((index) => ({ groupId: `send-${index}`, commands: [toTrackSend(sender, index)] }))
        },
        ...BURST_INDEXES.slice(0, -1).flatMap((index) => toAdmissionCommands({ ...sender, index })),
        toObserveCommand({ ...sender, index: REFUSED_INDEX, state: 'rejected' }),
        ...[...toAlmCarrierOutcomeFacts(outcome), ORDERED_TRACK_RATE_LIMIT_FACT].map((
            [name, field, operator, expected]
        ) => toResultAssertion({
            step: sender,
            name: `assert-${name}-${REFUSED_INDEX}`,
            resultName: `observe-rejected-${REFUSED_INDEX}`,
            field,
            operator,
            expected
        })),
        toOrderedTrackRefillPause(sender, 'refused'),
        toTrackSend(sender, REFILLED_INDEX),
        ...toAdmissionCommands({ ...sender, index: REFILLED_INDEX }),
        ...toAnsweredGapRequestCommands({
            step: sender,
            orderingKey: toOrderingKey(sender),
            askableIndexes: ADMITTED_INDEXES.slice(0, -1)
        })
    ];
}

/** The arrivals' sequences are 1, 2, 3 in arrival order, whichever send minted which. */
function toSequenceAssertions(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return ADMITTED_INDEXES.map((_, arrival) =>
        toResultAssertion({
            step: receiver,
            name: `assert-arrival-${arrival + 1}-seq`,
            resultName: `received-${ADMITTED_INDEXES.length}`,
            field: `received.${arrival}.seq`,
            operator: 'equals',
            expected: arrival + 1
        })
    );
}

/** An ordered room send on the cell's one key that states no sequence: the page mints the track's next. */
function toTrackSend(sender: AlmConformanceStepInput, index: number): RallarBlackBoxTestMessagesSendCommand {
    return toSendCommand({
        ...sender,
        index,
        payload: { marker: sender.scenarioId, carrier: sender.input.carrier, index },
        delivery: {
            reliability: 'at-least-once',
            ttlMs: NON_EXPIRING_TTL_MS,
            commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS,
            orderingKey: toOrderingKey(sender)
        }
    });
}
