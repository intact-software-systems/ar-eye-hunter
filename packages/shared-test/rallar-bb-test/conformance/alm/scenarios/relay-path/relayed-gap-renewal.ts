import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestParallelCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_RTC_ALONE_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    ALM_STORAGE_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toOrderingPositionWait
} from '../../alm-conformance-diagnostic-waits.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import { toObserveCommand, toResultAssertion } from '../../alm-conformance-message-commands.ts';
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
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';
import { toLayoutReadCommands } from '../../cell/to-layout-read-commands.ts';
import { toPathTopologyConfigCommand } from '../../cell/to-path-topology-config-command.ts';
import { installsTrackBreakListener } from '../../lane/installs-track-break-listener.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';

/** What one statement of the cell sends and proves: its receipt, the request that releases the hold, its handles. */
interface RelayedGapRenewalStatement {
    readonly scenarioId: Extract<AlmConformanceScenarioId, 'relayed-gap-renewal' | 'relayed-unreceipted-gap-renewal'>;
    readonly ack: NonNullable<AlmConformanceOrderedSendOptions['ack']>;
    /** The gap request each receiver sends before it waits for its give-up, and the lowest a relay must forward. */
    readonly requestNumber: number;
    /** How an origin reads its first handle once its hold is released. */
    readonly toHandleCommands: (step: AlmConformanceMessageStepInput) => readonly RallarBlackBoxTestCommand[];
    /** How an origin reads the handle of its third send, which each receiver held until it gave the second up. */
    readonly toRevealingHandleCommands: (step: AlmConformanceMessageStepInput) => readonly RallarBlackBoxTestCommand[];
    /** The read of the third send's handle whose receipt may end either way; absent when the cell asks no receipt. */
    readonly eitherEndResultName?: string;
    /** How an origin reads the handle of the send both its receivers gave up, once its hold is released. */
    readonly toGivenUpHandleCommands: (step: AlmConformanceMessageStepInput) => readonly RallarBlackBoxTestCommand[];
}

/** A page that receives `origin`'s track: what it waits for and by when. */
interface RelayedGapRenewalReceiverInput {
    readonly step: AlmConformanceStepInput;
    readonly origin: AlmConformanceRole;
    /** The gap request the page sends for the origin's second before it waits for its give-up. */
    readonly requestNumber: number;
    readonly deadline: Pick<RallarBlackBoxTestWaitCommand, 'timeoutFrom' | 'timeoutMs'>;
}

/** What one wait of a forward record matches, beyond the page and the cell. */
interface RelayedGapRenewalForwardMatch {
    readonly topic: typeof ALM_INBOUND_DIAGNOSTICS_TOPIC | typeof ALM_OUTBOUND_DIAGNOSTICS_TOPIC;
    readonly contains: string;
    readonly payloadFields: Readonly<Record<string, string>>;
    readonly payloadMinimums?: Readonly<Record<string, number>>;
}

/** The commands of an origin from `first` to `last`, both included, by their command ids, and what must outlast them. */
interface RelayedGapRenewalCommandRange {
    readonly first: string;
    readonly last: string;
    readonly coveredBy: string;
}

/**
 * The latest after the gap opened that a punctual receiver gives the missing send up (D1109): its last renewal timer,
 * every renewal interval stretched by the most a receiver may draw, ends the gap instead of a further request.
 */
const GIVE_UP_DUE_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs
    .reduce((sumMs, intervalMs) => sumMs + intervalMs, 0) * AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;
/**
 * What the hold budget leaves past a punctual give-up: the departure of the origin's third, a receiving origin's lag
 * behind the other origin's third, a late timer's give-up and its cue. The remainder of a sum sized on the slowest
 * holds measured, not a bound the cell asserts on how fast a page's storage is.
 */
const GIVE_UP_ALLOWANCE_MS = 19_500;
/**
 * How long after its third send an origin waits for its own request for and give-up of the other origin's second send,
 * and for each receiver's cue that it gave this origin's second up; all its waits share it.
 */
