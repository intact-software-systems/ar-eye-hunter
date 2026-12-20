import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_RTC_ALONE_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toOrderingPositionWait
} from '../../alm-conformance-diagnostic-waits.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import {
    toOrderedSendCommands,
    toOrderingKey,
    toReachedCommands,
    toSentCommands,
    type AlmConformanceOrderedSendOptions
} from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceMessageStepInput,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceScenarioId,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId, toConnectionName, toScenarioTypeId } from '../../alm-conformance-step-identities.ts';
import { isAlmToldSkipRecorded } from '../../cell/alm-cell-told-skip-waits.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';
import { toLayoutReadCommands } from '../../cell/to-layout-read-commands.ts';
import { toPathTopologyConfigCommand } from '../../cell/to-path-topology-config-command.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';
import {
    HELD_SEQ,
    toHeldHandleObserveCommand,
    toHeldHandleOutcomeCommands,
    toHeldSendGaveUpCueCommands,
    toRelayedGapOutcomeCommands
} from './relayed-gap-outcome.ts';

/** What one statement of the cell sends and proves: its receipt, the request that releases the hold, its handles. */
interface RelayedGapRenewalStatement {
    readonly scenarioId: Extract<AlmConformanceScenarioId, 'relayed-gap-renewal' | 'relayed-unreceipted-gap-renewal'>;
    readonly ack: NonNullable<AlmConformanceOrderedSendOptions['ack']>;
    /** The lowest gap request each origin waits for from each of its receivers before it releases its hold. */
    readonly requestNumber: number;
    /** How an origin reads one of its handles once its hold is released. */
    readonly toHandleCommands: (step: AlmConformanceMessageStepInput) => readonly RallarBlackBoxTestCommand[];
    /**
     * Whether an origin judges how its held send's handle ended, last, once a receiver could say it gave the send up;
     * only a receipt runs out where a receiver gave it up.
     */
    readonly judgesHeldHandle: boolean;
}

interface AlmConformanceGapRequestAdmissionWaitInput {
    readonly step: AlmConformanceStepInput;
    readonly name: string;
    /** The lowest request for its sequences the gap NACK may be: 1 for the report an arrival causes, one more per renewal. */
    readonly requestNumber: number;
    /** A result reference to an arrival the origin received from the receiver whose request the wait matches. */
    readonly logicalRecipientPeerId: string;
}

/** The commands of an origin from `first` to `last`, both included, by their command ids, and what must outlast them. */
interface RelayedGapRenewalCommandRange {
    readonly first: string;
    readonly last: string;
    readonly coveredBy: string;
}

/**
 * The latest after the gap opened that a punctual receiver's last request leaves: every renewal interval stretched by
 * the most a receiver may draw.
 */
const LAST_GAP_REQUEST_LEAVES_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs
    .reduce((sumMs, intervalMs) => sumMs + intervalMs, 0) * AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;
/**
 * What the hold budget leaves the relay and the origin's commit once the last request left: the remainder of a sum
 * sized on the slowest holds measured, not a bound the cell asserts on how fast an origin admits a request.
 */
const GAP_REQUEST_ADMISSION_ALLOWANCE_MS = 19_500;
/** How long after its third send an origin waits for a request from each of its receivers; both waits share it. */
const HOLD_BUDGET_MS = LAST_GAP_REQUEST_LEAVES_MS + GAP_REQUEST_ADMISSION_ALLOWANCE_MS;
/**
 * How long the held send may take, once released, to reach every page: its handle's read, which starts after the release
 * and the first handle's read, and a receiver's wait for the third send, which follows that send's arrival.
 */
const RELEASE_BUDGET_MS = 30_000;

/** The pages that originate a track; recipient-b only receives. */
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];
const SEQS = [1, 2, 3] as const;

