import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_TTL_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_RTC_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toOrderingPositionWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toRtcRewriteFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toOrderedSendCommands, toOrderingKey, toReachedCommands } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceMessageStepInput,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';
import { toLayoutReadCommands } from '../../cell/to-layout-read-commands.ts';
import { toPathTopologyConfigCommand } from '../../cell/to-path-topology-config-command.ts';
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

/** The sends of each origin's track; the origin loses its own frame of the third, a relay its forward of the tenth. */
const TRACK_SENDS = 16;
const ORIGIN_LOSS_SEQ = 3;
const RELAY_LOSS_SEQ = 10;

/** The pages that originate a track, one after the other; recipient-b only receives. */
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];

/** Where a track's one loss happens: the origin's own first hop, or a forward by a page that relays the track. */
type LossPosition = 'origin' | 'relay';

/**
 * A loss on a relayed path is repaired while the track keeps going. The start state reshapes the room into a path of
 * three, so at least one of the two origins is an end, whose track reaches its far receiver only through the middle.
 * The sender's track runs first, then the owner's, each a receipted ordered track of sixteen sends one publication
 * cadence apart. Each origin rewrites exactly one frame of its third send without its proof as it writes it, so the
 * first hop refuses it `missing-proof` and the origin's carrier reports it sent: a loss nothing holds back, which only
 * the receivers' gap reports and the origin's receipt can repair. The sends after it keep their cadence. Once every
 * handle of the first nine read `acknowledged`, each other page rewrites exactly one frame of the cell's type it writes
 * next, which only a page that relays the track writes: its forward of the tenth send, which the far receiver alone
 * misses. Every page records its next hops; the cell asserts neither which page relays nor which receiver repaired
 * what. Each receiver enters each track at its first send, receives every send of both tracks and omits nothing, and
 * each origin reads every handle `acknowledged`, a lost send's within its lifetime. Each origin reads its accepted
 * layout before its first loss and after its last handle, so a re-plan under the track fails the cell by name.
 */
export const relayedLossRepair: AlmConformanceScenarioDefinition = {
    scenarioId: 'relayed-loss-repair',
    scenarioKey: 'relayed-loss-repair',
    roomTopology: 'reshaped',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_RTC_CARRIERS,
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    connect: { minReadyPeers: 1 },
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
        ...toCueSendCommands(cue, toDoneCue(origin.role))
    ];
}

/**
 * One phase of the track: the origin phase sends the first nine, rewriting one frame of the third; the relay phase
 * sends the rest, the other pages having armed their rewrite. No handle is read between the sends after a loss, so
 * nothing waits on the repair; the phase ends once every handle it sent read `acknowledged`.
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

/** A lost send's handle may read `acknowledged` only once its repair arrived, within the send's lifetime. */
function toHandleCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    const lost = step.index === ORIGIN_LOSS_SEQ || step.index === RELAY_LOSS_SEQ;
    return toReachedCommands(step).map((command) =>
        lost && command.kind === 'messages.observe' ? { ...command, timeoutMs: NON_EXPIRING_TTL_MS } : command
    );
}

/**
 * `remaining: 1` rewrites the next RTC frame of the cell's type this page writes without its proof, which the page it
 * reaches refuses; `remaining: 0` under the same id clears it, whether or not it acted.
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
        toOneFrameLoss(hop, `relay-loss-${origin}-release`, 0),
        toOrderingPositionWait(hop, { name: `no-omitted-${origin}`, status: 'omitted', track, absent: true })
    ];
}

/** Every send of every track this page does not originate arrived once. */
function toReceivedCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const count = ORIGINS.filter((origin) => origin !== step.role).length * TRACK_SENDS;
    return [
        toReceivedCommand({ ...step, index: count, count, absent: false }),
        toReceivedCommand({ ...step, index: count + 1, count: count + 1, absent: true })
    ];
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