const HOLD_BUDGET_MS = GIVE_UP_DUE_MS + GIVE_UP_ALLOWANCE_MS;
/**
 * How long, once its hold is released, the given-up send's copy may take to reach a receiver, and then, a second time,
 * how long its handle may take to settle; the first read starts after the release and the first handle's read. A
 * receiver's wait for a track counts it once past the release as well.
 */
const RELEASE_BUDGET_MS = 30_000;
/**
 * How long each wait of a page's record of a relay's forward waits past the page's history. A page records once every
 * receiver gave up the second of each origin it hears, and a receiver's last timer gives it up at least the last renewal
 * interval after its last request, so a forward a relay made is already in the history; one first interval more lets a
 * forward still in flight land.
 */
const FORWARD_RECORD_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs[0];
/** The name of every page's record of a relay's forward, which `almRelayedGapRenewalForwards` names on each page. */
export const RELAY_FORWARDS_NAME = 'relay-forwards';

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
 * receiver reads at its own page that it sent request 3: the timer numbered 3 ran on that origin's track, and the NACK
 * it wrote left the page. Request 3 is the proof: it leaves after the origin's 2 s receipt retry of the third send, the
 * message that revealed the gap, so a relay must still forward a renewal once that retry passed it. After the run every
 * page's record of a relay's forward is read: the identity assessment fails the cell unless some page refused a gap
 * NACK numbered 3 or later that another page sent, as not the owner of its message, and its forward of it toward the
 * origin left the page. The cell asserts neither which page relays nor whose track, and no step waits for the origin's
 * commit of a request, which a slow origin's storage can hold back past the give-up.
 *
 * Request 3 is a browser session's last (D1109): its last renewal timer, 7 to 10.5 s after the gap opened, gives the
 * second send up instead. Each receiver waits for that give-up once it sent request 3, and the origin keeps its hold
 * until each receiver cued it, so the give-up is the cell's outcome, not a race with the repair: each receiver states
 * an `ordering-skip` of the second alone, reason `gave-up`, on that origin's track; a page that listens for track
 * breaks, as the lane's recording listener does on the owner and on recipient-b, is told the same skip with the
 * conversation's key and sender; and the third is released from the buffer and handed to the application in order,
 * no earlier than the give-up. Only then does the origin release its hold. The
 * released copy arrives below the receiver's position and is dropped, or the relay that gave it up forwards nothing:
 * no page receives more than the first and third of each track, read after the origin's handles. The receipted origin
 * reads a receiver's `before-entry` NACK of the released copy, then the given-up send's handle `failed` with
 * `receipt-exhausted` (a session sends no receipt for a send it gave up), the unreceipted one reads it taken by its
 * carrier. The receipted third's receipt may run out before the receivers hand the third over, so its handle reads
 * either end; the first's reads as before. Every wait of the hold
 * shares one budget from the third send; the sends state a lifetime that covers every command from the held send to
 * its handle.
 *
 * The cell needs the middle to stand for as long as an origin holds: a copy prepared before a re-plan keeps its old next
 * hop. So the lane's server is started with an RTT re-plan age far longer than any hold measured, each origin reads its
 * accepted layout before its hold and right after its release, and the two are compared after the run. Over `rtc`
 * alone: a WS fallback would carry the held message or the renewal around the relay. The tracks run on one type, so
 * each origin's track has its own ordering key and a receiver tells them apart by the key and the sender's peer id,
 * which each page states on the cue channel before `start`. A middle origin's type hold, which covers its second send
 * until the message hold takes over, can drop a forward of the other origin's frame once; that attempt settles
 * `not-ready` and is resubmitted. The owner resets the topology only once both origins read their last handle.
 */
export const relayedGapRenewal: AlmConformanceScenarioDefinition = toRelayedGapRenewal({
    scenarioId: 'relayed-gap-renewal',
    ack: 'receiver',
    requestNumber: 3,
    toHandleCommands: toReachedCommands,
    toRevealingHandleCommands: toReceiptEndedCommands,
    eitherEndResultName: 'observe-acknowledged-3',
    toGivenUpHandleCommands: toRefusedReceiptExhaustedCommands
});

