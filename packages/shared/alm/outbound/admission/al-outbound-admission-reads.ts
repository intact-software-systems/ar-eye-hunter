import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type {
    ALAckPayload,
    ALNackPayload,
    ALOrderingReportPayload,
    ALRepairPayload
} from '../../../al-contracts/al-control.ts';
import { decodePersistedALMessageRow } from '../../../al-contracts/al-message-persistence-validation.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/al-policy.ts';
import type { ALSupersedenceInput } from '../../../al-contracts/al-runtime.ts';
import { toALOrderingTrackKey, toALSequenceMintTrackKey } from '../../../al-contracts/al-runtime.ts';
import { EnqueuedType } from '../../../api/api-config.ts';
import {
    isKeysEqual,
    type Key,
    type ResourceEntry
} from '../../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../../repository/state-utils.ts';
import type { Either } from '../../../resilience/Either.ts';
import {
    ALAdmissionCorruptionError,
    decodeALAdmissionValue,
    readALAdmissionVerdict,
    type ALAdmissionDecoder
} from '../../al-admission-decoder.ts';
import {
    decodeALAdmissionClientRecord,
    decodeALAdmissionControlValue,
    decodeALAdmissionString,
    decodeALAdmissionSupersedenceValue,
    decodeALOutboundMessageVersion
} from '../../al-admission-value-validation.ts';
import type { ALAdmissionReadSession, ALAdmissionWorkBackend } from '../../al-admission-work-backend.ts';
import type {
    ALOutboundPendingAckSnapshot,
    ALOutboundRepairAttemptSnapshot,
    ALOutboundSentMessageSnapshot
} from '../../al-runtime-state-stores.ts';
import {
    acceptALSupersedenceObservation,
    computeALSupersedenceObservation,
    toALSupersedenceLatestKey,
    toALSupersedenceReplacementKey,
    type ALReplacementSupersedenceValue
} from '../../compute-al-supersedence-observation.ts';
import {
    captureALOutboundCreationExpiry,
    decodeALOutboundCanonicalMessage,
    toALOutboundIdentityKey
} from '../al-outbound-canonical-message.ts';
import {
    readALOutboundCanonicalMessage,
    readALOutboundReferenceExpiredInStore
} from '../al-outbound-canonical-storage.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import { decodeALOutboundWorkEntry, toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import type { ALControlAdmissionRead } from '../compute-al-outbound-control-admission.ts';
import type { ALOutboundFirstHopWaitSnapshot } from '../first-hop/compute-al-outbound-first-hop-wait.ts';
import { decodeALOutboundFirstHopWait } from '../first-hop/decode-al-outbound-first-hop-wait.ts';
import {
    isALOutboundRowUnrecorded,
    type ALOrderingIndexedSequence,
    type ALOrderingStoredPredecessors
} from '../lane/compute-al-outbound-group-sent-positions.ts';
import { toALOrderingReportReachedPeerIds } from '../server-control/compute-al-outbound-ordering-report-admission.ts';
import { toALOutboundAttemptSendEffectIds } from '../to-al-outbound-effect-id.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';
import {
    toALOutboundControlHistoryKey,
    toALOutboundFirstHopWaitKey,
    toALOutboundOriginMessageKey,
    toALOutboundRepairAttemptKey,
    toALOutboundSentMessageKey,
    toALOutboundVersionKey,
    type ALOutboundPendingAckRef
} from './al-outbound-admission-keys.ts';
import type {
    ALOutboundDequeueAdmissionFacts,
    ALOutboundMessageReadDto,
    ALOutboundMessageVersion,
    ALOutboundOrderingHead,
    ALOutboundOutgoingReadInput,
    ALOutboundPlanner,
    ALOutboundPreparedMessageDecoder,
    ALOutboundRepairReadDto,
    ALOutboundReportTrackPositions,
    ALOutboundSendAttemptIdentity,
    ALOutboundSupersedenceReadState
} from './al-outbound-admission-store.ts';
import {
    applyALOutboundCapturedPolicy,
    decodeALOutboundPendingAck,
    decodeALOutboundRepairAttempt,
    decodeALOutboundSentMessage,
    type ALOutboundCapturedPolicy,
    type ALStoredOutboundMessage
} from './al-outbound-admission-validation.ts';
import type { ALOutboundCapturedPolicyTimingInvocation } from './al-outbound-captured-policy-timing.ts';
import {
    decodeALOutboundOrderingMessageKey,
    decodeALOutboundSentPositionRecipient,
    toALOutboundOrderingHeadKey,
    toALOutboundOrderingMessageKey,
    toALOutboundOrderingTrackPrefix,
    toALOutboundRoomSentFloorKey,
    toALOutboundSentPositionKey,
    toALOutboundSentPositionTrackPrefix
} from './al-outbound-ordering-track-keys.ts';
import { resolveALOutboundScopeAuthority } from './al-outbound-scope-authority.ts';
import { computeALOrderingPriorSeqRecord } from './compute-al-ordering-prior-seq-record.ts';
import { computeALOutboundDispatchPlan, requireALOutboundPlannedMessage } from './compute-al-outbound-dispatch-plan.ts';
import {
    decodeALOutboundTrackPositionRow,
    type ALOutboundTrackPositionRow
} from './decode-al-outbound-track-position-row.ts';
import {
    decodeALOutboundRoomSentFloorRow,
    toALOutboundLivePendingReportSeqs,
    type ALOutboundRoomSentFloorRow
} from './sequencing/al-outbound-room-sent-floor.ts';
import {
    computeALOutboundSequenceMint,
    toALOutboundReportedOrderingHead
} from './sequencing/compute-al-outbound-sequence-mint.ts';
import { isALOutboundSequencedRoomSend } from './sequencing/to-al-outbound-minting-plan.ts';
import {
    AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT,
    isALOutboundCarrierSendAwaited,
    isALOutboundSequenceSkippingHead,
    resolveALOutboundCarrierPriorSeq,
    resolveALOutboundSentPriorSeqs,
    toALOutboundCarrierSendState,
    toALOutboundOriginOrdering,
    type ALOutboundCarrierPriorWalk,
    type ALOutboundCarrierSendState
} from './sequencing/to-al-outbound-origin-ordering.ts';
import {
    toALOutboundPriorsPastSuperseded,
    type ALOutboundSupersededRow,
    type ALOutboundSupersededSend
} from './sequencing/to-al-outbound-priors-past-superseded.ts';
import { toALOutboundSentPositionPriors } from './to-al-outbound-sent-position-priors.ts';

export type ALOutboundControlHistoryKind = 'acks' | 'nacks' | 'repairs';

/**
 * Whether a dispatch's decision read a row its sender's other messages share. The head, the sent positions and the
 * room sent floor of a track are read only for a message that holds a place on it, and the latest of a supersedence
 * key only for a plan that names one; every other dispatch reads no row another message of its sender writes, apart
 * from the sender version it then does not fence, and writes its own message's rows alone.
 */
