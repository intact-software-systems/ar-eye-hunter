import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import {
    decodeALPeerControlMessage,
    type ALPeerControlMessage
} from '../../../al-contracts/al-control.ts';
import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import { decodeALAdmissionString } from '../../al-admission-value-validation.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../../al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '../../ALAdmissionBackendConflictError.ts';
import { toExpireAtTimestampFromNow, type NormalizedALRuntimeStoreRetentionConfig } from '../../ALStoreRetention.ts';
import { computeALVolatileControlRowExpiryMs } from '../../delivery/compute-al-volatile-control-row-expiry-ms.ts';
import type { ALWorkQueuePort } from '../../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionEffectStore,
    ALOutboundEffectCandidate
} from '../admission/al-outbound-admission-effect-store.ts';
import {
    toALOutboundControlHistoryKey,
    toALOutboundFirstHopWaitKey,
    toALOutboundMessageOwnerKey,
    toALOutboundNotYetInSyncRetryKey,
    toALOutboundOriginMessageKey,
    toALOutboundRepairAttemptKey,
    toALOutboundVersionKey
} from '../admission/al-outbound-admission-keys.ts';
import type { ALOutboundAdmissionMutations } from '../admission/al-outbound-admission-mutations.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import type {
    ALOutboundDurableEffectWrite,
    ALOutboundNotYetInSyncRetrySchedule,
    ALOutboundNotYetInSyncRetryScheduleResult
} from '../admission/al-outbound-admission-store.ts';
import { decodeALOutboundNotYetInSyncRetry } from '../admission/al-outbound-admission-validation.ts';
import {
    ALOutboundFenceConflictError,
    resolveALOutboundCommitFence,
    type ALOutboundCommitConflictTally
} from '../admission/commit-fences/al-outbound-commit-conflicts.ts';
import type {
    ALOutboundMessageRuntime,
    ALOutboundSettlementEmitter
} from '../al-outbound-message-runtime.ts';
import { toALOutboundPendingControlId } from '../al-outbound-pending-admission.ts';
import {
    computeALOutboundWorkEntry,
    isPendingALOutboundWork,
    toALOutboundWorkKey
} from '../al-outbound-work-entry.ts';
import {
    computeALOutboundControlAdmission,
    controlTargetMsgId,
    mayALOutboundControlEndSend,
    toALOutboundControlSettlements,
    type ALControlAdmissionCandidate,
    type ALControlAdmissionRead,
    type ALOutboundControlSource
} from '../compute-al-outbound-control-admission.ts';
import { toALOutboundEffectId } from '../to-al-outbound-effect-id.ts';
import { validateALOutboundControlAdmission } from '../validate-al-outbound-control-admission.ts';
import {
    readsALOutboundCanonicalRepairFacts,
    toALOutboundCanonicalRepairFacts
} from './is-al-outbound-expected-repair-peer.ts';
import { readALOutboundParkedControlAnswer } from './read-al-outbound-parked-control-answer.ts';
import {
    readALOutboundRecipientProof,
    toALOutboundRefusedControlAdmission,
    type ALOutboundControlAdmissionResult,
    type ALOutboundRecipientAuthentication
} from './read-al-outbound-recipient-proof.ts';
import { writeALOutboundWorkCompletions } from './write-al-outbound-work-completions.ts';

export interface ALOutboundPendingControl {
    readonly kind: 'admit-control';
    readonly msg: ALMessage;
    /** Who spoke the retained control, not what they may do: each replay reads the sender's authority again. */
    readonly source: ALOutboundControlSource;
    readonly expiresAtMs: number;
}

export interface CreateALOutboundControlAdmissionInput<TPrepared> {
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly backend: ALAdmissionWorkBackend;
    readonly effectStore: ALOutboundAdmissionEffectStore<TPrepared>;
    readonly reads: ALOutboundAdmissionReads<TPrepared>;
    /** The store's mutation owner, which writes the end of a message a control settles for good. */
    readonly mutations: ALOutboundAdmissionMutations;
    readonly namespace: string;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly durability: ALStoreDurability;
    readonly port: ALWorkQueuePort;
    readonly settlements: ALOutboundSettlementEmitter;
    /** The carrier controls reach this owner on; every acknowledgement it records is stamped with it. */
    readonly carrier: ALDeliveryCarrier;
    /** The composition's fixed hops, whose repair controls are expected like a receipt's peers; undefined for none. */
    readonly hopPeerIds: readonly string[] | undefined;
    /** How this owner knows who spoke a recipient's control; a refused proof rejects the control. */
    readonly recipientAuthentication: ALOutboundRecipientAuthentication;
    /** This owner's own peer when it relays others' copies; undefined when it never relays. */
    readonly relayPeerId: string | undefined;
    /** Where the store pair counts its lost writes: this admission's and its retry schedule's count there too. */
    readonly commitConflicts: ALOutboundCommitConflictTally;
}

