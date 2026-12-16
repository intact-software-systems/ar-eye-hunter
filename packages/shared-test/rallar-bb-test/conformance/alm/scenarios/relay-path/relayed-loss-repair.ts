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
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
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

/**
 * The sends of each origin's track; the origin loses its own frame of the third, a relay its forward of the fifth. One
 * send follows each loss and reveals the gap to the receiver that missed it; each further send would add 58 s to the
 * three-agent family's worst case (`alm-lane-family-timeout-ms.ts`).
 */
const TRACK_SENDS = 6;
const ORIGIN_LOSS_SEQ = 3;
const RELAY_LOSS_SEQ = 5;

/** The pages that originate a track, one after the other; recipient-b only receives. */
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];

/** Where a track's one loss happens: the origin's own first hop, or a forward by a page that relays the track. */
type LossPosition = 'origin' | 'relay';

/**
 * A loss on a relayed path is repaired while the track keeps going. The room is reshaped into a path of three, so at
 * least one origin is an end whose far receiver is reached only through the middle. Each origin in turn sends a
 * receipted ordered track of six; it loses its own frame of the third, which the first hop refuses `missing-proof`, and
 * once the first four read `acknowledged` each other page loses the next frame of the cell's type it writes, which only
 * a relay writes: its forward of the fifth. Each receiver enters at the first send, receives every send once and omits
 * nothing; each origin reads every handle `acknowledged` and its layout unchanged. After the run some page's release
 * must read that its loss acted (`assessAlmRelayedLoss`). A runner too loaded to repair before a browser's give-up
 * (D1109, 7 to 10.5 s) fails plainly, the lost send's handle reading `receipt-exhausted`.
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
    relayedLossReleases: ORIGINS.flatMap((origin) =>
        ALM_CONFORMANCE_THREE_AGENT_ROLES.filter((role) => role !== origin).map((role) => ({
            role,
            name: toRelayLossReleaseName(origin)
        }))
    ),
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
 * One phase of the track: the origin phase sends the first four, rewriting one frame of the third; the relay phase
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

/**
 * A lost send's handle may read `acknowledged` only once its repair arrived, within the send's lifetime. A receiver
 * that gave the send up never receipts it, so the handle ends `failed` with `receipt-exhausted` instead (D1109), which
 * the lost send's own assertion names before the handle's state is compared.
 */
function toHandleCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    if (step.index !== ORIGIN_LOSS_SEQ && step.index !== RELAY_LOSS_SEQ) {
        return toReachedCommands(step);
    }
    return toReachedCommands(step).flatMap((command) =>
        command.kind === 'messages.observe'
            ? [{ ...command, timeoutMs: NON_EXPIRING_TTL_MS }, toNotGivenUpAssertion(step)]
            : [command]
    );
}

function toNotGivenUpAssertion(step: AlmConformanceMessageStepInput): RallarBlackBoxTestCommand {
    return toResultAssertion({
        step,
        name: `assert-lost-${step.index}-repaired-before-a-receiver-gave-it-up`,
        resultName: `observe-acknowledged-${step.index}`,
        field: 'failure.kind',
        operator: 'notEquals',
        expected: 'receipt-exhausted'
    });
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
