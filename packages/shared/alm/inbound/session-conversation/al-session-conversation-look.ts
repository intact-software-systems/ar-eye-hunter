import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { toError } from '../../../resilience/to-error.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALWorkReadySelection } from '../../work/al-work-loop.ts';
import type { ALWorkClaim } from '../../work/al-work-queue-port.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore,
    ALInboundOrderingTrackRead,
    ALInboundPlanner
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference, type ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { shouldRetryALInboundDelivery } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { computeALInboundStoredPlanningObservations } from '../al-inbound-planner-snapshot.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';
import { decodeALInboundWorkEntry } from '../al-inbound-work-entry.ts';
import { readALInboundGapAskRelayHops, resolveALInboundGapAskPeerId } from '../gap-renewal/al-inbound-gap-ask.ts';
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
    toALSessionLiveHeldWaitedSeqs,
    type ALSessionConversationRead
} from './al-session-conversation-read.ts';
import { isALSessionConversation } from './al-session-conversation.ts';
import { ALSessionHandedCopies, type ALSessionHandedCopy } from './al-session-handed-copies.ts';
import { ALSessionLookMemory } from './al-session-look-memory.ts';
import { ALSessionNoticeTeller } from './al-session-notice-teller.ts';
import { computeALSessionDue, type ALSessionDueAsk, type ALSessionDueStep } from './compute-al-session-conversation.ts';
import { computeALSessionLookWrites, type ALSessionLookAsk } from './compute-al-session-look-writes.ts';
import { computeALSessionTelling, type ALSessionTelling } from './compute-al-session-telling.ts';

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
            | 'writeBrokenConversation'
        >;
        /** The carrier of the lane that looks: only its own gaps ask, and either lane may skip. */
        readonly carrier: ALDeliveryCarrier;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly effectWorkerId: string;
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
        /** Absent where no app hears skips: each is dropped and counted. */
        readonly onOrderingSkip?: ALInboundMessageRuntime.Dependencies['onOrderingSkip'];
    }
}

/** What a lane asks of its session's look; the WS server's lane holds one that never looks, its gaps keeping timers. */
export interface ALInboundConversationLook {
    /** The earlier of the lane's next work row, read by `readWorkReadyAtMs`, and its next look. */
    readNextReadyAtMs(
        readWorkReadyAtMs: () => Promise<number | undefined>,
        nowMs: number
    ): Promise<number | undefined>;
    forget(): void;
    noteCommitted(mutations: readonly ALInboundAdmissionMutation[]): void;
    /** A delivery on the track completed at `position`: a notice it held back may be told now. */
    noteDelivered(position: Readonly<{ trackKey: string; completedThrough: number; }>): void;
    /** A completion on `trackKey` stored a notice of `message`, which the look tells. */
    noteNotice(trackKey: string, message: ALInboundMessageReference): void;
    /**
     * This lane handed `copy` to its app and no delivery of it was recorded (`ALSessionHandedCopies`): a later claim of
     * it, or the look once its rows are gone, tells it unfinished, which no row can say.
     */
    noteHandedUnrecorded(trackKey: string, copy: ALSessionHandedCopy): void;
    /** Whether this lane handed `message` to its app and no delivery of it was recorded. */
    isHandedUnrecorded(trackKey: string, message: ALInboundMessageReference): boolean;
    /**
     * The lane's selection, after which the look runs. A selection that claimed nothing selects again at once when the
     * look wrote, rather than in the batch it wakes.
     */
    selectAfter(
        selectReady: () => Promise<ALWorkReadySelection>,
        wakeWork: () => void
    ): Promise<ALWorkReadySelection>;
}

/** The WS server's lane hands its own reads straight back, so it takes not one turn more than without a look. */
const AL_INBOUND_UNLOOKED_CONVERSATIONS: ALInboundConversationLook = {
    readNextReadyAtMs: (readWorkReadyAtMs) => readWorkReadyAtMs(),
    forget: () => undefined,
    noteCommitted: () => undefined,
    noteDelivered: () => undefined,
    noteNotice: () => undefined,
    noteHandedUnrecorded: () => undefined,
    isHandedUnrecorded: () => false,
    selectAfter: (selectReady) => selectReady()
};

/** A session's lane looks at its conversations; the WS server's lane (`every-track`) never does. */
export function createALInboundConversationLook(
    dependencies: ALSessionConversationLook.Dependencies & Readonly<{ orderingObserver: ALOrderingObserver; }>
): ALInboundConversationLook {
    return dependencies.orderingObserver === 'addressed'
        ? new ALSessionConversationLook(dependencies)
        : AL_INBOUND_UNLOOKED_CONVERSATIONS;
}