/**
 * Three bounds of one count: the commit attempts a dispatch makes before it retains its request, the commit attempts a
 * receipt's or a peer control's admission makes in one call or run, and the runs a batch gives a parked control it
 * claims ahead of its next claim. Every run makes its own attempts, so a batch bounds a parked control at nine commits,
 * three runs of three. A call's attempts share the authorization its arrival read (ruled 2026-11-29).
 */
export const AL_OUTBOUND_COMMIT_ATTEMPTS = 3;

/** Up to three conditional control admissions per call; a control whose every one lost becomes retained work. */
export class ALOutboundControlAdmission<TPrepared> {
    private readonly clock: ALOutboundMessageRuntime.Clock;
    private readonly backend: ALAdmissionWorkBackend;
    private readonly effectStore: ALOutboundAdmissionEffectStore<TPrepared>;
    private readonly reads: ALOutboundAdmissionReads<TPrepared>;
    private readonly mutations: ALOutboundAdmissionMutations;
    private readonly namespace: string;
    private readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    private readonly durability: ALStoreDurability;
    private readonly port: ALWorkQueuePort;
    private readonly settlements: ALOutboundSettlementEmitter;
    private readonly carrier: ALDeliveryCarrier;
    private readonly hopPeerIds: readonly string[] | undefined;
    private readonly recipientAuthentication: ALOutboundRecipientAuthentication;
    private readonly relayPeerId: string | undefined;
    private readonly commitConflicts: ALOutboundCommitConflictTally;

    constructor(input: CreateALOutboundControlAdmissionInput<TPrepared>) {
        this.clock = input.clock;
        this.backend = input.backend;
        this.effectStore = input.effectStore;
        this.reads = input.reads;
        this.mutations = input.mutations;
        this.namespace = input.namespace;
        this.retention = input.retention;
        this.durability = input.durability;
        this.port = input.port;
        this.settlements = input.settlements;
        this.carrier = input.carrier;
        this.hopPeerIds = input.hopPeerIds;
        this.recipientAuthentication = input.recipientAuthentication;
        this.relayPeerId = input.relayPeerId;
        this.commitConflicts = input.commitConflicts;
    }

    /**
     * Up to `AL_OUTBOUND_COMMIT_ATTEMPTS` attempts, each a fresh read, compute, validate and conditional write; the
     * recipient proof is read once, for the arrival. The control parks only once every attempt lost its commit.
     */
    async admit(msg: ALMessage, source: ALOutboundControlSource): Promise<ALOutboundControlAdmissionResult> {
        const decoded = decodeALPeerControlMessage(msg);
        if (decoded.left) {
            return { kind: 'not-handled' };
        }
        const arrival = { parsed: decoded.right!, source };
        let surface = await this.readControlAdmission({ ...arrival, nowMs: this.clock.nowMs() });
        const recipientProof = await this.readRecipientProof(surface);
        for (let attempt = 1; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            const admitted = await this.admitAttempt(msg, { ...surface, recipientProof });
            if (admitted !== 'conflict') {
                return admitted;
            }
            surface = await this.readControlAdmission({ ...arrival, nowMs: this.clock.nowMs() });
        }
        const admitted = await this.admitAttempt(msg, { ...surface, recipientProof });
        return admitted === 'conflict' ? await this.retainPendingControl(msg, source, surface.nowMs) : admitted;
    }

    /** Who spoke a recipient's control, read once for an arrival: its in-call attempts share that authorization. */
    private async readRecipientProof(
        surface: Omit<ALControlAdmissionRead, 'recipientProof'>
    ): Promise<ALControlAdmissionRead['recipientProof']> {
        return await readALOutboundRecipientProof({
            parsed: surface.parsed,
            sent: surface.sent,
            unreceiptedRepairAudience: surface.unreceiptedRepairAudience,
            recipientAuthentication: this.recipientAuthentication,
            readSentMessage: async () =>
                (await this.backend.readWithin((session) => this.reads.readSentMessage(session, surface.targetMsgId)))
                    ?.msg
        });
    }