/**
 * The same path, holds and give-up with unreceipted sends: nothing retries the revealing message, so any forwarded
 * renewal proves the relayed renewal: each receiver sends request 2 before it waits for its give-up, and a relay must
 * have forwarded request 2 or a later one. Each handle is read once its carrier took the send, the given-up one's once
 * the release let it out.
 */
export const relayedUnreceiptedGapRenewal: AlmConformanceScenarioDefinition = toRelayedGapRenewal({
    scenarioId: 'relayed-unreceipted-gap-renewal',
    ack: 'none',
    requestNumber: 2,
    toHandleCommands: toSentCommands,
    toRevealingHandleCommands: toSentCommands,
    toGivenUpHandleCommands: toSentCommands
});

/**
 * No receiver confirms a send it gave up, so the handle ends `failed` once its receipt is exhausted (D1109): `failed`
 * alone would also read a send no page ever received. The released copy leaves only with the origin's outbound batch
 * that holds its storage, which a slow page's storage kept running 20 s past the release (run 49818962378). So the
 * origin first reads, within the release budget, its commit of a receiver's `before-entry` NACK for the send: the
 * released copy reached a receiver that had given it up. The handle's read then has the release budget of its own.
 */
function toRefusedReceiptExhaustedCommands(
    step: AlmConformanceMessageStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        {
            ...toDiagnosticWait({
                step,
                name: `refused-${step.index}`,
                topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
                historyFrom: 'cell',
                contains: `"targetMsgId":"{resultCache.${toCommandId(step, `send-${step.index}`)}.value.msgId}"`,
                payloadFields: {
                    'data.kind': 'control-admission',
                    'data.outcome': 'committed',
                    'data.nackReason': 'before-entry'
                }
            }),
            timeoutMs: RELEASE_BUDGET_MS
        },
        toObserveCommand({ ...step, state: 'failed', budgetMs: RELEASE_BUDGET_MS }),
        toResultAssertion({
            step,
            name: `assert-receipt-exhausted-${step.index}`,
            resultName: `observe-failed-${step.index}`,
            field: 'failure.kind',
            operator: 'equals',
            expected: 'receipt-exhausted'
        })
    ];
}

/**
 * The third send's receipt ends either way (the maintainer's ruling of 2026-12-16, "Receipt"): a receiver confirms it
 * once it handed it to the application, after it gave the second up 7 to 10.5 s after the gap, while the receipt's
 * retries, 2 s apart, may run out first. The read waits for either end; the handle reads `acknowledged`, or `failed`,
 * whose failure `assessAlmRelayedGapRenewal` requires to be `receipt-exhausted` after the run. Each receiver's
 * `release-buffered-3` proves the send was handed over.
 */
function toReceiptEndedCommands(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toObserveCommand({ ...step, state: 'acknowledged' }),
        toResultAssertion({
            step,
            name: `assert-ended-${step.index}`,
            resultName: `observe-acknowledged-${step.index}`,
            field: 'state',
            operator: 'matches',
            expected: '^(acknowledged|failed)$'
        })
    ];
}

/** The gap opens with the origin's third send, so its request waits count their shared budget from that send's end. */
function toHoldAnchor(origin: AlmConformanceStepInput): string {
    return `{resultCache.${toCommandId(origin, 'send-3')}.endedAtEpochMs}`;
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
        hopOrdering: { skipsOn: ALM_CONFORMANCE_RTC_ALONE_CARRIERS },
        orderedTrackRate: { figure: 'raised', roles: ORIGINS },
        connect: { minReadyPeers: 1 },
        relayedGapRenewalRequestNumber: statement.requestNumber,
        ...(statement.eitherEndResultName === undefined
            ? {}
            : { relayedGapRenewalEitherEndRead: { roles: ORIGINS, resultName: statement.eitherEndResultName } }),
        toRecipeRunExtensionMs: (step) =>
            Math.max(...ORIGINS.map((origin) => computeTrackBudgetMs({ ...step, role: origin }, statement))),
        toSenderCommands: (sender) => toSenderCommands(sender, statement),
        toRecipientCommands: (recipient) =>
            recipient.role === 'receiver'
                ? toOwnerCommands(recipient, statement)
                : toMemberCommands(recipient, statement)
    };
}