/**
 * One lane's look at its session's conversations, the one place a gap is asked for again and given up. It needs no
 * timer and no row of its own: each gap's times are in its conversation's record, and the lane's probe reports the
 * earliest one its memory holds (`ALSessionLookMemory`), so the work engine wakes for it. Each look commits under a
 * guard on the record, the held copies and the progress, so two lanes or two tabs on one record send one ask and one
 * skip. A look that throws stops no other conversation and no row of the lane: it is reported and looked at again.
 */
export class ALSessionConversationLook implements ALInboundConversationLook {
    private readonly dependencies: ALSessionConversationLook.Dependencies;
    private readonly memory: ALSessionLookMemory;
    private readonly teller: ALSessionNoticeTeller;
    private readonly handedUnrecorded = new ALSessionHandedCopies();

    constructor(dependencies: ALSessionConversationLook.Dependencies) {
        this.dependencies = dependencies;
        this.memory = new ALSessionLookMemory({ ...dependencies, workerId: dependencies.effectWorkerId });
        this.teller = new ALSessionNoticeTeller({ ...dependencies, memory: this.memory });
    }

    async readNextReadyAtMs(
        readWorkReadyAtMs: () => Promise<number | undefined>,
        nowMs: number
    ): Promise<number | undefined> {
        return toEarliestALInboundReadyAtMs(await readWorkReadyAtMs(), await this.memory.readNextLookAtMs(nowMs));
    }

    forget(): void {
        this.memory.forget();
    }

    /** A record this lane's own admission committed: its next look follows from the record alone. */
    noteCommitted(mutations: readonly ALInboundAdmissionMutation[]): void {
        const nowMs = this.dependencies.clock.nowMs();
        for (const mutation of mutations) {
            if (mutation.kind === 'set-ordering' && isALSessionConversation(mutation.snapshot)) {
                this.memory.rememberRecord(mutation.trackKey, mutation.snapshot, nowMs);
            }
        }
    }

    noteDelivered(position: Readonly<{ trackKey: string; completedThrough: number; }>): void {
        this.handedUnrecorded.deletePassed(position.trackKey, position.completedThrough);
        this.memory.rememberDelivered(position.trackKey, this.dependencies.clock.nowMs());
    }

    noteNotice(trackKey: string, message: ALInboundMessageReference): void {
        this.memory.rememberNotice(trackKey, message, this.dependencies.clock.nowMs());
    }

    noteHandedUnrecorded(trackKey: string, copy: ALSessionHandedCopy): void {
        this.handedUnrecorded.add(trackKey, copy);
        this.memory.rememberNotice(trackKey, copy.message, this.dependencies.clock.nowMs());
    }

    isHandedUnrecorded(trackKey: string, message: ALInboundMessageReference): boolean {
        return this.handedUnrecorded.includes(trackKey, message);
    }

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
     * Looks at every conversation due, unless the batch claimed an admission: a copy it admits may fill a gap, so the
     * look waits for the next selection.
     */
    private async runAfter(
        claims: readonly ALWorkClaim[]
    ): Promise<Readonly<{ wroteWork: boolean; nextLookAtMs: number; }>> {
        const nowMs = this.dependencies.clock.nowMs();
        const { namespace } = this.dependencies.admissionStore;
        if (claims.some((claim) => isAdmissionClaim(claim, namespace))) {
            return { wroteWork: false, nextLookAtMs: nowMs };
        }
        let wroteWork = false;
        const due = await this.memory.readDueLooks(nowMs);
        for (const trackKey of this.memory.getUnreadableTrackKeys()) {
            await this.writeBroken(trackKey, nowMs);
        }
        this.memory.forgetUnreadableTrackKeys();
        for (const [trackKey, look] of due) {
            try {
                wroteWork = await this.lookAt(trackKey, look, nowMs) || wroteWork;
            }
            catch (error) {
                this.memory.rememberFailure(trackKey, look, toError(error), nowMs);
            }
        }
        return { wroteWork, nextLookAtMs: await this.memory.readNextLookAtMs(nowMs) };
    }

    /**
     * Reads the conversation and tells the notices due, or else takes the due rule's step and commits it under the
     * read's guard, as an admission commits: the guard reads the track's rows and its lowest gap's copy's again. A step
     * that may skip is taken again without skipping while the lowest held copy may not be delivered.
     */
    private async lookAt(trackKey: string, look: ALSessionLookMemory.Look, nowMs: number): Promise<boolean> {
        const { admissionStore } = this.dependencies;
        const track = await admissionStore.readOrderingTrack({
            trackKey,
            orderingObserver: 'addressed',
            message: look.message,
            nowMs
        });
        const read = toALSessionConversationRead(trackKey, track);
        this.handedUnrecorded.deleteUnlisted(trackKey, read.conversation);
        if (read.conversation === undefined) {
            this.memory.forgetLook(trackKey);
            return false;
        }
        const telling = this.computeTelling(read);
        if (telling.kind === 'tell') {
            return await this.teller.tell({ track, read, notices: telling.notices, look });
        }
        const step = await this.computeStep(read);
        const tellAtMs = telling.kind === 'claimed' ? telling.untilMs : undefined;
        if (!step.changed) {
            this.memory.rememberStep(trackKey, read.conversation, step, tellAtMs);
            return false;
        }
        const status = await admissionStore.commitConversationStep(await this.computeCommit(track, read, step, look));
        if (status !== 'committed') {
            this.memory.rememberLostCommit(trackKey, look, nowMs);
            return false;
        }
        this.memory.rememberRecord(trackKey, step.next, nowMs);
        this.handedUnrecorded.deleteUnlisted(trackKey, step.next);
        return true;
    }