    /** One read, compute, validate and conditional write; `conflict` when the commit lost and wrote nothing. */
    private async admitAttempt(
        msg: ALMessage,
        read: ALControlAdmissionRead
    ): Promise<ALOutboundControlAdmissionResult | 'conflict'> {
        const computed = computeALOutboundControlAdmission(read, this.retention);
        const issues = validateALOutboundControlAdmission(computed);
        if (issues.length > 0) {
            return toALOutboundRefusedControlAdmission(issues, read.recipientProof);
        }
        const effects = this.effectStore.computeEffects(
            await this.backend.readWithin((session) =>
                this.effectStore.readEffects(session, computed.repairEffect ? [computed.repairEffect] : [])
            ),
            read.nowMs
        );
        const workIssues = this.effectStore.validateEffects(effects);
        if (workIssues.length > 0) {
            return { kind: 'rejected', reason: workIssues.map((issue) => issue.message).join('; ') };
        }
        if (!await this.writeControlAdmission(computed, effects)) {
            return 'conflict';
        }
        for (const settlement of toALOutboundControlSettlements(computed, msg.id.traceId)) {
            this.settlements(settlement);
        }
        return { kind: 'committed' };
    }

    /** The accepted control and the repair it forwards commit together; a conflict writes nothing. */
    private async writeControlAdmission(
        computed: ALControlAdmissionCandidate,
        effects: readonly ALOutboundEffectCandidate<TPrepared>[]
    ): Promise<boolean> {
        try {
            return await this.backend.write(async (tx) => {
                if (!await this.hasCurrentControlFence(tx, computed)) {
                    throw new ALOutboundFenceConflictError(
                        'message-version',
                        'AL control message moved before its commit'
                    );
                }
                if ((await this.effectStore.readObservedWorkIssues(tx, effects)).length > 0) {
                    throw new ALOutboundFenceConflictError('observed-work', 'AL control work moved before its commit');
                }
                this.effectStore.writeEffects(tx, effects);
                await this.applyControlAdmission(tx, computed);
                return true;
            });
        }
        catch (error) {
            if (error instanceof ALAdmissionBackendConflictError) {
                this.commitConflicts.record('control-admission', resolveALOutboundCommitFence(error));
                return false;
            }
            throw error;
        }
    }

    async scheduleNotYetInSyncRetry(
        schedule: ALOutboundNotYetInSyncRetrySchedule
    ): Promise<ALOutboundNotYetInSyncRetryScheduleResult> {
        const nowMs = this.clock.nowMs();
        const pending = await this.readPendingRetry(schedule.msgId);
        if (pending !== undefined) {
            return { status: 'pending', retryAtMs: pending };
        }
        const attempts = (await this.readRetryRecord(schedule.msgId))?.attempts ?? 0;
        if (attempts >= schedule.maxAttempts) {
            return { status: 'exhausted' };
        }
        return await this.commitRetrySchedule(schedule, {
            effectId: toALOutboundEffectId(['nack-retry', schedule.msgId, 'not-yet-in-sync', attempts + 1]),
            retryAtMs: schedule.retryAtMs,
            expireAtTimestamp: schedule.expireAtTimestamp,
            payload: { kind: 'nack-retry', msgId: schedule.msgId, reason: 'not-yet-in-sync' }
        }, attempts + 1);
    }

    private async commitRetrySchedule(
        schedule: ALOutboundNotYetInSyncRetrySchedule,
        effect: ALOutboundDurableEffectWrite<TPrepared>,
        attempts: number
    ): Promise<ALOutboundNotYetInSyncRetryScheduleResult> {
        const nowMs = this.clock.nowMs();
        const candidates = this.effectStore.computeEffects(
            await this.backend.readWithin((session) => this.effectStore.readEffects(session, [effect])),
            nowMs
        );
        const issues = this.effectStore.validateEffects(candidates);
        if (issues.length > 0) {
            throw new ALAdmissionCorruptionError(
                effect.effectId,
                new TypeError(issues.map((issue) => issue.message).join('; '))
            );
        }
        const expireAt = schedule.expireAtTimestamp ?? nowMs + this.retention.repairAttemptTtlMs;
        if (expireAt <= this.clock.nowMs()) {
            return { status: 'exhausted' };
        }
        try {
            return await this.backend.write(async (tx) => {
                const versionKey = toALOutboundVersionKey(this.namespace, schedule.senderId);
                const current = await this.reads.readClientRecord(tx, schedule.senderId);
                if (current?.version !== schedule.expectedVersion) {
                    throw new ALOutboundFenceConflictError(
                        'sender-version',
                        'AL retry sender version moved before its commit'
                    );
                }
                if ((await this.effectStore.readObservedWorkIssues(tx, candidates)).length > 0) {
                    throw new ALOutboundFenceConflictError('observed-work', 'AL retry work moved before its commit');
                }
                if (expireAt <= this.clock.nowMs()) {
                    return { status: 'exhausted' };
                }
                this.effectStore.writeEffects(tx, candidates);
                await tx.set(
                    toALOutboundNotYetInSyncRetryKey(this.namespace, schedule.msgId),
                    { msgId: schedule.msgId, attempts, pendingEffectId: effect.effectId },
                    expireAt
                );
                await tx.setFence(
                    versionKey,
                    { senderId: schedule.senderId, version: (schedule.expectedVersion ?? 0) + 1 },
                    nowMs + this.retention.versionTtlMs
                );
                return { status: 'scheduled', retryAtMs: schedule.retryAtMs };
            });
        }
        catch (error) {
            if (error instanceof ALAdmissionBackendConflictError) {
                this.commitConflicts.record('retry-schedule', resolveALOutboundCommitFence(error));
                return { status: 'conflict' };
            }
            throw error;
        }
    }