export function hasALOutboundSenderSharedRead<TPrepared>(
    read: Pick<ALOutboundMessageReadDto<TPrepared>, 'msg' | 'supersedence'>
): boolean {
    return toALOrderingTrackKey(read.msg) !== undefined || read.supersedence.key !== undefined;
}

/**
 * A send's deadline, the message's own or its stored row's whichever is earlier, has passed at `atMs`, or the store's
 * own expiry already removed the message's canonical facts at it while this instance's clock reads it live.
 */
export function isALOutboundReadExpired<TPrepared>(
    read: Pick<ALOutboundMessageReadDto<TPrepared>, 'msg' | 'storedMessage' | 'expiredInStore'>,
    atMs: number
): boolean {
    const expiresAtMs = Math.min(
        resolveALMessageExpireAtMs(read.msg) ?? Infinity,
        read.storedMessage?.reference.expiresAtMs ?? Infinity
    );
    return read.expiredInStore || expiresAtMs <= atMs;
}

export interface CreateALOutboundAdmissionReadsInput<TPrepared> {
    readonly nowMs: () => number;
    readonly namespace: string;
    /** Where the sender's ordering-track heads live: this pair's namespace, or the one its session's pairs share. */
    readonly orderingHeadNamespace: string;
    /**
     * Another carrier pair of the session mints on these heads: a sequence one of them sent to an audience it did not
     * record is one any recipient may hold, so this pair's records never state a recipient behind it.
     */
    readonly sharesOrderingHead: boolean;
    /** Where each supersedence key's latest message lives: this pair's namespace, or the one its session's pairs share. */
    readonly supersedenceNamespace: string;
    /** The session's recording carrier pair beside this WS leg, whose positions it states as the origin's record. */
    readonly recordingCarrierNamespace: string | undefined;
    readonly canonicalScope: string;
    readonly backend: ALAdmissionWorkBackend;
    readonly supersedenceTrackTtlMs: number;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

/** The rows a control's admission asks of the message's owner; the admission decides whether it reads the wait. */
export interface ALOutboundControlOwnerReadInput {
    readonly owner: string | undefined;
    readonly msgId: string;
    /** The control may end the whole send, and the composition has an own hop a first-hop wait can wait on. */
    readonly readsFirstHopWait: boolean;
}

export interface ReadALOutboundCapturedPolicyInput {
    readonly session: ALAdmissionReadSession;
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
    readonly timing?: ALOutboundCapturedPolicyTimingInvocation;
}

/**
 * One supersedence read, all under the message's sender: the key's pointer, the message's own row, and a named
 * predecessor's row.
 */
export interface ALOutboundSupersedenceReadInput {
    readonly senderId: string;
    readonly key: string | undefined;
    readonly msgId: string;
    /** Undefined skips that read: only an admission, which rewrites the predecessor's row, compares it. */
    readonly replacesMsgId: string | undefined;
}

/** One outgoing read's fence reads: the session they read in, the message and plan they fence, at one clock reading. */
interface ALOutboundAdmissionFenceReadInput<TPrepared> {
    readonly session: ALAdmissionReadSession;
    readonly outgoing: ALOutboundOutgoingReadInput<TPrepared>;
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly nowMs: number;
}

/** Whether a read records its plan's recipients' positions, and whether it also stamps the record on its copy. */
interface ALOutboundSentPositionRecording {
    /** The row holds no positions yet. */
    readonly unrecorded: boolean;
    /** A first admission that is no dequeue: its copy carries the record. */
    readonly stampsCopy: boolean;
}

/** A row records until it holds positions; only a first admission that is no dequeue stamps its copy too. */
function toALOutboundSentPositionRecording<TPrepared>(
    input: ALOutboundOutgoingReadInput<TPrepared>,
    stored: ALStoredOutboundMessage | undefined
): ALOutboundSentPositionRecording {
    return {
        unrecorded: stored === undefined || stored.sentPositions === null,
        stampsCopy: stored === undefined && input.intent !== 'dequeue'
    };
}

/** Assembles outbound decisions in a caller-owned read session; the write owner re-reads its fences. */
export class ALOutboundAdmissionReads<TPrepared> {
    private readOperationCount = 0;
    private readonly nowMs: () => number;
    private readonly namespace: string;
    private readonly orderingHeadNamespace: string;
    private readonly sharesOrderingHead: boolean;
    private readonly supersedenceNamespace: string;
    private readonly recordingCarrierNamespace: string | undefined;
    private readonly canonicalScope: string;
    private readonly backend: ALAdmissionWorkBackend;
    private readonly supersedenceTrackTtlMs: number;
    private readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;

    constructor(input: CreateALOutboundAdmissionReadsInput<TPrepared>) {
        this.nowMs = input.nowMs;
        this.namespace = input.namespace;
        this.orderingHeadNamespace = input.orderingHeadNamespace;
        this.sharesOrderingHead = input.sharesOrderingHead;
        this.supersedenceNamespace = input.supersedenceNamespace;
        this.recordingCarrierNamespace = input.recordingCarrierNamespace;
        this.canonicalScope = input.canonicalScope;
        this.backend = input.backend;
        this.supersedenceTrackTtlMs = input.supersedenceTrackTtlMs;
        this.decodePrepared = input.decodePrepared;
    }

    /**
     * Admission-store round trips this reader has issued. A commit samples it around its own read
     * chain, so a concurrent read of the same store lands in that window too.
     */
    getReadOperationCount(): number {
        return this.readOperationCount;
    }

