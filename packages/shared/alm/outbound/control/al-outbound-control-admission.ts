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
import type { ALWorkOutcome, ALWorkQueuePort } from '../../work/al-work-queue-port.ts';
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
    withALOutboundControlAdmissionPhase,
    type ALOutboundControlAdmissionTiming,
    type ALOutboundControlParkReason
} from './al-outbound-control-admission-timing.ts';
import {
    readsALOutboundCanonicalRepairFacts,
    toALOutboundCanonicalRepairFacts
} from './is-al-outbound-expected-repair-peer.ts';
import {
    readALOutboundRecipientProof,
    toALOutboundRefusedControlAdmission,
    type ALOutboundControlAdmissionResult,
    type ALOutboundRecipientAuthentication
} from './read-al-outbound-recipient-proof.ts';
import { writeALOutboundTimeoutCompletions } from './write-al-outbound-timeout-completions.ts';

export interface ALOutboundPendingControl {
    readonly kind: 'admit-control';
    readonly msg: ALMessage;
    /** Kept with the retained control, so its replay trusts exactly what its first admission trusted. */
    readonly source: ALOutboundControlSource;
    readonly expiresAtMs: number;
}

/**
 * A replay that commits owes its caller the same post-commit follow-up the inline admission ran, and its verdict the
 * statement the inline admission made; `null` when the deadline passed before any admission ran.
 */
export interface ALOutboundControlReplayResult {
    readonly outcome: ALWorkOutcome;
    readonly admitted: ALOutboundControlAdmissionResult | null;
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
}

/**
 * Three bounds of one count: the commit attempts a dispatch makes before it retains its request, the commit attempts a
 * receipt's admission makes in one run, and the runs a batch gives a parked control it claims ahead of its next claim.
 * A receipt's every run makes its own attempts, so a batch bounds a parked receipt at nine commits, three runs of three;
 * a peer control's run makes one, so three.
 */
export const AL_OUTBOUND_COMMIT_ATTEMPTS = 3;

