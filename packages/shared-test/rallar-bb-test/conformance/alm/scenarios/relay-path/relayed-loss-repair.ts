import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestParallelCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_TTL_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_RTC_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    ALM_STORAGE_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toOrderingPositionWait,
    toSentMsgIdReference
} from '../../alm-conformance-diagnostic-waits.ts';
import { toRtcRewriteFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toOrderedSendCommands, toOrderingKey, toReachedCommands } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceMessageStepInput,
    type AlmConformanceRelayedLoss,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
import { toLayoutReadCommands } from '../../cell/to-layout-read-commands.ts';
import { toPathTopologyConfigCommand } from '../../cell/to-path-topology-config-command.ts';
import { installsTrackBreakListener } from '../../lane/installs-track-break-listener.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import { toSequences } from '../fault-streams/ordered-stream.ts';
import { toOverlayNextHopsCommand } from '../granted-rtc/granted-rtc-commands.ts';
import { PUBLICATION_CADENCE_MS } from '../publication/publication-commands.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';

/**
 * The sends of each origin's track; the origin loses its own frame of the third, a relay its forward of the fifth. One
 * send follows each loss and reveals the gap to the receiver that missed it; each further send would add 58 s to the
 * three-agent family's worst case (`alm-lane-family-timeout-ms.ts`).
 */
const TRACK_SENDS = 6;
const ORIGIN_LOSS_SEQ = 3;
const RELAY_LOSS_SEQ = 5;
const LOST_SEQS = [ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ] as const;
/** A record reads events the page stated before it, so each wait is a short read of its history. */
const RECORD_WAIT_MS = 1_000;
const ORIGIN_RECORD_NAME = 'lost-record';

/** The pages that originate a track, one after the other; recipient-b only receives. */
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];

/** Where a track's one loss happens: the origin's own first hop, or a forward by a page that relays the track. */
type LossPosition = 'origin' | 'relay';

/**
 * A loss on a relayed path is repaired at the origin while the track keeps going. The room is reshaped into a path of
 * three. Each origin in turn sends a receipted ordered track of six; it loses its own frame of the third, which the
 * first hop refuses `missing-proof`, and once the first four ended each other page loses the next frame of the cell's
 * type it writes, which only a relay writes: its forward of the fifth. After the run (`assessAlmRelayedLoss`) a relay
 * lost a forward; the origin stored a repair of each lost send, before or after a gap request, since its own retry may
 * repair first, and a gap request it admitted for the relayed one came through the relay; each receiver delivered the
 * lost send, or gave it up and was told while the origin's handle ended `receipt-exhausted` or `expired`; every other
 * send arrived once and in order. Each receiver's record states which end each lost send took. The cell passes when no
 * repair reaches a receiver, for either loss, so it no longer proves that the repair beats the give-up (D1109, 7 to
 * 10.5 s), which nothing promises: the repair waits behind the origin's outbound batch.
 */
export const relayedLossRepair: AlmConformanceScenarioDefinition = {
    scenarioId: 'relayed-loss-repair',
    scenarioKey: 'relayed-loss-repair',
    roomTopology: 'reshaped',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_RTC_CARRIERS,
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    hopOrdering: HOP_ORDERED,
    connect: { minReadyPeers: 1 },
    relayedLoss: toRelayedLoss(),
    toRecipeRunExtensionMs: (step) =>
        ORIGINS.reduce((sumMs, origin) => sumMs + computeTrackMs({ ...step, role: origin }), 0),
    toSenderCommands: (sender) => [
        ...toStartCommands(sender),
        ...toOriginCommands(sender),
        ...toHopCommands(sender, 'receiver'),
        ...toReceivedCommands(sender)
    ],
    toRecipientCommands: (recipient) =>
        recipient.role === 'receiver'
            ? [
                ...toStartCommands(recipient),
                ...toHopCommands(recipient, 'sender'),
                ...toOriginCommands(recipient),
                ...toReceivedCommands(recipient),
                toPathTopologyConfigCommand(recipient, 'reset')
            ]
            : [
                ...toStartCommands(recipient),
                ...ORIGINS.flatMap((origin) => toHopCommands(recipient, origin)),
                ...toReceivedCommands(recipient)
            ]
};

/**
 * The owner cues `start` once both other pages listen on the cue channel, so every page listens before the first send;
 * each page then records its next hops.
 */
function toStartCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(step);
    const others = step.roles.filter((role) => role !== 'receiver');
    return [
        ...toCueListenCommands(cue),
        ...(step.role === 'receiver'
            ? [...others.map((role) => toCueWait(cue, toReadyCue(role))), ...toCueSendCommands(cue, 'start')]
            : [...toCueSendCommands(cue, toReadyCue(step.role)), toCueWait(cue, 'start')]),
        toOverlayNextHopsCommand(step)
    ];
}

/** The origin's track, once the origin before it cued its track done. */
function toOriginCommands(origin: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(origin);
    return [
        ...toOriginPhaseCommands(origin, 'origin'),
        ...toCueSendCommands(cue, toArmCue(origin.role)),
        ...toOtherRoles(origin).map((hop) => toCueWait(cue, toArmedCue(hop, origin.role))),
        ...toOriginPhaseCommands(origin, 'relay'),
        ...toCueSendCommands(cue, toDoneCue(origin.role)),
        toOriginRecord(origin)
    ];
}

/**
 * One phase of the track: the origin phase sends the first four, rewriting one frame of the third; the relay phase
 * sends the rest, the other pages having armed their rewrite. No handle is read between the sends after a loss, so
 * nothing waits on the repair; the phase ends once every handle it sent read `acknowledged`. Every send before a loss
 * is read before that loss is armed: the rewrite takes the next frame of the cell's type the page writes, so a first
 * frame or an ack-timeout retry of an earlier send written after the arm would take the loss, and only `acknowledged`
 * proves that none follows.
 */
function toOriginPhaseCommands(
    origin: AlmConformanceStepInput,
    position: LossPosition
): readonly RallarBlackBoxTestCommand[] {
    const layout = toLayoutReadCommands(origin);
    if (position === 'relay') {
        return [
            ...toCadencedSendCommands(origin, toSequences(RELAY_LOSS_SEQ, TRACK_SENDS)),
            ...toSequences(RELAY_LOSS_SEQ, TRACK_SENDS).flatMap((seq) => toHandleCommands({ ...origin, index: seq })),
            layout.afterRelease
        ];
    }
    return [
        ...toCadencedSendCommands(origin, toSequences(1, 1)),
        ...toHandleCommands({ ...origin, index: 1 }),
        ...toCadencedSendCommands(origin, toSequences(2, 2)),
        ...toHandleCommands({ ...origin, index: 2 }),
        layout.beforeHold,
        toOneFrameLoss(origin, 'origin-loss', 1),
        ...toCadencedSendCommands(origin, toSequences(ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ - 1)),
        ...toSequences(ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ - 1).flatMap((seq) =>
            toHandleCommands({ ...origin, index: seq })
        ),
        toOneFrameLoss(origin, 'origin-loss-release', 0),
        toResultAssertion({
            step: origin,
            name: 'assert-origin-loss-acted',
            resultName: 'origin-loss-release',
            field: 'acted.rewrite',
            operator: 'gte',
            expected: 1
        })
    ];
}

/** Each send one publication cadence after the one before it, the track's first after none. */
function toCadencedSendCommands(
    origin: AlmConformanceStepInput,
    seqs: readonly number[]
): readonly RallarBlackBoxTestCommand[] {
    return seqs.flatMap((seq) => [
        ...(seq === 1 ? [] : [toPauseCommand(origin, `cadence-${seq}`, PUBLICATION_CADENCE_MS)]),
        ...toOrderedSendCommands(origin, seq, { ack: 'receiver', orderingKey: toTrackOrderingKey(origin, origin.role) })
    ]);
}

/**
 * A lost send's handle is read once it ended, within the send's lifetime: `acknowledged` once the repair reached every
 * receiver, `failed` with `receipt-exhausted` or `expired` once one gave it up (D1109). The identity assessment judges
 * the end against the receivers' records after the run.
 */
function toHandleCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    if (!isLostSeq(step.index)) {
        return toReachedCommands(step);
    }
    return toReachedCommands(step).flatMap((command) =>
        command.kind === 'messages.observe' ? [{ ...command, timeoutMs: NON_EXPIRING_TTL_MS }] : []
    );
}

/**
 * The origin's record, once its track is done, of the gap request it admitted for the relayed loss, whose target is the
 * next send, the one that revealed the gap, and of each lost send's repair it stored. The origin repairs either loss
 * once its first hop refused the frame or its ack ran out, before or without any gap request. Each wait is a group of
 * its own, so one that matched nothing leaves the others read; the assessment judges the records after the run.
 */