    private async readRetryRecord(msgId: string) {
        return await this.backend.read(
            toALOutboundNotYetInSyncRetryKey(this.namespace, msgId),
            (value) => decodeALOutboundNotYetInSyncRetry(value, msgId)
        );
    }

    /** An already-scheduled retry answers with its own readiness; a stale record schedules again. */
    private async readPendingRetry(msgId: string): Promise<number | undefined> {
        const retry = await this.readRetryRecord(msgId);
        const existing = retry
            ? await this.backend.workQueue.getItem(toALOutboundWorkKey(this.namespace, retry.pendingEffectId))
            : undefined;
        if (existing === undefined || !isPendingALOutboundWork(existing)) {
            return undefined;
        }
        const work = await this.effectStore.readWorkSnapshot(existing, undefined);
        if (work.payload.kind !== 'nack-retry' || work.payload.msgId !== msgId) {
            throw new ALAdmissionCorruptionError(
                toALOutboundNotYetInSyncRetryKey(this.namespace, msgId),
                new TypeError('Persisted retry points to another effect')
            );
        }
        return work.retryAtMs;
    }

    private async readControlAdmission(
        arrival: Pick<ALControlAdmissionRead, 'parsed' | 'source' | 'nowMs'>
    ): Promise<Omit<ALControlAdmissionRead, 'recipientProof'>> {
        const { parsed, source, nowMs } = arrival;
        const targetMsgId = controlTargetMsgId(parsed);
        // The owner key gates the rest of the surface, so this callback awaits inside itself and
        // spends a microtask turn a chain handed the session directly would not. A control
        // admission is its own caller's work, never a turn taken from a drain being settled.
        return await this.backend.readWithin(async (session) => {
            const owner = await session.read(
                toALOutboundMessageOwnerKey(this.namespace, targetMsgId),
                decodeALAdmissionString
            );
            // A first-hop wait waits on the composition's own hop: a composition that declares none holds no wait.
            const ownerSurface = await this.reads.readControlOwnerSurface(session, {
                owner,
                msgId: targetMsgId,
                readsFirstHopWait: this.hopPeerIds !== undefined && mayALOutboundControlEndSend(parsed)
            });
            return {
                parsed,
                source,
                carrier: this.carrier,
                hopPeerIds: this.hopPeerIds,
                relayPeerId: this.relayPeerId,
                targetMsgId,
                nowMs,
                owner,
                ...ownerSurface,
                ...await this.readSentSurface(session, parsed, ownerSurface.pending),
                ...await this.readControlHistories(session, parsed, targetMsgId)
            };
        });
    }

    /**
     * The retained send, and, read from its canonical copy: for one that tracks no receipt and holds no receipt row, who
     * may ask for its repair; for a gap NACK a relay re-sends, whether the send is a room send.
     */
    private async readSentSurface(
        session: ALAdmissionReadSession,
        parsed: ALPeerControlMessage,
        pending: ALControlAdmissionRead['pending']
    ): Promise<Pick<ALControlAdmissionRead, 'sent' | 'unreceiptedRepairAudience' | 'isRoomRepairedRelayedGapNack'>> {
        const msgId = controlTargetMsgId(parsed);
        const sent = await this.reads.readStoredMessage(session, msgId);
        const msg = readsALOutboundCanonicalRepairFacts({ sent, pending }, parsed)
            ? (await this.reads.readSentMessage(session, msgId))?.msg
            : undefined;
        return { sent, ...toALOutboundCanonicalRepairFacts({ sent, pending }, parsed, msg) };
    }