    /** A record the list could not read is dropped; its next copy tells the app the conversation broke. */
    private async writeBroken(trackKey: string, nowMs: number): Promise<void> {
        try {
            await this.dependencies.admissionStore.writeBrokenConversation(trackKey, nowMs);
        }
        catch (error) {
            this.memory.reportFailure(trackKey, toError(error));
        }
    }

    private computeTelling(read: ALSessionConversationRead): ALSessionTelling {
        return computeALSessionTelling({
            conversation: read.conversation!,
            completedThrough: read.deliveryProgress?.completedThrough ?? 0,
            buffered: read.buffered,
            workerId: this.dependencies.effectWorkerId,
            nowMs: read.nowMs
        });
    }

    private async computeStep(read: ALSessionConversationRead): Promise<ALSessionDueStep> {
        const conversation = read.conversation!;
        const due = {
            conversation,
            liveHeldWaitedSeqs: toALSessionLiveHeldWaitedSeqs(read.buffered),
            completedThrough: read.deliveryProgress?.completedThrough ?? 0,
            carrier: this.dependencies.carrier,
            handedUnrecorded: this.handedUnrecorded.getMessages(read.trackKey),
            nowMs: read.nowMs
        };
        const skipping = computeALSessionDue({ ...due, maySkip: true });
        return skipping.skippedRanges.length > 0 && !await this.readMaySkip(read.buffered[0], read.nowMs)
            ? computeALSessionDue({ ...due, maySkip: false })
            : skipping;
    }

    private async computeCommit(
        track: ALInboundOrderingTrackRead,
        read: ALSessionConversationRead,
        step: ALSessionDueStep,
        look: ALSessionLookMemory.Look
    ): Promise<Parameters<ALInboundAdmissionStore['commitConversationStep']>[0]> {
        const { admissionStore } = this.dependencies;
        const asks = await Promise.all(step.asks.map((due) => this.prepareAsk(read, due)));
        const writes = computeALSessionLookWrites({
            read,
            step,
            observedProgress: track.observations.deliveryProgress,
            asks: asks.map((ask) => ask.ask),
            namespace: admissionStore.namespace,
            durableEffectTtlMs: admissionStore.retention.durableEffectTtlMs,
            orderingTrackTtlMs: admissionStore.orderingTrackTtlMs
        });
        const signed = await signALInboundReceiptEffects(writes.durableEffects, {
            namespace: admissionStore.namespace,
            receiptProofs: this.dependencies.receiptProofs,
            signFailure: resolveALInboundSignFailurePolicy(asks[0]?.revealing),
            diagnostics: this.dependencies.diagnostics
        });
        return {
            admissionExpiresAtMs: null,
            senderId: look.message.senderId,
            observations: track.observations,
            mutations: writes.mutations,
            durableEffects: signed
        };
    }

    /** One ask, to the peer the copy that revealed the gap names now, stamped as that copy's gap NACK was. */
    private async prepareAsk(
        read: ALSessionConversationRead,
        due: ALSessionDueAsk
    ): Promise<Readonly<{ ask: ALSessionLookAsk; revealing: ALInboundResolvedDeliverySnapshot['msg'] | undefined; }>> {
        const revealing = (await this.dependencies.admissionStore.readDeliverySurface(due.gap.message, read.nowMs))
            ?.msg;
        const toPeerId = resolveALInboundGapAskPeerId({
            recordedPeerId: due.ask.toPeerId,
            revealing,
            readUpstreamPeerId: this.dependencies.readUpstreamPeerId,
            isRoutedPeerReady: this.dependencies.isRoutedPeerReady
        });
        const facts = readALInboundEffectFacts(
            read.nowMs,
            this.dependencies.effectPreparation,
            () => readALInboundGapAskRelayHops(revealing, this.dependencies.readGapNackRelayHops)
        );
        return { ask: { due, toPeerId, facts }, revealing };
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
}

/** Whether a claimed row admits a copy. A row that does not decode admits none: its own run ends it as unretryable. */
function isAdmissionClaim(claim: ALWorkClaim, namespace: string): boolean {
    try {
        return decodeALInboundWorkEntry(claim.entry, namespace).payload.kind === 'admit-message';
    }
    catch (error) {
        if (error instanceof ALAdmissionCorruptionError) {
            return false;
        }
        throw error;
    }
}