    async readOutgoingMessage(
        session: ALAdmissionReadSession,
        input: ALOutboundOutgoingReadInput<TPrepared>
    ): Promise<ALOutboundMessageReadDto<TPrepared>> {
        const { msg, observedCanonicalEntry } = input;
        const nowMs = this.nowMs();
        const [clientRecord, messageVersion, stored, control, repairAttempt, repairs] = await Promise.all([
            this.readClientRecord(session, msg.id.senderId),
            this.readMessageVersion(session, { originPeerId: msg.id.senderId, msgId: msg.id.msgId }),
            this.readStoredMessage(session, msg.id.msgId),
            this.readControlTracking(session, msg.id.msgId, msg.id.senderId),
            this.readRepairAttempt(session, msg.id.msgId),
            this.readRepairs(session, msg.id.msgId)
        ]);
        const {
            entry: canonicalEntry,
            message: canonical,
            creationExpiry,
            expiredInStore
        } = await readALOutboundCanonicalMessage({
            nowMs: this.nowMs,
            queue: { getItem: (key) => this.readQueueItem(session, key) },
            workQueue: this.backend.workQueue,
            scope: this.canonicalScope,
            message: msg,
            stored,
            observedEntry: observedCanonicalEntry
        });
        const minted = await this.readSequenceMint(
            session,
            computeALOutboundDispatchPlan(input, canonical, stored),
            stored === undefined
        );
        const supersedence = await this.readSupersedenceFence({ session, outgoing: input, plan: minted.plan, nowMs });
        const recording = toALOutboundSentPositionRecording(input, stored);
        const recorded = await this.readSentPositionRecord(session, minted.plan, {
            ...recording,
            supersededMsgIds: supersedence.supersedenceAcceptance?.replacementWrites.map((write) => write.msgId) ?? []
        });
        const plan = await this.readOriginOrdering(session, recorded.plan, { recording, head: minted.orderingHead });
        const { sentPositions, endedSends } = recorded;
        const fences = {
            ...supersedence,
            repairAttemptCommitted: input.repairAttempt !== undefined &&
                await this.readRepairAttemptCommitted(session, input.repairAttempt, plan)
        };
        // Only a plan that waits on its first hop reads the wait, so no other send pays the round trip.
        const firstHopWait = plan.firstHopTracking === undefined
            ? undefined
            : await this.readFirstHopWait(session, msg.id.msgId);

        return {
            kind: 'outgoing',
            storedMessage: stored,
            canonicalScope: this.canonicalScope,
            canonicalEntry,
            creationExpiry: creationExpiry ?? stored?.creationExpiry ?? captureALOutboundCreationExpiry(msg),
            expiredInStore,
            originalMsg: msg,
            msg: plan.msg,
            nowMs,
            clientRecord,
            messageVersion,
            plan,
            orderingHead: this.recordingCarrierNamespace === undefined
                ? minted.orderingHead
                : toALOutboundReportedOrderingHead(minted.orderingHead, plan.msg),
            sentPositions,
            endedSends,
            sentSnapshot: stored && canonical ? this.toLiveSentSnapshot(stored, canonical, this.nowMs()) : undefined,
            ...control,
            repairAttempt,
            firstHopWait,
            repairs,
            ...fences
        };
    }

    async readRepairMessage(
        session: ALAdmissionReadSession,
        msgId: string,
        planner: ALOutboundPlanner<TPrepared>
    ): Promise<ALOutboundRepairReadDto<TPrepared>> {
        const owner = await this.readStoredMessage(session, msgId);
        const senderId = owner?.reference.senderId;
        const [clientRecord, messageVersion] = await Promise.all([
            senderId ? this.readClientRecord(session, senderId) : undefined,
            senderId ? this.readMessageVersion(session, { originPeerId: senderId, msgId }) : undefined
        ]);
        // The fenced row is read after the version that fences it, so the two always agree: one
        // session snapshot answers both, and a chain whose snapshot ended re-reads the row rather
        // than pairing a stale one with a version that already counted its delete.
        const stored = senderId ? await this.readStoredMessage(session, msgId) : undefined;
        const sentSnapshot = await this.readCanonicalSentMessage(session, msgId, stored);
        const msg = sentSnapshot?.msg;
        const plan = msg && stored
            ? applyALOutboundCapturedPolicy(
                planner(msg, {
                    admittedAudience: stored.policy.admittedAudience,
                    audienceJudged: false,
                    admittedConnectionGenerationIds: stored.policy.admittedConnectionGenerationIds,
                    recipientScope: stored.policy.recipientScope,
                    principalTargetId: stored.policy.principalTargetId,
                    sessionInvalidation: stored.policy.sessionInvalidation,
                    accountView: stored.policy.accountView,
                    referenceKey: stored.reference.key
                }),
                stored.policy
            )
            : undefined;
        if (msg && plan) {
            requireALOutboundPlannedMessage(msg, plan.msg);
        }
        const [control, nacks, firstHopWait] = await Promise.all([
            this.readControlTracking(session, msgId, senderId),
            this.readNacks(session, msgId),
            this.readFirstHopWait(session, msgId)
        ]);
        return {
            kind: 'repair',
            msgId,
            nowMs: this.nowMs(),
            clientRecord,
            messageVersion,
            storedMessage: stored,
            sentSnapshot,
            ...control,
            nacks,
            firstHopWait,
            plan
        };
    }

    async isMessageSuperseded(session: ALAdmissionReadSession, msg: ALMessage): Promise<boolean> {
        return await this.isStoredMessageSuperseded(session, msg, await this.readStoredMessage(session, msg.id.msgId));
    }

    /** The supersedence of a message whose stored row the caller already read. */
    async isStoredMessageSuperseded(
        session: ALAdmissionReadSession,
        msg: ALMessage,
        stored: ALStoredOutboundMessage | undefined
    ): Promise<boolean> {
        const tracking = stored?.policy.supersedenceTracking;
        if (!tracking?.enabled || !tracking.key) {
            return false;
        }
        const read = await this.readSupersedenceState(session, {
            senderId: msg.id.senderId,
            key: tracking.key,
            msgId: msg.id.msgId,
            replacesMsgId: undefined
        });
        return computeALSupersedenceObservation({
            supersedence: {
                key: tracking.key,
                msgId: msg.id.msgId,
                replacesMsgId: tracking.replacesMsgId,
                seq: msg.ordering?.seq,
                ts: msg.audit?.createdTs ?? msg.id.ts
            },
            latest: read.latest,
            replacement: read.replacement,
            nowMs: this.nowMs(),
            trackTtlMs: this.supersedenceTrackTtlMs
        }).status === 'superseded';
    }

    /** The admission fact outlives the canonical payload: retention, not the message ttl, ends it. */
    async hasSentMessageAdmission(session: ALAdmissionReadSession, msgId: string): Promise<boolean> {
        const stored = await this.readStoredMessage(session, msgId);
        this.assertSentMessageScope(msgId, stored);
        return stored !== undefined;
    }

    /** A dequeued row's sent admission and its row's canonical identity, read together. */
    async readDequeueAdmissionFacts(
        session: ALAdmissionReadSession,
        message: ALMessage,
        entry: ResourceEntry
    ): Promise<ALOutboundDequeueAdmissionFacts> {
        const [stored, identity] = await Promise.all([
            this.readStoredMessage(session, message.id.msgId),
            this.readQueueItem(session, toALOutboundIdentityKey(entry.key))
        ]);
        this.assertSentMessageScope(message.id.msgId, stored);
        return { sentAdmission: stored !== undefined, canonicalIdentity: identity !== undefined };
    }