/** The sender listens, states its peer id, originates once the owner cued `start`, then records the forwards it relayed. */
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
        ...toOriginCommands(sender, statement),
        toRelayForwardsRecord(sender, statement)
    ];
}

/**
 * The owner's start state writes the path. It cues `start` once both other pages stated their peer ids, so every page
 * listens before either origin sends, and resets the path once both origins read their last handle and it recorded the
 * forwards it relayed.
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
        toRelayForwardsRecord(owner, statement),
        toPathTopologyConfigCommand(owner, 'reset')
    ];
}

/**
 * Recipient-b receives both first sends, enters both tracks, sends its request for and gives up both second sends, then
 * hears both tracks out, holds its page until both origins read their handles and records the forwards it relayed.
 * Neither origin sends past its first before recipient-b's cue, so its first two arrivals are the two first sends.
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
        ...ORIGINS.flatMap((origin) =>
            toGaveUpCommands({
                step: member,
                origin,
                requestNumber: statement.requestNumber,
                deadline: {
                    timeoutFrom: toEnteredAnchor(member, origin),
                    timeoutMs: computeTrackBudgetMs({ ...member, role: origin }, statement)
                }
            })
        ),
        ...ORIGINS.flatMap((origin) => toTrackOrderWaits(member, origin, statement)),
        ...toNoLateCopyCommands(member, ORIGINS),
        toRelayForwardsRecord(member, statement)
    ];
}

/**
 * An origin sends its first, receives the other origin's first and enters that track as its receiver: the other origin
 * sends nothing more before this page's cue. It opens its own gap only once both of its receivers entered its track at
 * the first: a receiver whose first frame is the third would enter there and never report the gap (D630). It reads its
 * handles once it released its hold, and then proves the other origin's track arrived in order, without its second.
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
        ...toNoLateCopyCommands(origin, [other])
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
        first: toCommandId(origin, 'send-2'),
        last: toHeldHandleReadId(origin, statement),
        coveredBy: `the lifetime of ${origin.role}'s sends`
    });
    return toTrackCommands(origin, statement, ttlMs);
}

/**
 * The origin's sends and its hold; its own request for and give-up of the other origin's second, and each receiver's
 * cue that it gave this origin's second up, all within the hold budget; then the release and its handles. `ttlMs`
 * absent, no lifetime.
 */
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
    const hold = { timeoutFrom: toHoldAnchor(origin), timeoutMs: HOLD_BUDGET_MS };
    return [
        ...toOrderedSendCommands(origin, 1, options),
        toReceivedCommand({ ...origin, index: 1, count: 1, absent: false }),
        ...toEnteredCommands(origin, toOtherOrigin(origin.role)),
        ...receivers.map((receiver) => toCueWait(toCueStep(origin), toEnteredCue(receiver, origin.role))),
        layout.beforeHold,
        ...toHeldSendCommands({ ...origin, index: 2 }, toOrderedSendCommands(origin, 2, options)),
        ...toOrderedSendCommands(origin, 3, options),
        ...toGaveUpCommands({
            step: origin,
            origin: toOtherOrigin(origin.role),
            requestNumber: statement.requestNumber,
            deadline: hold
        }),
        ...receivers.map((receiver) => ({
            ...toCueWait(toCueStep(origin), toGaveUpCue(receiver, origin.role)),
            ...hold
        })),
        ...toHeldMessageFaultCommands({ ...origin, index: 2 }, 'release-message-2', 0),
        layout.afterRelease,
        ...SEQS.flatMap((index) => toOriginHandleCommands({ ...origin, index }, statement))
    ];
}

/**
 * The handle of `step.index`. The given-up send's is read within the release budget, past the lane's deadline that caps
 * an ordinary read: its read starts once the release let it out.
 */
function toOriginHandleCommands(
    step: AlmConformanceMessageStepInput,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    if (step.index === 1) {
        return statement.toHandleCommands(step);
    }
    if (step.index === 3) {
        return statement.toRevealingHandleCommands(step);
    }
    return statement.toGivenUpHandleCommands(step).map((command) =>
        command.kind === 'messages.observe' ? { ...command, timeoutMs: RELEASE_BUDGET_MS } : command
    );
}