/**
 * A gap renewal crosses a relay: the start state reshapes the room into a path, and the sender and the owner each
 * originate an ordered `ack: 'receiver'` track of three to the other two pages. Three sessions in a tree whose degree is
 * at most two form a path with one middle, so at least one of two origins is an end: its far receiver reaches it only
 * through the middle, which forwards that receiver's gap NACKs. Each origin holds its own second send at its RTC
 * transport by message id, once both receivers entered its track at the first: the hold drops the original, every
 * gap repair and every receipt retry of it alike, so the gap stays open while each receiver renews its request. Each
 * origin releases the hold only once it admitted a gap request numbered 3 or later from each receiver, both within one
 * hold budget counted from its third send. Its sends state a lifetime that covers every command from the held send to
 * its handle, so the hold, the release, the repair it lets out and that repair's receipt all fit in the held send's
 * life. Request 3 is the proof: it lands after the origin's 2 s receipt retry of the third send, the message that
 * revealed the gap, so the relay must still forward a renewal once that retry passed it; any later request lands later
 * still. Its margin is narrow: request 3 leaves 3 to 4.5 s after the gap opened and a receiver gives the gap up from
 * 7 s, so about 2.5 s lie between the latest request 3 and the earliest give-up for the relay, the origin's release and
 * the repair's way back. After the run the identity assessment fails the cell unless at least one origin admitted a request 3 or later
 * that a relay sent for its receiver; the cell asserts neither which page relays nor whose track: each admitted request
 * names the peer that sent it, which the assessment compares with the receiver it speaks for. No step reads which page
 * is the middle. The cell needs that middle to stand for as long as an origin holds: a copy prepared before a re-plan
 * keeps its old next hop. So the lane's server is started with an RTT re-plan age far longer than any hold measured,
 * each origin reads its accepted layout before its hold and right after its release, and the two are compared after the
 * run. Over `rtc` alone: a WS fallback would carry the held message or the renewal around the relay. Every receiver
 * hears each origin's three sends in order: it enters the track at the first, releases the third from its buffer once
 * the second arrives or once it gave the second up, within the track budget from its entry, and omits nothing. Each
 * heard track's held send is delivered or told skipped in its place, and the held send's handle ends `acknowledged`,
 * or `failed` with `receipt-exhausted` where a receiver gave it up (ruled 2026-12-20: "Accept skip here too
 * (Recommended)"); the origin judges that last, and the second end only once a receiver said on the cue channel that it
 * was told the `gave-up` skip of the send. The tracks run on one type, so each
 * origin's track has its own ordering key and a receiver tells them apart by the key and the sender's peer id, which
 * each page states on the cue channel before `start`. A middle origin's type hold, which covers its second send until
 * the message hold takes over, can drop a forward of the other origin's frame once; that attempt settles `not-ready`
 * and is resubmitted. The owner resets the topology only once both origins read their last handle.
 */
export const relayedGapRenewal: AlmConformanceScenarioDefinition = toRelayedGapRenewal({
    scenarioId: 'relayed-gap-renewal',
    ack: 'receiver',
    requestNumber: 3,
    toHandleCommands: toReceiptedHandleCommands,
    judgesHeldHandle: true
});

/**
 * The same path and holds with unreceipted sends: nothing retries the revealing message, so any committed renewal
 * proves the relayed renewal and each origin releases after request 2 or later from each receiver. Each handle is read
 * once its carrier took the send.
 */
export const relayedUnreceiptedGapRenewal: AlmConformanceScenarioDefinition = toRelayedGapRenewal({
    scenarioId: 'relayed-unreceipted-gap-renewal',
    ack: 'none',
    requestNumber: 2,
    toHandleCommands: toSentCommands,
    judgesHeldHandle: false
});

/**
 * A receipted handle ends `acknowledged`; the held send's may instead run out of its receipt where a receiver gave it
 * up, which a run that records no told skips cannot tell from a lost send, so there it too must end `acknowledged`.
 * Where skips are recorded the held send's handle is only read here; `toHeldHandleClaims` judges it.
 */
function toReceiptedHandleCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return step.index === HELD_SEQ && isAlmToldSkipRecorded(step)
        ? [toHeldHandleObserveCommand(step)]
        : toReachedCommands(step);
}

/**
 * The origin judges its held send's handle last: a receipt that ran out holds only once a receiver said it was told
 * the `gave-up` skip of the send. Each receiver says so once it heard the track out, which an origin receiving the
 * other track does only after reading its own handles, so a judgement made with the handle's read would wait on an
 * origin that waits on it.
 */
function toHeldHandleClaims(
    origin: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    return statement.judgesHeldHandle && isAlmToldSkipRecorded(origin)
        ? toHeldHandleOutcomeCommands(
            { ...origin, index: HELD_SEQ },
            toCueWait(toCueStep(origin), toGaveUpCue(origin.role))
        )
        : [];
}

/**
 * Once the page heard `origin`'s track out, it says on the cue channel whether it was told the `gave-up` skip of the
 * held send, which the origin's judgement of its handle waits for.
 */
function toGaveUpCueCommands(
    step: AlmConformanceStepInput,
    origin: AlmConformanceRole,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    return statement.judgesHeldHandle && isAlmToldSkipRecorded(step)
        ? [
            toHeldSendGaveUpCueCommands(step, {
                name: `gave-up-cue-${origin}`,
                orderingKey: toOriginOrderingKey(step, origin),
                cueCommands: toCueSendCommands(toCueStep(step), toGaveUpCue(origin))
            })
        ]
        : [];
}

/**
 * The `control-admission` event in which the origin commits a gap NACK numbered `requestNumber` or later that speaks
 * for one receiver, whichever peer sent it: the receiver itself, or a relay that forwarded it. The number is a floor,
 * not an exact match: the protocol does not order commits across request numbers, since every committed request or
 * repair on the held message bumps its version fence and a loser is replayed, so a later request can commit first.
 */
