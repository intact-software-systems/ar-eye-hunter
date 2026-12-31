import { AL_CONTROL_REPAIR_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand,
    RallarBlackBoxTestWaitMatch
} from '../../rallar-black-box-test-contracts.ts';

import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toSentMsgIdReference
} from './alm-conformance-diagnostic-waits.ts';
import { toObserveCommand, toResultAssertion } from './alm-conformance-message-commands.ts';
import type { AlmConformanceMessageStepInput, AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toScenarioTypeId } from './alm-conformance-step-identities.ts';
import { toOneOutcomeCommands } from './poll/to-one-outcome-commands.ts';

interface AlmConformanceGapNackWaitInput {
    readonly step: AlmConformanceStepInput;
    readonly name: string;
    /** The tracks' ordering key; a NACK names a track `<ordering key>:<sender peer id>`, unknown when authored. */
    readonly orderingKey: string;
    readonly absent: boolean;
}

interface AlmConformanceAnsweredGapRequestInput {
    readonly step: AlmConformanceStepInput;
    readonly orderingKey: string;
    /**
     * The sends a gap NACK may ask for, by index: every one that has another sent after it. They hold the track's first
     * sequences, from 1 to their count, in either order.
     */
    readonly askableIndexes: readonly number[];
}

/**
 * The `commit-phases` event of the retransmission a repair hint dispatched for the send of `step.index`, matched in
 * its emitted key order (`msgId`, `typeId`, `origin`); the sender's peer id precedes them and is unknown when the
 * recipe is authored. The commit states the event whether or not its frame then leaves, so a hold on the frame does
 * not hide the dispatch.
 */
export function toRepairDispatchWait(
    step: AlmConformanceMessageStepInput,
    name: string
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name,
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"msgId":"${toSentMsgIdReference(step)}",${toRepairDispatchText(step)}`
    });
}

/**
 * No receiver asked this page to repair anything: no gap NACK about the cell's tracks and no repair control reached
 * it, whatever its admission made of either (every outcome states the event). A receiver sends a `missing-seq` repair
 * control beside a gap NACK, or beside an `expired` or `overloaded` NACK for a copy that also opens a gap, and a
 * `retransmit` control with no NACK when it owns a child it cannot reach (`planRepair`, `toRepairEffects`). The origin
 * repairs on whichever of a gap NACK and its control it admits first, so both are read. A repair control's event
 * names neither its reason nor its track, so that absence covers every track. A timer's retransmission (a first hop
 * or a receipt that timed out) admits no control and is no repair request. The first wait listens one window; the
 * second reads the cell's history, that window included. A minted send names no index to pin either by.
 */
export function toNoRepairRequestWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestWaitCommand[] {
    const noGapNack = toGapNackWait({ step, name: 'no-gap-nack', orderingKey: step.scenarioKey, absent: true });
    const noRepairControl = toDiagnosticWait({
        step,
        name: 'no-repair-control',
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        payloadFields: { 'data.kind': 'control-admission', 'data.typeId': AL_CONTROL_REPAIR_TYPE_ID },
        absent: true
    });
    return [noGapNack, { ...noRepairControl, timeoutMs: 0 }];
}

/**
 * The page admitted a gap NACK about one of its tracks on `orderingKey`, whatever its origin made of it, from the cell's
 * history on: some hop saw a later sequence of the track before an earlier one. `absent`, no such NACK reached it.
 */
export function toGapNackWait(
    { step, name, orderingKey, absent }: AlmConformanceGapNackWaitInput
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name,
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"nackReason":"gap","nackOrderingKey":"${orderingKey}:`,
        absent
    });
}

