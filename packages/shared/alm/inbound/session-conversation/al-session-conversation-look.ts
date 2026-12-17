import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import type { ALWorkReadySelection } from '../../work/al-work-loop.ts';
import type { ALWorkClaim } from '../../work/al-work-queue-port.ts';
import { computeALInboundWaitedSeq } from '../admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore,
    ALInboundPlanner
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference, type ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { shouldRetryALInboundDelivery, toALInboundReleaseEffectId } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { computeALInboundStoredPlanningObservations } from '../al-inbound-planner-snapshot.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';
import {
    computeALInboundWorkEntry,
    decodeALInboundWorkEntry,
    type ALInboundDurableEffectWrite
} from '../al-inbound-work-entry.ts';
import {
    computeALInboundGapAskWrites,
    readALInboundGapAskRelayHops,
    resolveALInboundGapAskPeerId
} from '../gap-renewal/al-inbound-gap-ask.ts';
import { toEarliestALInboundReadyAtMs } from '../lane/al-inbound-rotation-page.ts';
import {
    readALInboundEffectFacts,
    type ALInboundEffectPreparationDependencies
} from '../prepare-al-inbound-commit-bundle.ts';
import { resolveALInboundSignFailurePolicy } from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import {
    signALInboundReceiptEffects,
    type ALInboundReceiptProofs
} from '../receipt-proof/sign-al-inbound-receipt-controls.ts';
import {
    toALSessionConversationRead,
    type ALSessionConversationRead,
    type ALSessionConversationStep
} from './al-session-conversation-read.ts';
import { isALSessionConversation, type ALSessionConversation } from './al-session-conversation.ts';
import {
    computeALSessionDue,
    computeALSessionLookAtMs,
    type ALSessionDueAsk,
    type ALSessionDueStep
} from './compute-al-session-conversation.ts';

export namespace ALSessionConversationLook {
    export interface Dependencies {
        readonly admissionStore: Pick<
            ALInboundAdmissionStore,
            | 'namespace'
            | 'retention'
            | 'orderingTrackTtlMs'
            | 'listConversations'
            | 'readOrderingTrack'
            | 'commitConversationStep'
            | 'readDeliverySurface'
        >;
        /** The carrier of the lane that looks: only its own gaps ask, and either lane may skip. */
        readonly carrier: ALDeliveryCarrier;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly planIncomingMessage: ALInboundPlanner;
        /** Absent, as at the runtime, where the carrier's planner reads no proof verdict. */
        readonly verifyPublicationProof?: ALInboundMessageRuntime.Dependencies['verifyPublicationProof'];
        /** Absent, as at the runtime, where every local message may be dispatched. */
        readonly canDispatchMessage?: ALInboundMessageRuntime.Dependencies['canDispatchMessage'];
        readonly effectPreparation: ALInboundEffectPreparationDependencies;
        readonly receiptProofs: ALInboundReceiptProofs;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly readUpstreamPeerId: ALInboundMessageRuntime.Dependencies['readUpstreamPeerId'];
        readonly readGapNackRelayHops: ALInboundMessageRuntime.Dependencies['readGapNackRelayHops'];
        readonly isRoutedPeerReady: ALInboundMessageRuntime.Dependencies['isRoutedPeerReady'];
    }

    export interface Result {
        /** The look committed rows the inbound worker must claim. */
        readonly wroteWork: boolean;
        /** When this lane must next look; `undefined` for nothing it remembers. */
        readonly nextLookAtMs: number | undefined;
    }
}

/** What a lane asks of its session's look; the WS server's lane holds one that never looks, its gaps keeping timers. */
export interface ALInboundConversationLook {
    /** When the lane must next look; `undefined` for never. */
    readNextLookAtMs(nowMs: number): Promise<number | undefined>;
    forget(): void;
    noteCommitted(mutations: readonly ALInboundAdmissionMutation[]): void;
    /**
     * Selects the ready rows and looks after what they claimed, waking the worker for what the look wrote; the selection
     * answers the earlier of its next row and the next look.
     */
    selectAfter(
        selectReady: () => Promise<ALWorkReadySelection>,
        wakeWork: () => void
    ): Promise<ALWorkReadySelection>;
}