    /** The control's own history, and the ACK history the hop view reads whatever kind of control this is. */
    private async readControlHistories(
        session: ALAdmissionReadSession,
        parsed: ALPeerControlMessage,
        msgId: string
    ): Promise<Pick<ALControlAdmissionRead, 'history' | 'acknowledgements'>> {
        const acknowledgements = await this.reads.readAcks(session, msgId);
        switch (parsed.type) {
            case 'ack':
                return { history: { kind: 'acks', values: acknowledgements }, acknowledgements };
            case 'nack':
                return {
                    history: await this.reads.readControlHistory(session, 'nacks', msgId) ??
                        { kind: 'nacks', values: [] },
                    acknowledgements
                };
            case 'repair':
                return {
                    history: await this.reads.readControlHistory(session, 'repairs', msgId) ??
                        { kind: 'repairs', values: [] },
                    acknowledgements
                };
        }
    }

    /** The message's owner and version are still the ones its decision read: no commit wrote one of its rows since. */
    private async hasCurrentControlFence(
        tx: ALAdmissionWorkWriteContext,
        computed: ALControlAdmissionCandidate
    ): Promise<boolean> {
        const { read } = computed;
        const fence = computed.messageFence!;
        const [currentOwner, currentVersion] = await Promise.all([
            tx.read(toALOutboundMessageOwnerKey(this.namespace, read.targetMsgId), decodeALAdmissionString),
            this.reads.readMessageVersion(tx, fence)
        ]);
        return currentOwner === read.owner && currentVersion?.version === fence.expectedVersion;
    }

    private async applyControlAdmission(
        tx: ALAdmissionWorkWriteContext,
        candidate: ALControlAdmissionCandidate
    ): Promise<void> {
        const { read } = candidate;
        await tx.set(
            toALOutboundControlHistoryKey(this.namespace, candidate.history.kind, read.targetMsgId),
            candidate.history,
            computeALVolatileControlRowExpiryMs(
                candidate.controlExpireAtTimestamp,
                this.durability,
                read.sent?.reference.expiresAtMs
            )
        );
        await this.writePendingAckChange(tx, candidate);
        await this.mutations.writeStateWrites(tx, this.mutations.computeStateWrites(candidate.messageEnd, read.nowMs));
        if (candidate.removeRepairAttempt) {
            await tx.remove(toALOutboundRepairAttemptKey(this.namespace, read.targetMsgId));
        }
        if (candidate.removeFirstHopWait) {
            await tx.remove(toALOutboundFirstHopWaitKey(this.namespace, read.targetMsgId));
        }
        await writeALOutboundWorkCompletions(tx, this.namespace, candidate.endedTimeoutEffectIds);
        await this.mutations.writeMessageVersion(tx, candidate.messageFence!, read.nowMs);
    }

    private async writePendingAckChange(
        tx: ALAdmissionWorkWriteContext,
        candidate: ALControlAdmissionCandidate
    ): Promise<void> {
        const { read } = candidate;
        const pendingAckKey = toALOutboundOriginMessageKey({
            row: 'pending-ack',
            namespace: this.namespace,
            originPeerId: read.owner!,
            msgId: read.targetMsgId
        });
        if (candidate.pending.kind === 'remove') {
            await tx.remove(pendingAckKey);
        }
        else if (candidate.pending.kind === 'set') {
            await tx.set(
                pendingAckKey,
                candidate.pending.value,
                computeALVolatileControlRowExpiryMs(
                    candidate.receiptExpireAtTimestamp,
                    this.durability,
                    read.sent?.reference.expiresAtMs
                )
            );
        }
    }

    /**
     * Keeps a control its conditional commit lost as work the outbound worker replays until its deadline. The slot
     * holds one control: a repeat of the parked one waits on it, and a control of other content under its identity is
     * refused, writing nothing.
     */
    async retainPendingControl(
        msg: ALMessage,
        source: ALOutboundControlSource,
        nowMs: number
    ): Promise<ALOutboundControlAdmissionResult> {
        const pending: ALOutboundPendingControl = {
            kind: 'admit-control',
            msg,
            source,
            expiresAtMs: toExpireAtTimestampFromNow(this.retention.durableEffectTtlMs, nowMs)
        };
        const retained = await this.port.retainIfAbsent(computeALOutboundWorkEntry({
            namespace: this.namespace,
            effectId: toALOutboundPendingControlId(msg),
            payload: pending,
            observedAtMs: nowMs,
            retryAtMs: nowMs,
            expireAtTimestamp: pending.expiresAtMs
        }));
        return await readALOutboundParkedControlAnswer(this.effectStore, retained, pending);
    }
}