function toOriginRecord(origin: AlmConformanceStepInput): RallarBlackBoxTestParallelCommand {
    return toRecord(origin, ORIGIN_RECORD_NAME, [
        {
            groupId: `request-${RELAY_LOSS_SEQ}`,
            commands: [toRecordWait(origin, `gap-request-${RELAY_LOSS_SEQ}`, {
                topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
                contains: `"targetMsgId":"${toSentMsgIdReference({ ...origin, index: RELAY_LOSS_SEQ + 1 })}"`,
                payloadFields: {
                    'data.kind': 'control-admission',
                    'data.outcome': 'committed',
                    'data.nackReason': 'gap'
                }
            })]
        },
        ...LOST_SEQS.map((seq) => ({
            groupId: `repair-${seq}`,
            commands: [toRecordWait(origin, `repair-stored-${seq}`, {
                topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
                contains: `"msgId":"${toSentMsgIdReference({ ...origin, index: seq })}"`,
                payloadFields: {
                    'data.kind': 'commit-phases',
                    'data.origin': 'repair',
                    'data.commitOutcome': 'committed'
                }
            })]
        }))
    ]);
}

/**
 * A receiver's record of each lost send of `origin`'s track that it gave up: its `ordering-skip` of that send alone,
 * `gave-up`, and, on a page with a track-break listener, the skip it was told. A send it delivered records failed waits.
 */
function toSkipRecord(hop: AlmConformanceStepInput, origin: AlmConformanceRole): RallarBlackBoxTestParallelCommand {
    const track = toTrackOrderingKey(hop, origin);
    return toRecord(
        hop,
        toSkipRecordName(origin),
        LOST_SEQS.map((seq) => ({
            groupId: `skipped-${seq}`,
            commands: [
                toRecordWait(hop, `gave-up-${seq}-${origin}`, {
                    topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                    contains: `"trackKey":"${track}:`,
                    payloadFields: {
                        'data.kind': 'ordering-skip',
                        'data.fromSeq': seq,
                        'data.throughSeq': seq,
                        'data.reason': 'gave-up'
                    }
                }),
                ...(installsTrackBreakListener(hop)
                    ? [toRecordWait(hop, `told-gave-up-${seq}-${origin}`, {
                        topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
                        payloadFields: {
                            'data.kind': 'ordering-track-break-reported',
                            'data.trackBreak.kind': 'skipped',
                            'data.trackBreak.orderingKey': track,
                            'data.trackBreak.fromSeq': seq,
                            'data.trackBreak.throughSeq': seq,
                            'data.trackBreak.reason': 'gave-up'
                        }
                    })]
                    : [])
            ]
        }))
    );
}

function toRecord(
    step: AlmConformanceStepInput,
    name: string,
    groups: RallarBlackBoxTestParallelCommand['groups']
): RallarBlackBoxTestParallelCommand {
    return {
        kind: 'parallel',
        commandId: toCommandId(step, name),
        continueOnFailure: true,
        timeoutMs: 2 * RECORD_WAIT_MS + RESPONSE_MARGIN_MS,
        groups
    };
}

function toRecordWait(
    step: AlmConformanceStepInput,
    name: string,
    match: Omit<Parameters<typeof toDiagnosticWait>[0], 'step' | 'name' | 'historyFrom'>
): RallarBlackBoxTestCommand {
    return { ...toDiagnosticWait({ step, name, historyFrom: 'cell', ...match }), timeoutMs: RECORD_WAIT_MS };
}

/**
 * `remaining: 1` rewrites the next RTC frame of the cell's type this page writes without its proof, which the page it
 * reaches refuses; `remaining: 0` under the same id clears it and reads whether it acted.
 */
function toOneFrameLoss(step: AlmConformanceStepInput, name: string, remaining: 1 | 0): RallarBlackBoxTestCommand {
    return toRtcRewriteFaultCommand(step, { name, rewrite: 'strip-proof', remaining });
}

/**
 * A page other than `origin` during its track: it enters the track at the first send, arms its one-frame loss once the
 * origin cues the relay phase, clears it once the track is done, and omitted nothing on the track.
 */