/** One conditional control admission per call; a conflict becomes retained work the outbound worker replays. */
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
    }

    async admit(
        msg: ALMessage,
        source: ALOutboundControlSource,
        timing?: ALOutboundControlAdmissionTiming
    ): Promise<ALOutboundControlAdmissionResult> {
        const decoded = decodeALPeerControlMessage(msg);
        if (decoded.left) {
            return { kind: 'not-handled' };
        }
        const nowMs = this.clock.nowMs();
        const surface = await withALOutboundControlAdmissionPhase(
            timing,
            'read',
            () => this.readControlAdmission({ parsed: decoded.right!, source, nowMs })
        );
        const read: ALControlAdmissionRead = {
            ...surface,
            recipientProof: await withALOutboundControlAdmissionPhase(
                timing,
                'proof',
                () =>
                    readALOutboundRecipientProof({
                        parsed: surface.parsed,
                        sent: surface.sent,
                        unreceiptedRepairAudience: surface.unreceiptedRepairAudience,
                        recipientAuthentication: this.recipientAuthentication,
                        readSentMessage: async () =>
                            (await this.backend.readWithin((session) =>
                                this.reads.readSentMessage(session, surface.targetMsgId)
                            ))?.msg
                    })
            )
        };
        const computed = computeALOutboundControlAdmission(read, this.retention);
        const issues = validateALOutboundControlAdmission(computed);
        if (issues.length > 0) {
            return toALOutboundRefusedControlAdmission(issues, read.recipientProof);
        }
        const effects = this.effectStore.computeEffects(
            await withALOutboundControlAdmissionPhase(
                timing,
                'read',
                () =>
                    this.backend.readWithin((session) =>
                        this.effectStore.readEffects(session, computed.repairEffect ? [computed.repairEffect] : [])
                    )
            ),
            nowMs
        );
        const workIssues = this.effectStore.validateEffects(effects);
        if (workIssues.length > 0) {
            return { kind: 'rejected', reason: workIssues.map((issue) => issue.message).join('; ') };
        }
        if (
            await withALOutboundControlAdmissionPhase(
                timing,
                'commit',
                () => this.writeControlAdmission(computed, effects, timing)
            )
        ) {
            for (const settlement of toALOutboundControlSettlements(computed, msg.id.traceId)) {
                this.settlements(settlement);
            }
            return { kind: 'committed' };
        }
        await withALOutboundControlAdmissionPhase(
            timing,
            'retain',
            () => this.retainPendingControl(msg, source, nowMs)
        );
        return { kind: 'pending-control' };
    }

    /** The accepted control and the repair it forwards commit together; a conflict writes nothing. */
    private async writeControlAdmission(
        computed: ALControlAdmissionCandidate,
        effects: readonly ALOutboundEffectCandidate<TPrepared>[],
        timing: ALOutboundControlAdmissionTiming | undefined
    ): Promise<boolean> {
        try {
            return await this.backend.write(async (tx) => {
                const moved = await this.readMovedControlFence(tx, computed);
                if (moved !== undefined) {
                    timing?.park(moved);
                    throw new ALAdmissionBackendConflictError('AL control message moved before its commit');
                }
                if ((await this.effectStore.validateObservedWork(tx, effects)).length > 0) {
                    timing?.park('work-moved');
                    throw new ALAdmissionBackendConflictError('AL control work moved before its commit');
                }
                this.effectStore.writeEffects(tx, effects);
                await this.applyControlAdmission(tx, computed);
                return true;
            });
        }
        catch (error) {
            if (error instanceof ALAdmissionBackendConflictError) {
                timing?.parkOnConflict(error);
                return false;
            }
            throw error;
        }
    }

    /** A retained control admission is replayed until it commits or its deadline passes. */
    async replay(
        payload: ALOutboundPendingControl,
        timing?: ALOutboundControlAdmissionTiming
    ): Promise<ALOutboundControlReplayResult> {
        if (payload.expiresAtMs <= this.clock.nowMs()) {
            return { outcome: { status: 'completed' }, admitted: null };
        }
        const admitted = await this.admit(payload.msg, payload.source, timing);
        return { outcome: { status: admitted.kind === 'pending-control' ? 'retry' : 'completed' }, admitted };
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
                    throw new ALAdmissionBackendConflictError('AL retry sender version moved before its commit');
                }
                if ((await this.effectStore.validateObservedWork(tx, candidates)).length > 0) {
                    throw new ALAdmissionBackendConflictError('AL retry work moved before its commit');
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

    /**
     * Which of the message's owner and version moved since its decision read, or none: a row moved means a commit
     * wrote one of the message's rows since.
     */
    private async readMovedControlFence(
        tx: ALAdmissionWorkWriteContext,
        computed: ALControlAdmissionCandidate
    ): Promise<Extract<ALOutboundControlParkReason, 'owner-moved' | 'version-moved'> | undefined> {
        const { read } = computed;
        const fence = computed.messageFence!;
        const [currentOwner, currentVersion] = await Promise.all([
            tx.read(toALOutboundMessageOwnerKey(this.namespace, read.targetMsgId), decodeALAdmissionString),
            this.reads.readMessageVersion(tx, fence)
        ]);
        if (currentOwner !== read.owner) {
            return 'owner-moved';
        }
        return currentVersion?.version === fence.expectedVersion ? undefined : 'version-moved';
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
        await writeALOutboundTimeoutCompletions(tx, this.namespace, candidate.endedTimeoutEffectIds);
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

    /** Keeps a control its conditional commit lost as work the outbound worker replays until its deadline. */
    async retainPendingControl(msg: ALMessage, source: ALOutboundControlSource, nowMs: number): Promise<void> {
        const expiresAtMs = toExpireAtTimestampFromNow(this.retention.durableEffectTtlMs, nowMs);
        await this.port.retainIfAbsent(computeALOutboundWorkEntry({
            namespace: this.namespace,
            effectId: toALOutboundPendingControlId(msg),
            payload: { kind: 'admit-control', msg, source, expiresAtMs },
            observedAtMs: nowMs,
            retryAtMs: nowMs,
            expireAtTimestamp: expiresAtMs
        }));
    }
}