    async readCapturedPolicy(input: ReadALOutboundCapturedPolicyInput): Promise<ALOutboundCapturedPolicy> {
        const { session, message, entry, timing } = input;
        timing?.markStoredReadStart();
        const stored = await this.readStoredMessage(session, message.id.msgId);
        timing?.markStoredReadEnd();
        const expiresAtMs = resolveALMessageExpireAtMs(message);
        const admissionKey = toALOutboundSentMessageKey(this.namespace, message.id.msgId);
        if (
            !stored || entry.typeId !== EnqueuedType.WS_OUTBOX ||
            !isKeysEqual(stored.reference.key, entry.key) ||
            stored.reference.scope !== this.canonicalScope ||
            stored.reference.typeId !== entry.typeId ||
            stored.reference.senderId !== message.id.senderId ||
            expiresAtMs === undefined || stored.reference.expiresAtMs !== expiresAtMs ||
            entry.audit.expiryTs.epochMilliseconds < expiresAtMs
        ) {
            throw new ALAdmissionCorruptionError(
                admissionKey,
                new TypeError('Durable WS outbox row differs from captured outbound admission')
            );
        }
        const identityKey = toALOutboundIdentityKey(entry.key);
        timing?.markIdentityReadStart();
        const identity = await this.readQueueItem(session, identityKey);
        timing?.markIdentityReadEnd();
        // R = D: the awaited getter may already have evicted the identity fact at expiry, on this clock or on the
        // store's. Either way the stored policy answers: the dispatch judges the deadline on this instance's clock,
        // expiring the row once it is reached there and until then sending the copy the row itself holds.
        if (
            stored.reference.expiresAtMs > this.nowMs() &&
            !(identity === undefined &&
                await readALOutboundReferenceExpiredInStore(this.backend.workQueue, stored.reference))
        ) {
            const canonical = decodeALOutboundCanonicalMessage(stored.reference, entry, identity);
            if (!jsonEquals(canonical, message)) {
                throw new ALAdmissionCorruptionError(
                    admissionKey,
                    new TypeError('Durable WS outbox message differs from captured outbound admission')
                );
            }
        }
        const authority = resolveALOutboundScopeAuthority(message, stored.policy);
        if (authority.left) {
            throw new ALAdmissionCorruptionError(admissionKey, new TypeError(authority.left.join('; ')));
        }
        timing?.markMethodEnd();
        return stored.policy;
    }

    async readSentMessage(
        session: ALAdmissionReadSession,
        msgId: string
    ): Promise<ALOutboundSentMessageSnapshot | undefined> {
        return await this.readCanonicalSentMessage(session, msgId, await this.readStoredMessage(session, msgId));
    }