/** The read of the held send's handle, which ends the range its sends' lifetime covers. */
function toHeldHandleReadId(origin: AlmConformanceStepInput, statement: RelayedGapRenewalStatement): string {
    const read = statement.toGivenUpHandleCommands({ ...origin, index: 2 }).find((command) =>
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
 * How long a page waits, from its entry into `origin`'s track, for its give-up of that track's second send and for the
 * third: every command of the origin from the admission of its first send, which a receiver can enter the track ahead
 * of, up to the release of its second, and then the release budget. It is the cell's longest step.
 */
function computeTrackBudgetMs(origin: AlmConformanceStepInput, statement: RelayedGapRenewalStatement): number {
    return computeOriginRangeMs(origin, toOriginTrackCommands(origin, statement), {
        first: toCommandId(origin, 'observe-admitted-1'),
        last: toCommandId(origin, 'release-message-2-rtc'),
        coveredBy: `a page's wait for ${origin.role}'s track`
    }) + RELEASE_BUDGET_MS;
}

/**
 * The longest the origin's commands in `range` can run one after another. Its waits during the hold end by one
 * deadline, the hold budget from its third send, so the range counts that budget once.
 */
function computeOriginRangeMs(
    origin: AlmConformanceStepInput,
    commands: readonly RallarBlackBoxTestCommand[],
    range: RelayedGapRenewalCommandRange
): number {
    const ids = commands.map((command) => command.commandId);
    const inRange = commands.slice(ids.indexOf(range.first), ids.indexOf(range.last) + 1);
    assertOriginRange(origin, inRange, range);
    const isHoldWait = (command: RallarBlackBoxTestCommand) =>
        command.kind === 'wait' && command.timeoutFrom === toHoldAnchor(origin);
    return computeCommandsTimeoutMs(inRange.filter((command) => !isHoldWait(command)), range.coveredBy) +
        (inRange.some(isHoldWait) ? HOLD_BUDGET_MS : 0);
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

/** The epoch of the page's entry into `origin`'s track, which its later waits on that track count their budget from. */
function toEnteredAnchor(step: AlmConformanceStepInput, origin: AlmConformanceRole): string {
    return `{resultCache.${toCommandId(step, `entered-${origin}`)}.value.event.atEpochMs}`;
}

/**
 * The page sent its request for `origin`'s second send, then gave the second up and says so on the cue channel, which
 * lets that origin release its hold. Its `ordering-skip` names the second alone, `gave-up`, on the origin's track; a page
 * that records track breaks was told the same skip of the origin's conversation (`ordering-track-break-reported`, which
 * the page states once its listener was called).
 */
function toGaveUpCommands(
    { step, origin, requestNumber, deadline }: RelayedGapRenewalReceiverInput
): readonly RallarBlackBoxTestCommand[] {
    const skip = toDiagnosticWait({
        step,
        name: `gave-up-2-${origin}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"trackKey":"${toTrack(step, origin)}:`,
        payloadFields: {
            'data.kind': 'ordering-skip',
            'data.fromSeq': 2,
            'data.throughSeq': 2,
            'data.reason': 'gave-up'
        }
    });
    return [
        ...toRequestSentWaits({ step, origin, requestNumber, deadline }),
        { ...skip, ...deadline },
        ...(installsTrackBreakListener(step) ? [toToldGaveUpWait(step, origin)] : []),
        ...toCueSendCommands(toCueStep(step), toGaveUpCue(step.role, origin))
    ];
}

/**
 * The page sent request `requestNumber` for `origin`'s second, read at the page alone. The timer of that number ran on
 * the origin's track: its `renew-gap` effect id is `renew-gap:<track key>:<from>:<to>:<number>:<msgId>`, the track key
 * URI-encoded as in `toTrackOrderWaits`, and its claim names the message that revealed the gap. The NACK it wrote then
 * left the page: the `send-control` claim of `nack:<origin>:<that message>:…`, written by that run, so its due time is
 * no earlier than the run's start, while the request before it was written one renewal interval earlier.
 */
function toRequestSentWaits(
    { step, origin, requestNumber, deadline }: RelayedGapRenewalReceiverInput
): readonly RallarBlackBoxTestWaitCommand[] {
    const key = encodeURIComponent(`${toOriginOrderingKey(step, origin)}:`);
    const renewed = toDiagnosticWait({
        step,
        name: `renewed-${requestNumber}-${origin}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"effectId":"renew-gap:${key}${toPeerIdReference(step, origin)}%3A0:2:2:${requestNumber}:`,
        payloadFields: { 'data.kind': 'claim-settled', 'data.payloadKind': 'renew-gap', 'data.outcome': 'completed' }
    });
    const run = `resultCache.${renewed.commandId}.value.event.payload.data`;
    const sent = toDiagnosticWait({
        step,
        name: `sent-request-${requestNumber}-${origin}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"effectId":"nack:${toPeerIdReference(step, origin)}:{${run}.subjectMsgId}:`,
        payloadFields: { 'data.kind': 'claim-settled', 'data.payloadKind': 'send-control', 'data.outcome': 'completed' }
    });
    return [
        { ...renewed, ...deadline },
        { ...sent, match: { ...sent.match, payloadMinimums: { 'data.dueAtMs': `{${run}.startedAtMs}` } }, ...deadline }
    ];
}

/**
 * Every page's record, once it heard each track out, of a gap NACK numbered `requestNumber` or later that it forwarded
 * for another page toward an origin, one group for each origin it does not run. Each group reads three events of the
 * page, each by the one before it: the outbound lane's `control-admission` that refused the NACK on that origin's track
 * as not the owner of its message; the inbound `acknowledgement-association` of that control, whose committed candidate
 * names the NACK it generated toward the origin; and the `send-control` claim of that generated NACK, which left the
 * page. A page that relayed nothing records failed waits and passes: `assessAlmRelayedGapRenewal` judges the records
 * after the run.
 */
function toRelayForwardsRecord(
    step: AlmConformanceStepInput,
    statement: RelayedGapRenewalStatement
): RallarBlackBoxTestParallelCommand {
    const commandId = toCommandId(step, RELAY_FORWARDS_NAME);
    return {
        kind: 'parallel',
        commandId,
        continueOnFailure: true,
        timeoutMs: 3 * FORWARD_RECORD_MS + RESPONSE_MARGIN_MS,
        groups: ORIGINS.filter((origin) => origin !== step.role).map((origin, index) => {
            const groupId = `forwards-${origin}`;
            const toChildReference = (child: number, name: string) =>
                `resultCache.${commandId}:g${index + 1}:${groupId}:c${child}:${toCommandId(step, `${name}-${origin}`)}`;
            const rejected = `${toChildReference(1, 'relay-rejected')}.value.event.payload.data`;
            const associated = `${toChildReference(2, 'relay-associated')}.value.event.payload.data`;
            return {
                groupId,
                commands: [
                    toForwardRecordWait(step, `relay-rejected-${origin}`, {
                        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
                        contains: `"nackOrderingKey":"${toOriginOrderingKey(step, origin)}:`,
                        payloadFields: {
                            'data.kind': 'control-admission',
                            'data.outcome': 'rejected',
                            'data.nackReason': 'gap'
                        },
                        payloadMinimums: { 'data.nackGapRequestNumber': statement.requestNumber }
                    }),
                    toForwardRecordWait(step, `relay-associated-${origin}`, {
                        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                        contains: `"controlMsgId":"{${rejected}.msgId}"`,
                        payloadFields: { 'data.kind': 'acknowledgement-association', 'data.incoming.control': 'nack' }
                    }),
                    toForwardRecordWait(step, `relay-forwarded-${origin}`, {
                        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                        contains: `"msgId":"{${associated}.attempts.0.candidate.generated.0.controlMsgId}"`,
                        payloadFields: {
                            'data.kind': 'claim-settled',
                            'data.payloadKind': 'send-control',
                            'data.outcome': 'completed'
                        }
                    })
                ]
            };
        })
    };
}

/** One wait of a forward record, read from the page's history of the cell. */
function toForwardRecordWait(
    step: AlmConformanceStepInput,
    name: string,
    match: RelayedGapRenewalForwardMatch
): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step,
        name,
        topic: match.topic,
        historyFrom: 'cell',
        contains: match.contains,
        payloadFields: match.payloadFields
    });
    return {
        ...wait,
        match: {
            ...wait.match,
            ...(match.payloadMinimums === undefined ? {} : { payloadMinimums: match.payloadMinimums })
        },
        timeoutMs: FORWARD_RECORD_MS
    };
}