const AL_INBOUND_UNLOOKED_CONVERSATIONS: ALInboundConversationLook = {
    readNextLookAtMs: async () => undefined,
    forget: () => undefined,
    noteCommitted: () => undefined,
    selectAfter: async (selectReady) => await selectReady()
};

/** A session's lane looks at its conversations; the WS server's lane (`every-track`) never does. */
export function createALInboundConversationLook(
    dependencies: ALSessionConversationLook.Dependencies & Readonly<{ orderingObserver: ALOrderingObserver; }>
): ALInboundConversationLook {
    return dependencies.orderingObserver === 'addressed'
        ? new ALSessionConversationLook(dependencies)
        : AL_INBOUND_UNLOOKED_CONVERSATIONS;
}

/** How often a lane lists its conversations again, so a memory it was not told of is right within this. */
export const AL_SESSION_CONVERSATION_LIST_INTERVAL_MS = 3_000;

/**
 * One lane's look at its session's conversations, the one place a gap is asked for again and given up. It needs no
 * timer and no row of its own: each gap's times are in its conversation's record, and the lane's probe reports the
 * earliest one it remembers (`readNextLookAtMs`), so the work engine wakes for it. The memory is lowered from each
 * record this lane's admissions write, replaced by a list of every record at start, after another tab's commit and
 * `AL_SESSION_CONVERSATION_LIST_INTERVAL_MS` after the last list; a memory that is wrong costs at most that long.
 * Each look commits under a guard on the record, the held copies and the progress, so two lanes or two tabs on one
 * record send one ask and one skip.
 */
export class ALSessionConversationLook implements ALInboundConversationLook {
    private readonly dependencies: ALSessionConversationLook.Dependencies;
    /** The next look, by conversation track. */
    private readonly looks = new LatestRepository<string, RememberedLook>();
    private listedAtMs: number | undefined;

    constructor(dependencies: ALSessionConversationLook.Dependencies) {
        this.dependencies = dependencies;
    }

    /** The earliest look this lane remembers, or its next list. */
    async readNextLookAtMs(nowMs: number): Promise<number> {
        const listedAtMs = await this.listWhenDue(nowMs);
        const lookAtMs = this.looks.readAllValues().map((look) => look.atMs);
        return Math.min(listedAtMs + AL_SESSION_CONVERSATION_LIST_INTERVAL_MS, ...lookAtMs);
    }

    /** Another tab committed: the next probe lists every record again. */
    forget(): void {
        this.listedAtMs = undefined;
    }

    /** A record this lane's own admission committed: its next look follows from the record alone. */
    noteCommitted(mutations: readonly ALInboundAdmissionMutation[]): void {
        const nowMs = this.dependencies.clock.nowMs();
        for (const mutation of mutations) {
            if (mutation.kind === 'set-ordering' && isALSessionConversation(mutation.snapshot)) {
                this.remember(mutation.trackKey, mutation.snapshot, nowMs);
            }
        }
    }

    /** A selection that claimed nothing selects again at once when the look wrote, rather than in the batch it wakes. */
    async selectAfter(
        selectReady: () => Promise<ALWorkReadySelection>,
        wakeWork: () => void
    ): Promise<ALWorkReadySelection> {
        const claimed = await selectReady();
        const looked = await this.runAfter(claimed.claims);
        if (looked.wroteWork) {
            wakeWork();
        }
        const selection = looked.wroteWork && claimed.claims.length === 0 ? await selectReady() : claimed;
        return {
            ...selection,
            nextReadyAtMs: toEarliestALInboundReadyAtMs(selection.nextReadyAtMs, looked.nextLookAtMs)
        };
    }

    /**
     * Looks at every conversation due now, after the rows a batch claimed: copies already stored go before a skip, so a
     * batch that claimed an admission looks at the next instead.
     */
    private async runAfter(claims: readonly ALWorkClaim[]): Promise<ALSessionConversationLook.Result> {
        const { namespace } = this.dependencies.admissionStore;
        if (claims.some((claim) => mayAdmitCopy(claim, namespace))) {
            return { wroteWork: false, nextLookAtMs: this.dependencies.clock.nowMs() };
        }
        return await this.run();
    }