    async readSentMessageByOrdering(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<ALOutboundSentMessageSnapshot | undefined> {
        const msgId = await this.readOrderingMessageId(session, trackKey, seq);
        const sent = msgId ? await this.readSentMessage(session, msgId) : undefined;
        if (sent && (toALOrderingTrackKey(sent.msg) !== trackKey || sent.msg.ordering?.seq !== seq)) {
            throw new ALAdmissionCorruptionError(
                toALOutboundOrderingMessageKey(this.namespace, trackKey, seq),
                new TypeError('Ordering index differs from canonical message')
            );
        }
        return sent;
    }

    /** One track's live index rows, ascending; a key under its prefix that names no sequence of it is corrupt. */
    async listOrderingMessages(
        session: ALAdmissionReadSession,
        trackKey: string
    ): Promise<readonly ALOrderingIndexedSequence[]> {
        return await this.listTrackSequences(session, this.namespace, trackKey);
    }

    /** One namespace's live index rows of a track, ascending. */
    private async listTrackSequences(
        session: ALAdmissionReadSession,
        namespace: string,
        trackKey: string
    ): Promise<readonly ALOrderingIndexedSequence[]> {
        this.readOperationCount += 1;
        const rows = await session.list(
            toALOutboundOrderingTrackPrefix(namespace, trackKey),
            decodeALAdmissionString
        );
        return rows.map(({ key, value }) => {
            const position = decodeALOutboundOrderingMessageKey(namespace, key);
            if (position?.trackKey !== trackKey) {
                throw new ALAdmissionCorruptionError(
                    key,
                    new TypeError('Ordering index key names no sequence of its track')
                );
            }
            return { seq: position.seq, msgId: value };
        }).toSorted((left, right) => left.seq - right.seq);
    }

    /**
     * The stored rows of a track's listed sequences, read from the highest sequence down to the first whose row is
     * present and settled; the sequences below it are not read. A message never stored has no row.
     */
    async readStoredPredecessorsToSettled(
        session: ALAdmissionReadSession,
        indexed: readonly ALOrderingIndexedSequence[],
        nowMs: number
    ): Promise<ALOrderingStoredPredecessors> {
        const read: ALOrderingIndexedSequence[] = [];
        const stored = new Map<string, ALStoredOutboundMessage>();
        for (const sequence of indexed.toSorted((left, right) => right.seq - left.seq)) {
            read.push(sequence);
            const row = await this.readStoredMessage(session, sequence.msgId);
            if (row === undefined) {
                continue;
            }
            stored.set(sequence.msgId, row);
            // A stored row exists only after a dispatch that passed the full wait in this build, so whatever kind it
            // settled as (recorded, admitted to no audience, expired, non-persist) no sequence below it is pending.
            if (!isALOutboundRowUnrecorded(row, nowMs)) {
                break;
            }
        }
        return { indexed: read.toReversed(), stored };
    }

    /** The message one sequence's index row names, and that message's stored row. */
    async readOrderingPredecessor(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<{ msgId: string; stored: ALStoredOutboundMessage | undefined; } | undefined> {
        const msgId = await this.readOrderingMessageId(session, trackKey, seq);
        return msgId === undefined ? undefined : { msgId, stored: await this.readStoredMessage(session, msgId) };
    }

    async readPendingAck(
        session: ALAdmissionReadSession,
        receipt: ALOutboundPendingAckRef
    ): Promise<ALOutboundPendingAckSnapshot | undefined> {
        const receipts = await this.readReceiptState(session, receipt);
        return receipts && !isALOutboundReceiptComplete(receipts) ? receipts : undefined;
    }

    async readReceiptState(
        session: ALAdmissionReadSession,
        receipt: ALOutboundPendingAckRef
    ): Promise<ALOutboundPendingAckSnapshot | undefined> {
        return await this.readValue(
            session,
            toALOutboundOriginMessageKey({ row: 'pending-ack', namespace: this.namespace, ...receipt }),
            (value) => decodeALOutboundPendingAck(value, receipt.msgId)
        );
    }

    async readFirstHopWait(
        session: ALAdmissionReadSession,
        msgId: string
    ): Promise<ALOutboundFirstHopWaitSnapshot | undefined> {
        return await this.readValue(
            session,
            toALOutboundFirstHopWaitKey(this.namespace, msgId),
            (value) => decodeALOutboundFirstHopWait(value, msgId)
        );
    }

    /** What only a control's known owner has: the message's version, its receipt of it, the wait it asks for. */
    async readControlOwnerSurface(
        session: ALAdmissionReadSession,
        input: ALOutboundControlOwnerReadInput
    ): Promise<Pick<ALControlAdmissionRead, 'messageVersion' | 'pending' | 'firstHopWait'>> {
        const { owner, msgId } = input;
        if (owner === undefined) {
            return { messageVersion: undefined };
        }
        const [messageVersion, pending, firstHopWait] = await Promise.all([
            this.readMessageVersion(session, { originPeerId: owner, msgId }),
            this.readReceiptState(session, { originPeerId: owner, msgId }),
            input.readsFirstHopWait ? this.readFirstHopWait(session, msgId) : undefined
        ]);
        return { messageVersion, pending, firstHopWait };
    }

    async readAcks(session: ALAdmissionReadSession, msgId: string): Promise<readonly ALAckPayload[]> {
        return (await this.readControlHistory(session, 'acks', msgId))?.values ?? [];
    }

    async readNacks(session: ALAdmissionReadSession, msgId: string): Promise<readonly ALNackPayload[]> {
        return (await this.readControlHistory(session, 'nacks', msgId))?.values ?? [];
    }

    async readRepairs(session: ALAdmissionReadSession, msgId: string): Promise<readonly ALRepairPayload[]> {
        return (await this.readControlHistory(session, 'repairs', msgId))?.values ?? [];
    }

    async readControlHistory<TKind extends ALOutboundControlHistoryKind>(
        session: ALAdmissionReadSession,
        kind: TKind,
        msgId: string
    ) {
        return await this.readValue(
            session,
            toALOutboundControlHistoryKey(this.namespace, kind, msgId),
            (value) => decodeALAdmissionControlValue(value, msgId, kind)
        );
    }

    async readStoredMessage(
        session: ALAdmissionReadSession,
        msgId: string
    ): Promise<ALStoredOutboundMessage | undefined> {
        return await this.readValue(
            session,
            toALOutboundSentMessageKey(this.namespace, msgId),
            (value) => decodeALOutboundSentMessage(value, msgId)
        );
    }

    /**
     * Every sent row of this pair's namespace, each decoded under the msgId its key names, or refused on its own: one
     * row the decoder refuses leaves every other row read. The sent row key of an empty msgId is the prefix every sent
     * row's key shares.
     */
    async listStoredMessages(
        session: ALAdmissionReadSession
    ): Promise<readonly Either<ALAdmissionCorruptionError, ALStoredOutboundMessage>[]> {
        this.readOperationCount += 1;
        const prefix = toALOutboundSentMessageKey(this.namespace, '');
        const rows = await session.list(prefix, (value) => value);
        return await Promise.all(
            rows.map(({ key, value }) =>
                readALAdmissionVerdict(() =>
                    decodeALAdmissionValue(
                        value,
                        key,
                        (stored) => decodeALOutboundSentMessage(stored, key.slice(prefix.length))
                    )
                )
            )
        );
    }

    /** The message fence, read from a session snapshot or from inside an open admission write. */
    async readMessageVersion(
        session: ALAdmissionReadSession,
        message: ALOutboundPendingAckRef
    ): Promise<ALOutboundMessageVersion | undefined> {
        return await this.readValue(
            session,
            toALOutboundOriginMessageKey({
                row: 'msg-version',
                namespace: this.namespace,
                originPeerId: message.originPeerId,
                msgId: message.msgId
            }),
            (value) => decodeALOutboundMessageVersion(value, message.msgId)
        );
    }

    /** The sender fence, read from a session snapshot or from inside an open admission write. */
    async readClientRecord(session: ALAdmissionReadSession, senderId: string) {
        return await this.readValue(
            session,
            toALOutboundVersionKey(this.namespace, senderId),
            (value) => decodeALAdmissionClientRecord(value, senderId)
        );
    }

    /**
     * A key's latest message lives where the session's carrier pairs share it, so a send one carrier pair hands over and
     * a later one another pair admits on the same key supersede each other on either leg; a replacement row stays the
     * pair's.
     */
    async readSupersedenceState(
        session: ALAdmissionReadSession,
        input: ALOutboundSupersedenceReadInput
    ): Promise<ALOutboundSupersedenceReadState> {
        const { senderId, key, msgId, replacesMsgId } = input;
        if (!key) {
            return {};
        }
        const [latest, replacement, replacesReplacement] = await Promise.all([
            this.readValue(
                session,
                toALSupersedenceLatestKey(this.supersedenceNamespace, senderId, key),
                (value) => decodeALAdmissionSupersedenceValue(value, 'latest')
            ),
            this.readReplacementSupersedence(session, senderId, msgId),
            replacesMsgId === undefined || replacesMsgId === msgId
                ? undefined
                : this.readReplacementSupersedence(session, senderId, replacesMsgId)
        ]);
        return { key, latest, replacement, replacesReplacement };
    }

    private async readReplacementSupersedence(
        session: ALAdmissionReadSession,
        senderId: string,
        msgId: string
    ): Promise<ALReplacementSupersedenceValue | undefined> {
        return await this.readValue(
            session,
            toALSupersedenceReplacementKey(this.namespace, senderId, msgId),
            (value) => decodeALAdmissionSupersedenceValue(value, 'replacement')
        );
    }

    /**
     * An admission whose plan owns its track reads the head it reached: a message naming no sequence takes the next
     * one, and a stated one must lie above it (`computeALOutboundSequenceMint`). Only a message with no sent row
     * reads it -- a first attempt, or the replay of the request a lost commit retained -- so a re-admission keeps the
     * sequence its row holds. The commit writes the head under the sender version this session read.
     */
    private async readSequenceMint(
        session: ALAdmissionReadSession,
        plan: ALOutboundDispatchPlan<TPrepared>,
        unadmitted: boolean
    ): Promise<Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'orderingHead'>> {
        const trackKey = toALSequenceMintTrackKey(plan.msg) ?? toALOrderingTrackKey(plan.msg);
        if (!plan.mintsSequence || !unadmitted || trackKey === undefined) {
            return { plan, orderingHead: undefined };
        }
        const [head, roomFloor] = await Promise.all([
            this.readValue(
                session,
                toALOutboundOrderingHeadKey(this.orderingHeadNamespace, trackKey),
                decodeALOutboundTrackPositionRow
            ),
            this.sharesOrderingHead ? this.readRoomSentFloor(session, trackKey) : undefined
        ]);
        return computeALOutboundSequenceMint({
            plan,
            trackKey,
            head,
            roomFloor,
            sharesHead: this.sharesOrderingHead,
            nowMs: this.nowMs()
        });
    }

    /**
     * An admission whose plan names the recipients it records reads their positions on its track, after the sequence
     * is known; the commit keeps them on the sent row and moves each recipient to the copy's sequence under the sender
     * version this session read. Only a row that holds no positions yet records -- a first attempt, the replay of the
     * request a lost commit retained, or a WS row's first dequeue -- so a re-admission keeps what its row holds. A
     * first admission stamps its copy with the record (`computeALOrderingPriorSeqRecord`), naming for a recipient last
     * recorded at a sequence this admission supersedes before any carrier was handed a copy for it that sequence's own
     * stamped prior (`toALOutboundPriorsPastSuperseded`); a dequeue's copy is the row as admitted, and its carrier
     * derives each copy's entry from the kept positions.
     */
    private async readSentPositionRecord(
        session: ALAdmissionReadSession,
        plan: ALOutboundDispatchPlan<TPrepared>,
        recording: ALOutboundSentPositionRecording & { readonly supersededMsgIds: readonly string[]; }
    ): Promise<Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'sentPositions' | 'endedSends'>> {
        const trackKey = toALOrderingTrackKey(plan.msg);
        const seq = plan.msg.ordering?.seq;
        if (
            plan.recordsSentPositions === undefined || !recording.unrecorded || trackKey === undefined ||
            seq === undefined
        ) {
            return { plan, sentPositions: undefined, endedSends: [] };
        }
        const sentPositions = {
            trackKey,
            seq,
            priorSeqByRecipient: await this.readSentPositions(session, trackKey, plan.recordsSentPositions)
        };
        if (!recording.stampsCopy) {
            return { plan, sentPositions, endedSends: [] };
        }
        const past = toALOutboundPriorsPastSuperseded({
            trackKey,
            priorSeqByRecipient: sentPositions.priorSeqByRecipient,
            rows: await Promise.all(recording.supersededMsgIds.map((msgId) => this.readSupersededRow(session, msgId)))
        });
        const stamped = { ...sentPositions, priorSeqByRecipient: past.priorSeqByRecipient };
        const ordering = { ...plan.msg.ordering, priorSeqByRecipient: computeALOrderingPriorSeqRecord(stamped) };
        return { plan: { ...plan, msg: { ...plan.msg, ordering } }, sentPositions, endedSends: past.endedSends };
    }

    /**
     * A row a latest-wins admission supersedes, with its canonical row and every send its dispatches wrote, each with
     * the recipients it stored it serves.
     */
    private async readSupersededRow(session: ALAdmissionReadSession, msgId: string): Promise<ALOutboundSupersededRow> {
        const stored = await this.readStoredMessage(session, msgId);
        const canonical = stored && await this.readQueueItem(session, stored.reference.key);
        if (stored === undefined || canonical === undefined) {
            return { stored, canonical, sends: [] };
        }
        const message = decodePersistedALMessageRow(canonical);
        const sends = await Promise.all(
            stored.sendEffectIds.map((effectId) => this.readSupersededSend(session, effectId, message))
        );
        return { stored, canonical, sends };
    }

    private async readSupersededSend(
        session: ALAdmissionReadSession,
        effectId: string,
        message: ALMessage
    ): Promise<ALOutboundSupersededSend> {
        const observed = await this.readQueueItem(session, toALOutboundWorkKey(this.namespace, effectId));
        if (observed === undefined) {
            return { effectId, observed };
        }
        const { payload } = decodeALOutboundWorkEntry(observed, this.namespace, {
            decodePrepared: this.decodePrepared,
            message
        });
        if (payload.kind !== 'send-prepared') {
            throw new ALAdmissionCorruptionError(JSON.stringify(observed.key), new TypeError('A send row is no send'));
        }
        return { effectId, observed, servedRecipientPeerIds: payload.servedRecipientPeerIds };
    }

    /**
     * A WS leg beside the recording carrier states the origin's word to the server at its first admission of the
     * session's keyed room send (`toALOutboundOriginOrdering`): a fresh send reads that carrier's positions on the
     * track, a handed-over envelope carries them in its record, and both read which carrier each sequence of the track
     * went over, what this pair's copy of a sequence a recipient was last sent stated for it, and which of this pair's
     * lower sequences the server may still be waiting for. The carrier's positions are fenced by its head, a sequence
     * it mints after this read conflicting this pair's mint; this pair's own sequences by the sender version, which
     * every admission of a track moves, and so does a receipt's. A lower send's end is not fenced: a send never
     * becomes servable again nor unconfirmed, so a stale read only names a send the server no longer needs. A send
     * whose sequence skips sequences no carrier admitted states nothing (`isALOutboundSequenceSkippingHead`).
     */
    private async readOriginOrdering(
        session: ALAdmissionReadSession,
        plan: ALOutboundDispatchPlan<TPrepared>,
        mint: {
            readonly recording: ALOutboundSentPositionRecording;
            readonly head: ALOutboundOrderingHead | undefined;
        }
    ): Promise<ALOutboundDispatchPlan<TPrepared>> {
        const namespace = this.recordingCarrierNamespace;
        const trackKey = toALOrderingTrackKey(plan.msg);
        const seq = plan.msg.ordering?.seq;
        if (
            namespace === undefined || !mint.recording.stampsCopy || plan.dropReasonCode !== undefined ||
            !isALOutboundSequencedRoomSend(plan.msg) || trackKey === undefined || seq === undefined ||
            isALOutboundSequenceSkippingHead(mint.head)
        ) {
            return plan;
        }
        const [recordedPositions, carrierSequences, recordingSequences] = await Promise.all([
            plan.msg.ordering?.priorSeqByRecipient === undefined
                ? this.listTrackPositions(session, namespace, trackKey)
                : {},
            this.listOrderingMessages(session, trackKey),
            this.listTrackSequences(session, namespace, trackKey)
        ]);
        const sentPriorSeqs = resolveALOutboundSentPriorSeqs(plan.msg, recordedPositions);
        const [carrierOriginRecords, carrierPriorWalk] = await Promise.all([
            this.readCarrierOriginRecords(session, carrierSequences, Object.values(sentPriorSeqs)),
            this.readCarrierPriorWalk(session, carrierSequences.filter((indexed) => indexed.seq < seq))
        ]);
        const ordering = toALOutboundOriginOrdering({
            msg: plan.msg,
            seq,
            sentPriorSeqs,
            recordingSeqs: recordingSequences.map((indexed) => indexed.seq),
            carrierSeqs: carrierSequences.map((indexed) => indexed.seq),
            carrierOriginRecords,
            carrierPriorWalk
        });
        return { ...plan, msg: { ...plan.msg, ordering } };
    }

    /**
     * The state of this pair's listed sequences, read from the highest down to the first the server may still be
     * waiting for and at most `AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT` of them; the sequences below are not read. A
     * send's supersedence is read only when its sent row has not ended and names a key, and its receipt row only when
     * it is servable and tracks a receipt, so an unreceipted send under no supersedence key costs its sent row alone.
     */
    private async readCarrierPriorWalk(
        session: ALAdmissionReadSession,
        carrierSequences: readonly ALOrderingIndexedSequence[]
    ): Promise<ALOutboundCarrierPriorWalk> {
        const states: ALOutboundCarrierSendState[] = [];
        const walked = carrierSequences.toReversed().slice(0, AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT);
        for (const { seq, msgId } of walked) {
            const stored = await this.readStoredMessage(session, msgId);
            const superseded = await this.isCarrierSendSuperseded(session, msgId, stored);
            const receipt = stored === undefined || stored.ended || superseded || stored.policy.ackTracking === null
                ? undefined
                : await this.readReceiptState(session, { originPeerId: stored.reference.senderId, msgId });
            const state = toALOutboundCarrierSendState({ seq, stored, superseded, receipt });
            states.push(state);
            if (isALOutboundCarrierSendAwaited(state)) {
                break;
            }
        }
        return {
            sends: states,
            capped: carrierSequences.length > AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT &&
                !states.some(isALOutboundCarrierSendAwaited)
        };
    }

    /**
     * Whether a newer message superseded a lower send of this pair whose sent row has not ended, by the predicate the
     * send guards apply before a carrier runs (`readALOutboundSendGuards`), read on its canonical copy: such a send the
     * pair never writes again. A send under no supersedence key reads nothing more; an expired one reads no copy.
     */
    private async isCarrierSendSuperseded(
        session: ALAdmissionReadSession,
        msgId: string,
        stored: ALStoredOutboundMessage | undefined
    ): Promise<boolean> {
        if (stored === undefined || stored.ended || stored.supersedenceKey === undefined) {
            return false;
        }
        const sent = await this.readCanonicalSentMessage(session, msgId, stored);
        return sent !== undefined && await this.isStoredMessageSuperseded(session, sent.msg, stored);
    }

    /**
     * The carrier prior a WS-leg copy states when it is sent, again or for the first time: the highest of this pair's
     * sends at or below the one its admission named that the server may still be waiting for. The sends between that
     * one and the copy were not awaited at the admission, and a send never becomes awaited again, so the walk starts
     * there; a copy that named none names none, and a copy no WS leg stamped states nothing. Read only: the stored
     * copy keeps the value of its admission.
     */
    async readCarrierPriorSeqAtSend(session: ALAdmissionReadSession, message: ALMessage): Promise<number | undefined> {
        const stated = message.ordering?.carrierPriorSeq;
        const trackKey = toALOrderingTrackKey(message);
        if (this.recordingCarrierNamespace === undefined || !stated || trackKey === undefined) {
            return stated;
        }
        const sequences = await this.listOrderingMessages(session, trackKey);
        const walk = await this.readCarrierPriorWalk(session, sequences.filter((indexed) => indexed.seq <= stated));
        return resolveALOutboundCarrierPriorSeq(walk);
    }

    /** The origin record this pair's copy of each named sequence stated; a copy no longer held states none. */
    private async readCarrierOriginRecords(
        session: ALAdmissionReadSession,
        carrierSequences: readonly ALOrderingIndexedSequence[],
        seqs: readonly number[]
    ): Promise<Readonly<Record<number, Readonly<Record<string, number>>>>> {
        const named = carrierSequences.filter((indexed) => seqs.includes(indexed.seq));
        const sent = await Promise.all(named.map((indexed) => this.readSentMessage(session, indexed.msgId)));
        return Object.fromEntries(
            named.flatMap((indexed, index) => {
                const record = sent[index]?.msg.ordering?.originPriorSeqByRecipient;
                return record === undefined ? [] : [[indexed.seq, record]];
            })
        );
    }

    /** Every recipient's sent-position row of one track in one namespace; a key that names no recipient is corrupt. */
    private async listTrackPositions(
        session: ALAdmissionReadSession,
        namespace: string,
        trackKey: string
    ): Promise<Readonly<Record<string, number>>> {
        this.readOperationCount += 1;
        const rows = await session.list(
            toALOutboundSentPositionTrackPrefix(namespace, trackKey),
            decodeALOutboundTrackPositionRow
        );
        return Object.fromEntries(rows.map(({ key, value }) => {
            const recipientPeerId = decodeALOutboundSentPositionRecipient(namespace, trackKey, key);
            if (recipientPeerId === undefined) {
                throw new ALAdmissionCorruptionError(key, new TypeError('Sent-position key names no recipient'));
            }
            return [recipientPeerId, value.seq];
        }));
    }

    /**
     * Each recipient's last sequence sent on the track, `0` for one never sent it: one indexed read per recipient. On a
     * shared head, a recipient is also read at the last sequence another carrier's receipt named it in, and no lower
     * than any sequence of the track's room-wide sent position no receipt has named the audience of.
     */
    private async readSentPositions(
        session: ALAdmissionReadSession,
        trackKey: string,
        recipientPeerIds: readonly string[]
    ): Promise<Readonly<Record<string, number>>> {
        const [roomFloor, positions, sharedPositions] = await Promise.all([
            this.sharesOrderingHead ? this.readRoomSentFloor(session, trackKey) : undefined,
            this.readTrackPositions(session, this.namespace, trackKey, recipientPeerIds),
            this.sharesOrderingHead
                ? this.readTrackPositions(session, this.orderingHeadNamespace, trackKey, recipientPeerIds)
                : []
        ]);
        return toALOutboundSentPositionPriors({
            recipientPeerIds,
            positions,
            sharedPositions,
            roomFloor,
            nowMs: this.nowMs()
        });
    }

    /**
     * The shared-head rows an ordering report moves: each recipient it says the server sent the sequence, as last named
     * on the reported message's track, and that track's room-wide sent position. A report that names a sequence its
     * message does not hold moves nothing, and a pair that shares no head has no other carrier to tell.
     */
    async readReportTrackPositions(
        session: ALAdmissionReadSession,
        report: ALOrderingReportPayload,
        stored: ALStoredOutboundMessage | undefined
    ): Promise<ALOutboundReportTrackPositions | undefined> {
        const trackKey = stored?.orderingTrackKey ?? null;
        if (!this.sharesOrderingHead || trackKey === null || stored?.orderingSeq !== report.seq) {
            return undefined;
        }
        const recipientPeerIds = toALOrderingReportReachedPeerIds(report);
        const [roomFloor, positions] = await Promise.all([
            this.readRoomSentFloor(session, trackKey),
            this.readTrackPositions(session, this.orderingHeadNamespace, trackKey, recipientPeerIds)
        ]);
        const priorSeqByRecipient = Object.fromEntries(
            recipientPeerIds.map((recipientPeerId, index) => [recipientPeerId, positions[index]?.seq ?? 0])
        );
        return { positions: { trackKey, seq: report.seq, priorSeqByRecipient }, roomFloor };
    }

    /** The track's sequences whose ordering report is pending and whose message has not expired, ascending. */
    async readPendingReportSeqs(session: ALAdmissionReadSession, trackKey: string): Promise<readonly number[]> {
        if (!this.sharesOrderingHead) {
            return [];
        }
        const floor = await this.readRoomSentFloor(session, trackKey);
        return toALOutboundLivePendingReportSeqs(floor, this.nowMs()).map((pending) => pending.seq);
    }

    private async readRoomSentFloor(
        session: ALAdmissionReadSession,
        trackKey: string
    ): Promise<ALOutboundRoomSentFloorRow | undefined> {
        return await this.readValue(
            session,
            toALOutboundRoomSentFloorKey(this.orderingHeadNamespace, trackKey),
            decodeALOutboundRoomSentFloorRow
        );
    }

    /** Each recipient's sent-position row in one namespace, in `recipientPeerIds` order. */
    private async readTrackPositions(
        session: ALAdmissionReadSession,
        namespace: string,
        trackKey: string,
        recipientPeerIds: readonly string[]
    ): Promise<readonly (ALOutboundTrackPositionRow | undefined)[]> {
        return await Promise.all(
            recipientPeerIds.map((recipientPeerId) =>
                this.readValue(
                    session,
                    toALOutboundSentPositionKey(namespace, trackKey, recipientPeerId),
                    decodeALOutboundTrackPositionRow
                )
            )
        );
    }

    /** Without a known origin there is no receipt row to address; the ACKs are keyed by the message alone. */
    private async readControlTracking(
        session: ALAdmissionReadSession,
        msgId: string,
        originPeerId: string | undefined
    ): Promise<Pick<ALOutboundRepairReadDto<never>, 'pendingAck' | 'acks'>> {
        const [pendingAck, acks] = await Promise.all([
            originPeerId === undefined ? undefined : this.readPendingAck(session, { originPeerId, msgId }),
            this.readAcks(session, msgId)
        ]);
        return { pendingAck, acks };
    }

    /** The repair attempts each requester has spent on the message: only a dispatch charges them. */
    private async readRepairAttempt(
        session: ALAdmissionReadSession,
        msgId: string
    ): Promise<ALOutboundRepairAttemptSnapshot | undefined> {
        return await this.readValue(
            session,
            toALOutboundRepairAttemptKey(this.namespace, msgId),
            (value) => decodeALOutboundRepairAttempt(value, msgId)
        );
    }

    /** The message one sequence's index row names. */
    async readOrderingMessageId(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<string | undefined> {
        return await this.readValue(
            session,
            toALOutboundOrderingMessageKey(this.namespace, trackKey, seq),
            decodeALAdmissionString
        );
    }

    private async readValue<V>(
        session: ALAdmissionReadSession,
        key: string,
        decode: ALAdmissionDecoder<V>
    ): Promise<V | undefined> {
        this.readOperationCount += 1;
        return await session.read(key, decode);
    }

    private async readQueueItem(
        session: ALAdmissionReadSession,
        key: Key
    ): Promise<ResourceEntry | undefined> {
        this.readOperationCount += 1;
        return await session.readWork(key);
    }

    /**
     * The supersedence fence an admission commits under: the track and the verdict it yields for this message, read
     * once its sequence is minted, since the verdict compares sequences and the record names what it supersedes.
     */
    private async readSupersedenceFence(
        input: ALOutboundAdmissionFenceReadInput<TPrepared>
    ): Promise<Pick<ALOutboundMessageReadDto<TPrepared>, 'supersedence' | 'supersedenceAcceptance'>> {
        const { session, outgoing, plan, nowMs } = input;
        const supersedenceInput = toALOutboundSupersedenceInput(plan.msg, plan);
        const supersedence = await this.readSupersedenceState(session, {
            senderId: outgoing.msg.id.senderId,
            key: supersedenceInput?.key,
            msgId: outgoing.msg.id.msgId,
            replacesMsgId: supersedenceInput?.replacesMsgId
        });
        return {
            supersedence,
            supersedenceAcceptance: supersedenceInput
                ? acceptALSupersedenceObservation({
                    supersedence: supersedenceInput,
                    latest: supersedence.latest,
                    replacement: supersedence.replacement,
                    nowMs,
                    trackTtlMs: this.supersedenceTrackTtlMs
                })
                : undefined
        };
    }

    /** Whether a send of the attempt is already a work row; the one commit that wrote one wrote them all. */
    private async readRepairAttemptCommitted(
        session: ALAdmissionReadSession,
        attempt: ALOutboundSendAttemptIdentity,
        plan: ALOutboundDispatchPlan<TPrepared>
    ): Promise<boolean> {
        const sendEffectIds = toALOutboundAttemptSendEffectIds({
            ...attempt,
            msgId: plan.msg.id.msgId,
            preparedMessages: plan.preparedMessages
        });
        const rows = await Promise.all(
            sendEffectIds.map((effectId) => this.readQueueItem(session, toALOutboundWorkKey(this.namespace, effectId)))
        );
        return rows.some((row) => row !== undefined);
    }

    private assertSentMessageScope(msgId: string, stored: ALStoredOutboundMessage | undefined): void {
        if (stored !== undefined && stored.reference.scope !== this.canonicalScope) {
            throw new ALAdmissionCorruptionError(
                toALOutboundSentMessageKey(this.namespace, msgId),
                new TypeError('Sent message belongs to another local scope')
            );
        }
    }

    private async readCanonicalSentMessage(
        session: ALAdmissionReadSession,
        msgId: string,
        stored: ALStoredOutboundMessage | undefined
    ): Promise<ALOutboundSentMessageSnapshot | undefined> {
        if (!stored || stored.reference.expiresAtMs <= this.nowMs()) {
            return undefined;
        }
        this.assertSentMessageScope(msgId, stored);
        const [canonical, identity] = await Promise.all([
            this.readQueueItem(session, stored.reference.key),
            this.readQueueItem(session, toALOutboundIdentityKey(stored.reference.key))
        ]);
        // R = D: an awaited getter may already have evicted a fact at expiry, on this clock or on the store's.
        if (
            stored.reference.expiresAtMs <= this.nowMs() ||
            ((canonical === undefined || identity === undefined) &&
                await readALOutboundReferenceExpiredInStore(this.backend.workQueue, stored.reference))
        ) {
            return undefined;
        }
        const msg = decodeALOutboundCanonicalMessage(stored.reference, canonical, identity);
        return this.toLiveSentSnapshot(stored, msg, this.nowMs());
    }

    private toLiveSentSnapshot(
        stored: ALStoredOutboundMessage,
        message: ALMessage,
        observedAtMs: number
    ): ALOutboundSentMessageSnapshot | undefined {
        return stored.reference.expiresAtMs > observedAtMs
            ? {
                msgId: stored.msgId,
                msg: message,
                outboxKey: stored.reference.key,
                supersedenceKey: stored.supersedenceKey ?? null
            }
            : undefined;
    }
}

function toALOutboundSupersedenceInput<TPrepared>(
    msg: ALMessage,
    plan: ALOutboundDispatchPlan<TPrepared>
): ALSupersedenceInput | undefined {
    const tracking = plan.supersedenceTracking;
    return tracking?.enabled && tracking.key
        ? {
            key: tracking.key,
            msgId: msg.id.msgId,
            replacesMsgId: tracking.replacesMsgId,
            seq: msg.ordering?.seq,
            ts: msg.audit?.createdTs ?? msg.id.ts
        }
        : undefined;
}