function toGapRequestAdmissionWait(
    { step, name, requestNumber, logicalRecipientPeerId }: AlmConformanceGapRequestAdmissionWaitInput
): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step,
        name,
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"nackLogicalRecipientPeerId":"${logicalRecipientPeerId}"`,
        payloadFields: { 'data.kind': 'control-admission', 'data.outcome': 'committed', 'data.nackReason': 'gap' }
    });
    return {
        ...wait,
        match: { ...wait.match, payloadMinimums: { 'data.nackGapRequestNumber': requestNumber } },
        timeoutFrom: toHoldAnchor(step),
        timeoutMs: HOLD_BUDGET_MS
    };
}

/** The gap opens with the origin's third send, so its request waits count their shared budget from that send's end. */
function toHoldAnchor(origin: AlmConformanceStepInput): string {
    return `{resultCache.${toCommandId(origin, 'send-3')}.endedAtEpochMs}`;
}

/** The name of an origin's wait for a gap request numbered `requestNumber` or later that speaks for `recipient`. */
export function toGapRequestWaitName(recipient: AlmConformanceRole, requestNumber: number): string {
    return `gap-request-${requestNumber}-for-${recipient}`;
}

function toRelayedGapRenewal(statement: RelayedGapRenewalStatement): AlmConformanceScenarioDefinition {
    return {
        scenarioId: statement.scenarioId,
        scenarioKey: statement.scenarioId,
        roomTopology: 'reshaped',
        tags: FULL_TAGS,
        carriers: ALM_CONFORMANCE_RTC_ALONE_CARRIERS,
        roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
        laneFamily: 'three-agent',
        orderedTrackRate: { figure: 'raised', roles: ORIGINS },
        connect: { minReadyPeers: 1, toldSkipsOnEveryRole: true },
        relayedGapRenewalOrigins: { roles: ORIGINS, requestNumber: statement.requestNumber },
        toRecipeRunExtensionMs: (step) =>
            Math.max(...ORIGINS.map((origin) => computeTrackBudgetMs({ ...step, role: origin }, statement))),
        toSenderCommands: (sender) => toSenderCommands(sender, statement),
        toRecipientCommands: (recipient) =>
            recipient.role === 'receiver'
                ? toOwnerCommands(recipient, statement)
                : toMemberCommands(recipient, statement)
    };
}

/** The sender listens, states its peer id, and originates once the owner cued `start`. */
function toSenderCommands(
    sender: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(sender);
    return [
        ...toCueListenCommands(cue),
        ...toCueSendCommands(cue, toHereCue(sender.role)),
        toCueWait(cue, 'start'),
        ...toHereWaits(sender),
        ...toOriginCommands(sender, statement)
    ];
}

/**
 * The owner's start state writes the path. It cues `start` once both other pages stated their peer ids, so every page
 * listens before either origin sends, and resets the path once the sender read its last handle after the owner's own.
 */
function toOwnerCommands(
    owner: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(owner);
    return [
        ...toCueListenCommands(cue),
        ...toHereWaits(owner),
        ...toCueSendCommands(cue, toHereCue(owner.role)),
        ...toCueSendCommands(cue, 'start'),
        ...toOriginCommands(owner, statement),
        toCueWait(cue, toReadCue('sender')),
        toPathTopologyConfigCommand(owner, 'reset')
    ];
}

/**
 * Recipient-b receives both first sends, enters both tracks, then hears both tracks out and holds its page until both
 * origins read their handles. Neither origin sends past its first before recipient-b's cue, so its first two arrivals
 * are the two first sends.
 */
function toMemberCommands(
    member: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(member);
    return [
        ...toCueListenCommands(cue),
        ...toCueSendCommands(cue, toHereCue(member.role)),
        toCueWait(cue, 'start'),
        ...toHereWaits(member),
        toReceivedCommand({ ...member, index: 2, count: 2, absent: false }),
        ...ORIGINS.flatMap((origin) => toEnteredCommands(member, origin)),
        ...ORIGINS.flatMap((origin) => [
            ...toTrackOrderWaits(member, origin, statement),
            ...toGaveUpCueCommands(member, origin, statement)
        ]),
        ...toHeldOutcomeCommands(member, ORIGINS)
    ];
}

/**
 * An origin sends its first, receives the other origin's first and enters that track as its receiver: the other origin
 * sends nothing more before this page's cue. It opens its own gap only once both of its receivers entered its track at
 * the first: a receiver whose first frame is the third would enter there and never report the gap (D630). It releases
 * its hold once each receiver's request at or past the number committed, reads its handles, and then proves the other
 * origin's track arrived in order.
 */
function toOriginCommands(
    origin: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const other = toOtherOrigin(origin.role);
    return [
        ...toOriginTrackCommands(origin, statement),
        ...toCueSendCommands(toCueStep(origin), toReadCue(origin.role)),
        ...toTrackOrderWaits(origin, other, statement),
        ...toGaveUpCueCommands(origin, other, statement),
        ...toHeldOutcomeCommands(origin, [other]),
        ...toHeldHandleClaims(origin, statement)
    ];
}

/**
 * The origin's track from its first send to its last handle, each send stating a lifetime that covers every command
 * from the held send to its handle. Those commands include the sends, so the lifetime is summed over the track built
 * without one, whose command budgets are the same.
 */
function toOriginTrackCommands(
    origin: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const ttlMs = computeOriginRangeMs(origin, toTrackCommands(origin, statement, undefined), {
        first: toCommandId(origin, `send-${HELD_SEQ}`),
        last: toHeldHandleReadId(origin, statement),
        coveredBy: `the lifetime of ${origin.role}'s sends`
    });
    return toTrackCommands(origin, statement, ttlMs);
}