    /** Looks at every conversation due now. */
    private async run(): Promise<ALSessionConversationLook.Result> {
        const nowMs = this.dependencies.clock.nowMs();
        await this.listWhenDue(nowMs);
        let wroteWork = false;
        for (const [trackKey, value] of [...this.looks.entriesView()]) {
            const look = value.read();
            if (look !== undefined && look.atMs <= nowMs) {
                wroteWork = await this.lookAt(trackKey, look, nowMs) || wroteWork;
            }
        }
        return { wroteWork, nextLookAtMs: await this.readNextLookAtMs(nowMs) };
    }

    private async listWhenDue(nowMs: number): Promise<number> {
        if (this.listedAtMs !== undefined && nowMs < this.listedAtMs + AL_SESSION_CONVERSATION_LIST_INTERVAL_MS) {
            return this.listedAtMs;
        }
        const listings = await this.dependencies.admissionStore.listConversations(nowMs);
        this.looks.clearAll();
        for (const { trackKey, conversation } of listings) {
            this.remember(trackKey, conversation, nowMs);
        }
        this.listedAtMs = nowMs;
        return nowMs;
    }

    /** The record's next look, named by its lowest gap's copy; a record with no gap is forgotten. */
    private remember(trackKey: string, conversation: ALSessionConversation, nowMs: number): void {
        const atMs = computeALSessionLookAtMs(conversation, this.dependencies.carrier, nowMs);
        const [lowest] = conversation.gaps;
        if (atMs === undefined || lowest === undefined) {
            this.looks.delete(trackKey);
            return;
        }
        this.looks.set(trackKey, { atMs, message: lowest.message });
    }

    /**
     * Reads the conversation, takes the due rule's step and commits it under the read's guard, as an admission commits:
     * the guard reads the track's rows and its lowest gap's copy's again. A step that may skip is taken again without
     * skipping while the lowest held copy may not be delivered. A lost commit looks again at once.
     */
    private async lookAt(trackKey: string, look: RememberedLook, nowMs: number): Promise<boolean> {
        const { admissionStore, carrier } = this.dependencies;
        const track = await admissionStore.readOrderingTrack({ trackKey, message: look.message, nowMs });
        const read = toALSessionConversationRead(trackKey, track);
        if (read.conversation === undefined) {
            this.looks.delete(trackKey);
            return false;
        }
        const due = {
            conversation: read.conversation,
            liveHeldWaitedSeqs: toLiveHeldWaitedSeqs(read),
            lastOwedSeq: toLastOwedSeq(read, read.conversation.lastContiguousSeq),
            carrier,
            nowMs
        };
        const skipping = computeALSessionDue({ ...due, maySkip: true });
        const step = skipping.skippedRanges.length > 0 && !await this.readMaySkip(read.buffered[0], nowMs)
            ? computeALSessionDue({ ...due, maySkip: false })
            : skipping;
        if (!step.changed) {
            this.remember(trackKey, read.conversation, nowMs);
            return false;
        }
        const commit = await this.computeCommit(read, step, {
            positionBefore: read.conversation.lastContiguousSeq,
            lastOwedSeq: due.lastOwedSeq
        });
        const status = await admissionStore.commitConversationStep({
            admissionExpiresAtMs: null,
            senderId: look.message.senderId,
            observations: track.observations,
            ...commit
        });
        if (status !== 'committed') {
            this.looks.set(trackKey, { ...look, atMs: nowMs });
            return false;
        }
        this.remember(trackKey, step.next, nowMs);
        return commit.durableEffects.length > 0;
    }

    /** False while the app has no consumer for the lowest held copy, or its plan answers "try again". */
    private async readMaySkip(lowest: ALInboundResolvedDeliverySnapshot | undefined, nowMs: number): Promise<boolean> {
        if (lowest === undefined) {
            return true;
        }
        if (this.dependencies.canDispatchMessage?.(lowest.msg) === false) {
            return false;
        }
        const surface = await this.dependencies.admissionStore.readDeliverySurface(
            toALInboundMessageReference(lowest.msg),
            nowMs
        );
        if (surface === undefined) {
            return true;
        }
        await this.dependencies.verifyPublicationProof?.(surface.msg);
        const plan = this.dependencies.planIncomingMessage(
            surface.msg,
            surface.source,
            computeALInboundStoredPlanningObservations(surface, 'admitted')
        );
        return !shouldRetryALInboundDelivery(plan);
    }