function toHopCommands(hop: AlmConformanceStepInput, origin: AlmConformanceRole): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(hop);
    const track = toTrackOrderingKey(hop, origin);
    const originStep = { ...hop, role: origin };
    return [
        toOrderingPositionWait(hop, { name: `entered-${origin}`, status: 'entered', priorSeq: 0, track }),
        { ...toCueWait(cue, toArmCue(origin)), timeoutMs: computePhaseMs(originStep, 'origin') },
        toOneFrameLoss(hop, `relay-loss-${origin}`, 1),
        ...toCueSendCommands(cue, toArmedCue(hop.role, origin)),
        { ...toCueWait(cue, toDoneCue(origin)), timeoutMs: computePhaseMs(originStep, 'relay') },
        toOneFrameLoss(hop, toRelayLossReleaseName(origin), 0),
        toOrderingPositionWait(hop, { name: `no-omitted-${origin}`, status: 'omitted', track, absent: true }),
        toSkipRecord(hop, origin)
    ];
}

/**
 * The page's arrivals once every track it hears is done: no more than one of each send, read without asserting which
 * arrived, since a receiver that gave a lost send up never delivers it. The identity assessment judges the list.
 */
function toReceivedCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toReceivedCommand({
            ...step,
            index: toReceivedIndex(step.role),
            count: toReceivedIndex(step.role),
            absent: true
        })
    ];
}

/** One more than every send of every track the page does not originate. */
function toReceivedIndex(role: AlmConformanceRole): number {
    return ORIGINS.filter((origin) => origin !== role).length * TRACK_SENDS + 1;
}

/** Each origin's track, by the names of the commands the identity assessment reads on each page. */
function toRelayedLoss(): AlmConformanceRelayedLoss {
    return {
        tracks: ORIGINS.map((origin) => {
            const hops = ALM_CONFORMANCE_THREE_AGENT_ROLES.filter((role) => role !== origin);
            return {
                origin,
                sends: toSequences(1, TRACK_SENDS).map((seq) => `send-${seq}`),
                originLoss: { seq: ORIGIN_LOSS_SEQ, release: 'origin-loss-release' },
                relayLoss: {
                    seq: RELAY_LOSS_SEQ,
                    releases: hops.map((role) => ({ role, name: toRelayLossReleaseName(origin) }))
                },
                handles: LOST_SEQS.map((seq) => ({ seq, name: `observe-acknowledged-${seq}` })),
                record: ORIGIN_RECORD_NAME,
                receivers: hops.map((role) => ({
                    role,
                    received: `received-${toReceivedIndex(role)}`,
                    record: toSkipRecordName(origin)
                }))
            };
        })
    };
}

function isLostSeq(seq: number): boolean {
    return LOST_SEQS.some((lost) => lost === seq);
}

function toSkipRecordName(origin: AlmConformanceRole): string {
    return `skip-record-${origin}`;
}

/** The longest one phase of `origin`'s track can take, which a page's wait for the phase's end must cover. */
function computePhaseMs(origin: AlmConformanceStepInput, position: LossPosition): number {
    return computeCommandsTimeoutMs(
        toOriginPhaseCommands(origin, position),
        `a page's wait for ${origin.role}'s ${position} phase`
    );
}

function computeTrackMs(origin: AlmConformanceStepInput): number {
    return computePhaseMs(origin, 'origin') + computePhaseMs(origin, 'relay');
}

/** The cell's key, then the origin's role: each origin's track has a key of its own. */
function toTrackOrderingKey(step: AlmConformanceStepInput, origin: AlmConformanceRole): string {
    return `${toOrderingKey(step)}:${origin}`;
}

function toOtherRoles(step: AlmConformanceStepInput): readonly AlmConformanceRole[] {
    return step.roles.filter((role) => role !== step.role);
}

/** A page's release of the loss it armed for `origin`'s track, whose result the identity assessment reads. */
function toRelayLossReleaseName(origin: AlmConformanceRole): string {
    return `relay-loss-${origin}-release`;
}

function toReadyCue(role: AlmConformanceRole): string {
    return `${role}-ready`;
}

function toArmCue(origin: AlmConformanceRole): string {
    return `arm-${origin}`;
}

function toArmedCue(hop: AlmConformanceRole, origin: AlmConformanceRole): string {
    return `${hop}-armed-${origin}`;
}

function toDoneCue(origin: AlmConformanceRole): string {
    return `${origin}-done`;
}