/** The origin's sends, its hold, its waits for the requests, the release and its handles; `ttlMs` absent, no lifetime. */
function toTrackCommands(
    origin: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement,
    ttlMs: number | undefined
): readonly RallarBlackBoxTestCommand[] {
    const options: AlmConformanceOrderedSendOptions = {
        ack: statement.ack,
        orderingKey: toOriginOrderingKey(origin, origin.role),
        commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS,
        ...(ttlMs === undefined ? {} : { ttlMs })
    };
    const receivers = toOtherRoles(origin);
    const layout = toLayoutReadCommands(origin);
    return [
        ...toOrderedSendCommands(origin, 1, options),
        toReceivedCommand({ ...origin, index: 1, count: 1, absent: false }),
        ...toEnteredCommands(origin, toOtherOrigin(origin.role)),
        ...receivers.map((receiver) => toCueWait(toCueStep(origin), toEnteredCue(receiver, origin.role))),
        layout.beforeHold,
        ...toHeldSendCommands({ ...origin, index: HELD_SEQ }, toOrderedSendCommands(origin, HELD_SEQ, options)),
        ...toOrderedSendCommands(origin, 3, options),
        ...receivers.map((receiver) =>
            toGapRequestAdmissionWait({
                step: origin,
                name: toGapRequestWaitName(receiver, statement.requestNumber),
                requestNumber: statement.requestNumber,
                logicalRecipientPeerId: toPeerIdReference(origin, receiver)
            })
        ),
        ...toHeldMessageFaultCommands({ ...origin, index: HELD_SEQ }, `release-message-${HELD_SEQ}`, 0),
        layout.afterRelease,
        ...SEQS.flatMap((index) => toOriginHandleCommands({ ...origin, index }, statement))
    ];
}

/**
 * The handle of `step.index`. The held send's is read within the release budget, past the lane's deadline that caps
 * an ordinary read: its read starts once the release let out its repair.
 */
function toOriginHandleCommands(
    step: AlmConformanceMessageStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    return statement.toHandleCommands(step).map((command) =>
        step.index === HELD_SEQ && command.kind === 'messages.observe'
            ? { ...command, timeoutMs: RELEASE_BUDGET_MS }
            : command
    );
}

/** The read of the held send's handle, which ends the range its sends' lifetime covers. */
function toHeldHandleReadId(origin: AlmConformanceStepInput, statement: RelayedGapRenewalStatement): string {
    const read = statement.toHandleCommands({ ...origin, index: HELD_SEQ }).find((command) =>
        command.kind === 'messages.observe'
    );
    assertHeldHandleRead(origin, read);
    return read.commandId;
}

/** Every statement's handle commands read the handle they name; one that reads none is a broken builder. */
function assertHeldHandleRead(
    origin: AlmConformanceStepInput,
    read: RallarBlackBoxTestCommand | undefined
): asserts read is RallarBlackBoxTestCommand & { readonly commandId: string; } {
    if (read?.commandId === undefined) {
        throw new Error(`${origin.scenarioKey} ${origin.role} reads no handle of its held send.`);
    }
}

/**
 * How long a page waits, from its entry into `origin`'s track, for that track's third send: every command of the origin
 * from the admission of its first send, which a receiver can enter the track ahead of, up to the release of its second,
 * and then the release budget for the released send to arrive. It is the cell's longest step.
 */
function computeTrackBudgetMs(origin: AlmConformanceStepInput, statement: RelayedGapRenewalStatement): number {
    return computeOriginRangeMs(origin, toOriginTrackCommands(origin, statement), {
        first: toCommandId(origin, 'observe-admitted-1'),
        last: toCommandId(origin, `release-message-${HELD_SEQ}-rtc`),
        coveredBy: `a page's wait for ${origin.role}'s track`
    }) + RELEASE_BUDGET_MS;
}

/**
 * The longest the origin's commands in `range` can run one after another. Its two request waits end by one deadline,
 * the hold budget from its third send, so the range counts that budget once.
 */