    private async computeCommit(
        read: ALSessionConversationRead,
        step: ALSessionDueStep,
        before: PositionBefore
    ): Promise<ALSessionConversationStep> {
        const released = computeReleaseWrites(this.dependencies, read, step);
        const progress = computePassedProgressWrites(this.dependencies, read, { step, ...before });
        const asks = await Promise.all(step.asks.map((ask) => this.computeAskWrites(read, step, ask)));
        return {
            mutations: [
                { kind: 'set-ordering', trackKey: read.trackKey, snapshot: step.next },
                ...released.mutations,
                ...progress
            ],
            durableEffects: [...released.durableEffects, ...asks.flat()]
        };
    }

    /** One ask, to the peer the copy that revealed the gap names now, signed as that copy's gap NACK was. */
    private async computeAskWrites(
        read: ALSessionConversationRead,
        step: ALSessionDueStep,
        { gap, requestNumber }: ALSessionDueAsk
    ): Promise<readonly ALInboundDurableEffectWrite[]> {
        const { admissionStore, effectPreparation } = this.dependencies;
        const ask = gap.ask!;
        const revealing = (await admissionStore.readDeliverySurface(gap.message, read.nowMs))?.msg;
        const range = { from: gap.from, to: gap.to };
        const writes = computeALInboundGapAskWrites({
            namespace: admissionStore.namespace,
            trackKey: read.trackKey,
            range,
            missingRanges: [range],
            lastContiguousSeq: step.next.lastContiguousSeq,
            requestNumber,
            message: gap.message,
            traceId: ask.traceId,
            toPeerId: resolveALInboundGapAskPeerId({
                recordedPeerId: ask.toPeerId,
                revealing,
                readUpstreamPeerId: this.dependencies.readUpstreamPeerId,
                isRoutedPeerReady: this.dependencies.isRoutedPeerReady
            }),
            signsForRecipient: ask.signsForRecipient,
            carrier: gap.carrier,
            expireAtTimestamp: gap.dueAtMs[gap.dueAtMs.length - 1]!,
            facts: readALInboundEffectFacts(
                read.nowMs,
                effectPreparation,
                () => readALInboundGapAskRelayHops(revealing, this.dependencies.readGapNackRelayHops)
            )
        });
        return await signALInboundReceiptEffects(writes, {
            namespace: admissionStore.namespace,
            receiptProofs: this.dependencies.receiptProofs,
            signFailure: resolveALInboundSignFailurePolicy(revealing),
            diagnostics: this.dependencies.diagnostics
        });
    }
}

/** Whether a claimed row may admit a copy: an admission, or a row whose kind does not decode, which ranks with one. */
function mayAdmitCopy(claim: ALWorkClaim, namespace: string): boolean {
    try {
        return decodeALInboundWorkEntry(claim.entry, namespace).payload.kind === 'admit-message';
    }
    catch {
        return true;
    }
}

/** When a lane next looks at a conversation, and the copy its lowest gap names, whose rows the look's guard reads. */
interface RememberedLook {
    readonly atMs: number;
    readonly message: ALInboundMessageReference;
}

/** The highest released slot at or below `position` whose delivery has not completed. */
function toLastOwedSeq(read: ALSessionConversationRead, position: number): number | undefined {
    const completedThrough = read.deliveryProgress?.completedThrough ?? 0;
    return read.buffered.findLast((slot) =>
        slot.delivery !== undefined && completedThrough < slot.seq && slot.seq <= position
    )?.seq;
}

function toLiveHeldWaitedSeqs(read: ALSessionConversationRead): Readonly<Record<number, number>> {
    return Object.fromEntries(
        read.buffered.map((copy) => [copy.seq, computeALInboundWaitedSeq(copy.plan.orderingRuntime, copy.seq)])
    );
}

/** The position a look starts from, and the last delivery owed at or below it (`toLastOwedSeq`). */
interface PositionBefore {
    readonly positionBefore: number;
    readonly lastOwedSeq: number | undefined;
}