/**
 * The `ordering-track-break-reported` storage event of the skip, whose break names the origin's conversation: its
 * ordering key, matched by path, and the origin's peer id, which is unknown when the recipe is authored.
 */
function toToldGaveUpWait(step: AlmConformanceStepInput, origin: AlmConformanceRole): RallarBlackBoxTestCommand {
    return toDiagnosticWait({
        step,
        name: `told-gave-up-2-${origin}`,
        topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"senderId":"${toPeerIdReference(step, origin)}"`,
        payloadFields: {
            'data.kind': 'ordering-track-break-reported',
            'data.trackBreak.kind': 'skipped',
            'data.trackBreak.orderingKey': toOriginOrderingKey(step, origin),
            'data.trackBreak.fromSeq': 2,
            'data.trackBreak.throughSeq': 2,
            'data.trackBreak.reason': 'gave-up'
        }
    });
}

/**
 * The page released `origin`'s third send from its buffer and handed it to the application, no earlier than its
 * `ordering-skip` of the second, and omitted nothing on the track. The release's effect id is `release:<track
 * key>:<seq>` with the track key URI-encoded; a session id is URL-safe base64, so the sender's peer id reads the same
 * encoded. Its `dispatch-decision` reads `port-returned` only once the application got the send: a release whose claim
 * settles with nothing handed over states none. The wait counts the track budget from the page's entry into the track,
 * so a second track's wait does not start its clock only once the first ended.
 */
function toTrackOrderWaits(
    step: AlmConformanceStepInput,
    origin: AlmConformanceRole,
    statement: RelayedGapRenewalStatement
): readonly RallarBlackBoxTestCommand[] {
    const track = toTrack(step, origin);
    const key = encodeURIComponent(`${toOriginOrderingKey(step, origin)}:`);
    const released = toDiagnosticWait({
        step,
        name: `release-buffered-3-${origin}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"effectId":"release:${key}${toPeerIdReference(step, origin)}%3A0:3"`,
        payloadFields: { 'data.kind': 'dispatch-decision', 'data.disposition': 'port-returned' }
    });
    const gaveUp = toCommandId(step, `gave-up-2-${origin}`);
    return [
        {
            ...released,
            match: {
                ...released.match,
                payloadMinimums: { 'data.atEpochMs': `{resultCache.${gaveUp}.value.event.atEpochMs}` }
            },
            timeoutFrom: toEnteredAnchor(step, origin),
            timeoutMs: computeTrackBudgetMs({ ...step, role: origin }, statement)
        },
        toOrderingPositionWait(step, { name: `no-omitted-${origin}`, status: 'omitted', track, absent: true })
    ];
}

/**
 * The page received the first and third of each of `origins`' tracks, and nothing more once each of those origins read
 * its handles, which follow its release: the released second, arriving below the page's position, is never delivered.
 */
function toNoLateCopyCommands(
    step: AlmConformanceStepInput,
    origins: readonly AlmConformanceRole[]
): readonly RallarBlackBoxTestCommand[] {
    const count = 2 * origins.length;
    return [
        toReceivedCommand({ ...step, index: count, count, absent: false }),
        ...origins.map((origin) => toCueWait(toCueStep(step), toReadCue(origin))),
        toReceivedCommand({ ...step, index: count + 1, count: count + 1, absent: true })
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

function toGaveUpCue(receiver: AlmConformanceRole, origin: AlmConformanceRole): string {
    return `${receiver}-gave-up-${origin}`;
}

function toReadCue(origin: AlmConformanceRole): string {
    return `${origin}-read`;
}