/**
 * A hop may admit a later sequence of the track before an earlier one that is still on its way, and ask for the
 * earlier. The page passes in one of two ways. Either no gap NACK about the track reached it, or every one asked only
 * for the sequences of `askableIndexes`, one was admitted `committed`, the origin dispatched a repair of the cell's
 * type, and every send that may be asked for ended `acknowledged`: the hop that asked confirmed it.
 *
 * A NACK that asks for any other sequence fails whatever the origin made of it, so a request for a message never sent
 * does. The first wait listens one window; the rest read the cell's history, that window included. The repair's own
 * commit is not claimed: when the original arrives before the repair runs, its ACK has ended the message and the commit
 * is `not-attempted`, which a message that expired or had no route states too; the acknowledgements tell them apart.
 * The repair's event names neither its sequence nor what raised it: that the asked message arrived, once and in order,
 * is the receiver's claim. The sends' ends are observed before the branches, which read what the observations returned.
 */
export function toAnsweredGapRequestCommands(
    { step, orderingKey, askableIndexes }: AlmConformanceAnsweredGapRequestInput
): readonly RallarBlackBoxTestCommand[] {
    const toNoGapNackWait = (name: string) => toGapNackWait({ step, name, orderingKey, absent: true });
    const answer = toDiagnosticWait({
        step,
        name: 'gap-request-repair-dispatch',
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: toRepairDispatchText(step),
        payloadFields: { 'data.kind': 'commit-phases' }
    });
    const admitted = toGapNackWait({ step, name: 'gap-request-admitted', orderingKey, absent: false });
    return [
        toWaitMatching(toNoGapNackWait('no-gap-request-past-the-sent'), {
            payloadMinimums: { 'data.nackMissingThroughSeq': askableIndexes.length + 1 }
        }),
        {
            ...toWaitMatching(toNoGapNackWait('no-gap-request-below-the-first'), {
                payloadFields: { 'data.nackMissingFromSeq': 0 }
            }),
            timeoutMs: 0
        },
        ...askableIndexes.map((index) => toObserveCommand({ ...step, index, state: 'acknowledged' })),
        ...toOneOutcomeCommands(step, 'gap-request-outcome', [
            { name: 'gap-request-none', commands: [{ ...toNoGapNackWait('no-gap-nack'), timeoutMs: 0 }] },
            {
                name: 'gap-request-answered',
                commands: [
                    { ...toWaitMatching(admitted, { payloadFields: { 'data.outcome': 'committed' } }), timeoutMs: 0 },
                    { ...answer, timeoutMs: step.input.deadlineMs },
                    ...askableIndexes.map((index) =>
                        toResultAssertion({
                            step,
                            name: `assert-acknowledged-${index}`,
                            resultName: `observe-acknowledged-${index}`,
                            field: 'state',
                            operator: 'equals',
                            expected: 'acknowledged'
                        })
                    )
                ]
            }
        ])
    ];
}

/** The wait, for the events that also match `claim`. */
function toWaitMatching(
    wait: RallarBlackBoxTestWaitCommand,
    claim: Pick<RallarBlackBoxTestWaitMatch, 'payloadFields' | 'payloadMinimums'>
): RallarBlackBoxTestWaitCommand {
    return { ...wait, match: { ...wait.match, ...claim } };
}

function toRepairDispatchText(step: AlmConformanceStepInput): string {
    return `"typeId":"${toScenarioTypeId(step)}","origin":"repair"`;
}

/** The detail a recipient's admission states for a copy below its position on the track (`al-policy.ts`). */
export const STALE_DROP_REASON = 'Ordering runtime rejected message as stale';

interface AlmConformanceStaleDropWaitInput {
    readonly name: string;
    /** Whether the page drops no such copy, or one. */
    readonly absent: boolean;
}

/** The page's drop of a copy of the scenario's type below its position on the track: it delivers none and answers none. */
export function toStaleDropWait(
    step: AlmConformanceStepInput,
    { name, absent }: AlmConformanceStaleDropWaitInput
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        payloadFields: {
            'data.kind': 'admission-outcome',
            'data.typeId': toScenarioTypeId(step),
            'data.reason': STALE_DROP_REASON
        },
        absent
    });
}