function computeOriginRangeMs(
    origin: AlmConformanceStepInput,
    commands: readonly RallarBlackBoxTestCommand[],
    range: RelayedGapRenewalCommandRange
): number {
    const ids = commands.map((command) => command.commandId);
    const inRange = commands.slice(ids.indexOf(range.first), ids.indexOf(range.last) + 1);
    assertOriginRange(origin, inRange, range);
    const isRequestWait = (command: RallarBlackBoxTestCommand) =>
        command.kind === 'wait' && command.timeoutFrom === toHoldAnchor(origin);
    return computeCommandsTimeoutMs(inRange.filter((command) => !isRequestWait(command)), range.coveredBy) +
        (inRange.some(isRequestWait) ? HOLD_BUDGET_MS : 0);
}

/** A range the builder names runs from its first command to its last; one that does not is a broken builder. */
function assertOriginRange(
    origin: AlmConformanceStepInput,
    inRange: readonly RallarBlackBoxTestCommand[],
    range: RelayedGapRenewalCommandRange
): void {
    if (inRange[0]?.commandId !== range.first || inRange.at(-1)?.commandId !== range.last) {
        throw new Error(`${origin.scenarioKey} ${origin.role} has no commands from ${range.first} to ${range.last}.`);
    }
}

/** The page entered `origin`'s track at its first send, and says so on the cue channel. */
function toEnteredCommands(
    step: AlmConformanceStepInput,
    origin: AlmConformanceRole
): readonly RallarBlackBoxTestCommand[] {
    return [
        toOrderingPositionWait(step, {
            name: `entered-${origin}`,
            status: 'entered',
            priorSeq: 0,
            track: toTrack(step, origin)
        }),
        ...toCueSendCommands(toCueStep(step), toEnteredCue(step.role, origin))
    ];
}

/**
 * The page released `origin`'s third send from its buffer once the second arrived and handed it to the application,
 * and omitted nothing on the track. The release's effect id is `release:<track key>:<seq>` with the track key
 * URI-encoded; a session id is URL-safe base64, so the sender's peer id reads the same encoded. Its `dispatch-decision`
 * reads `port-returned` only once the application got the send: a release whose claim settles with nothing handed over
 * states none. The wait counts the track budget from the page's entry into the track, so a second track's wait does
 * not start its clock only once the first ended.
 */
function toTrackOrderWaits(
    step: AlmConformanceStepInput,
    origin: AlmConformanceRole,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const track = toTrack(step, origin);
    const key = encodeURIComponent(`${toOriginOrderingKey(step, origin)}:`);
    return [
        {
            ...toDiagnosticWait({
                step,
                name: `release-buffered-3-${origin}`,
                topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                historyFrom: 'cell',
                contains: `"effectId":"release:${key}${toPeerIdReference(step, origin)}%3A0:3"`,
                payloadFields: { 'data.kind': 'dispatch-decision', 'data.disposition': 'port-returned' }
            }),
            timeoutFrom: `{resultCache.${toCommandId(step, `entered-${origin}`)}.value.event.atEpochMs}`,
            timeoutMs: computeTrackBudgetMs({ ...step, role: origin }, statement)
        },
        toOrderingPositionWait(step, { name: `no-omitted-${origin}`, status: 'omitted', track, absent: true })
    ];
}

/**
 * The page's count of the cell's copies once it heard `origins`' tracks out. A receiver may give a held send up, so
 * the page ends with each heard track's held send either handed over in order or told skipped, never neither nor both
 * (ruled 2026-12-19 for the unreceipted cell, 2026-12-20 for the receipted one); recipient-b reads that only once both
 * origins read their handles, so a late copy has every chance to show. A run that records no told skips cannot tell a
 * skip from silence, so it claims every copy.
 */