/**
 * A release row for each held copy the position passed, named by its slot as an arrival's release is, each slot waiting
 * on what the rule says. A delivery owed from before that the rule makes reach the new position has its slot rewritten
 * so.
 */
function computeReleaseWrites(
    dependencies: ALSessionConversationLook.Dependencies,
    read: ALSessionConversationRead,
    step: ALSessionDueStep
): ALSessionConversationStep {
    const { admissionStore } = dependencies;
    const released = read.buffered.filter((copy) => step.releasableSeqs.includes(copy.seq));
    const toExpireAtMs = (copy: ALInboundResolvedDeliverySnapshot) =>
        resolveALMessageExpireAtMs(copy.msg, copy.plan.effective) ??
            read.nowMs + admissionStore.retention.durableEffectTtlMs;
    const toSlotWrite = (
        copy: ALInboundResolvedDeliverySnapshot,
        written: Pick<ALInboundResolvedDeliverySnapshot, 'plan' | 'delivery'>
    ): ALInboundAdmissionMutation => ({
        kind: 'set-buffered',
        snapshot: {
            trackKey: copy.trackKey,
            seq: copy.seq,
            msg: copy.msg,
            plan: written.plan,
            carrier: copy.carrier,
            copyCarriers: copy.copyCarriers,
            completesThrough: step.completesThrough[copy.seq] ?? copy.completesThrough,
            delivery: written.delivery
        },
        expireAtTimestamp: Math.min(toExpireAtMs(copy), copy.ownerRetainUntilMs)
    });
    const releasedSlots = released.map((copy) => {
        const priorSeq = step.passedPriorSeqs[copy.seq];
        return toSlotWrite(copy, {
            plan: priorSeq === undefined ? copy.plan : {
                ...copy.plan,
                orderingRuntime: { ...copy.plan.orderingRuntime, status: 'omitted', priorSeq }
            },
            delivery: { effectId: toALInboundReleaseEffectId(read.trackKey, copy.seq) }
        });
    });
    const owedSlots = read.buffered
        .filter((slot) => step.completesThrough[slot.seq] !== undefined && !step.releasableSeqs.includes(slot.seq))
        .map((slot) => toSlotWrite(slot, slot));
    const slots = [...releasedSlots, ...owedSlots];
    const durableEffects = released.map((copy) =>
        computeALInboundWorkEntry({
            namespace: admissionStore.namespace,
            effectId: toALInboundReleaseEffectId(read.trackKey, copy.seq),
            payload: { kind: 'release-buffered', trackKey: read.trackKey, seq: copy.seq },
            observedAtMs: read.nowMs,
            expireAtTimestamp: toExpireAtMs(copy),
            carrier: copy.carrier,
            signsForRecipient: false
        })
    );
    return { mutations: slots, durableEffects };
}

/**
 * The progress once the position moved, kept as long as the slots. While a delivery at or below the position before is
 * owed, it stays, and that delivery's completion reaches the new position. With none owed, it moves to the position
 * before, which a released copy waits on, or with none released to the new position, past what was sent to others,
 * expired or given up.
 */
function computePassedProgressWrites(
    dependencies: ALSessionConversationLook.Dependencies,
    read: ALSessionConversationRead,
    { step, positionBefore, lastOwedSeq }: Readonly<PositionBefore & { step: ALSessionDueStep; }>
): readonly ALInboundAdmissionMutation[] {
    const position = step.next.lastContiguousSeq;
    if (position === positionBefore) {
        return [];
    }
    const progress = read.deliveryProgress;
    const completedThrough = progress?.completedThrough ?? 0;
    return [{
        kind: 'set-delivery-progress',
        trackKey: read.trackKey,
        value: {
            completedThrough: lastOwedSeq !== undefined
                ? completedThrough
                : Math.max(completedThrough, step.releasableSeqs.length > 0 ? positionBefore : position),
            expireAtTimestamp: Math.max(
                progress?.expireAtTimestamp ?? 0,
                read.nowMs + dependencies.admissionStore.orderingTrackTtlMs,
                ...read.buffered.flatMap((slot) =>
                    step.releasableSeqs.includes(slot.seq) ? [slot.ownerRetainUntilMs] : []
                )
            )
        }
    }];
}