function toHeldOutcomeCommands(
    step: AlmConformanceStepInput,
    origins: readonly AlmConformanceRole[]
): readonly RallarBlackBoxTestCommand[] {
    const deliveredCount = origins.length * SEQS.length;
    const readCues = step.role === 'recipient-b'
        ? ORIGINS.map((origin) => toCueWait(toCueStep(step), toReadCue(origin)))
        : [];
    if (!isAlmToldSkipRecorded(step)) {
        return [
            toReceivedCommand({ ...step, index: deliveredCount, count: deliveredCount, absent: false }),
            ...readCues
        ];
    }
    return [
        ...readCues,
        ...toRelayedGapOutcomeCommands(step, {
            origins,
            toOrderingKey: (origin) => toOriginOrderingKey(step, origin),
            toHeldCopyWait: (origin, absent) => toHeldCopyWait(step, origin, absent),
            toCountCommands: (name, toldCount) => toCopyCountCommands(step, name, deliveredCount - toldCount)
        })
    ];
}

/** The page's copy of `origin`'s held send, named by the cell's type, the send's sequence, and the origin's peer id. */
function toHeldCopyWait(
    step: AlmConformanceStepInput,
    origin: AlmConformanceRole,
    absent: boolean
): RallarBlackBoxTestWaitCommand {
    return {
        kind: 'wait',
        commandId: toCommandId(step, `held-copy-${origin}`),
        match: {
            kind: 'message',
            connection: toConnectionName(step),
            payloadFields: { 'data.typeId': toScenarioTypeId(step), 'data.payload.seq': HELD_SEQ },
            contains: `"senderId":"${toPeerIdReference(step, origin)}"`
        },
        ...(absent ? { absent: true } : {}),
        timeoutMs: 0
    };
}

/** The page holds exactly `count` copies of the cell's type: the held sends it was handed and every other send. */
function toCopyCountCommands(
    step: AlmConformanceStepInput,
    name: string,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    return [
        {
            ...toReceivedCommand({ ...step, index: count, count, absent: false }),
            commandId: toCommandId(step, `${name}-received-${count}`)
        },
        {
            ...toReceivedCommand({ ...step, index: count + 1, count: count + 1, absent: true }),
            commandId: toCommandId(step, `${name}-not-received-${count + 1}`),
            windowMs: 0,
            timeoutMs: RESPONSE_MARGIN_MS
        }
    ];
}

/** Each page waits for the peer id every other page states before `start`, so it can name their tracks and requests. */
function toHereWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return toOtherRoles(step).map((role) => toCueWait(toCueStep(step), toHereCue(role)));
}

/** `<origin's ordering key>:<origin's peer id>`, the head of the track key the page states positions on. */
function toTrack(step: AlmConformanceStepInput, origin: AlmConformanceRole): string {
    return `${toOriginOrderingKey(step, origin)}:${toPeerIdReference(step, origin)}`;
}

/** The cell's key, then the origin's role: each origin's track keeps the cell's key as its head. */
function toOriginOrderingKey(step: AlmConformanceStepInput, origin: AlmConformanceRole): string {
    return `${toOrderingKey(step)}:${origin}`;
}

/** The peer id `role` stated on the cue channel, read from this page's arrival of that cue. */
function toPeerIdReference(step: AlmConformanceStepInput, role: AlmConformanceRole): string {
    const arrival = toCueWait(toCueStep(step), toHereCue(role));
    return `{resultCache.${arrival.commandId}.value.event.payload.senderId}`;
}

function toOtherOrigin(origin: AlmConformanceRole): AlmConformanceRole {
    return origin === 'sender' ? 'receiver' : 'sender';
}

function toOtherRoles(step: AlmConformanceStepInput): readonly AlmConformanceRole[] {
    return step.roles.filter((role) => role !== step.role);
}

function toHereCue(role: AlmConformanceRole): string {
    return `${role}-here`;
}

function toEnteredCue(receiver: AlmConformanceRole, origin: AlmConformanceRole): string {
    return `${receiver}-entered-${origin}`;
}

function toReadCue(origin: AlmConformanceRole): string {
    return `${origin}-read`;
}

function toGaveUpCue(origin: AlmConformanceRole): string {
    return `${origin}-held-send-given-up`;
}
