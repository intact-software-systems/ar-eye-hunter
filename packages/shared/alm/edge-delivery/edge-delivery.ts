import {
    readALTargetGroupRef,
    toALGroupTargetKey,
    type ALMessage,
    type ALTargets
} from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID,
    isALEdgeDeliveryFrame
} from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type { GroupRef } from '../../api/group-types.ts';
import { AtMostOnceRuns } from '../../cache/at-most-once-runs.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import { toError } from '../../resilience/to-error.ts';
import type { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlementSink } from '../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '../outbound/al-outbound-message-runtime.ts';
import type { EdgeCopyOutcomes } from './edge-copy-outcomes.ts';
import {
    decodeEdgeCopy,
    decodeEdgeStatements,
    toEdgeConfirmationMessage,
    toEdgeCopyMessage,
    type EdgeDecodedCopy
} from './edge-delivery-frames.ts';
import type { EdgeDeliveryPolicy } from './edge-delivery-policy.ts';
import { EdgeReceiverLedger } from './edge-receiver-ledger.ts';
import { EdgeSenderLedger } from './edge-sender-ledger.ts';

const ENGINE_TASK_ID = 'edge-delivery';
/** As many messages as a tab remembers handing to its application. */
const MAX_DELIVERED_MESSAGES = 4_096;

export namespace EdgeDelivery {
    /** The RTC carrier, as far as edge delivery needs it. */
    export interface Carrier {
        /** The own room send with its frozen audience, or undefined when its two ends cannot own the delivery. */
        readEdgeSend(message: ALMessage): ALMessage | undefined;
        /** Admits a first copy as the carrier admits any own send. */
        enqueueLegIfAbsent(copy: ALMessage, carrierGap: 'hold' | 'hand-over'): Promise<ALOutboundEnqueueResult>;
        /** Admits a frame that an earlier send or an arrival caused, which spends no send quota. */
        enqueueUncharged(frame: ALMessage): Promise<ALOutboundEnqueueResult>;
        cancel(frameId: string, traceId: string): void;
        isInRoom(message: ALMessage, sessionId: string): boolean;
    }

    export interface Dependencies {
        readonly selfSessionId: string;
        /** Whether this page's own sends go this way; it receives this way in any case. */
        readonly sends: boolean;
        readonly policy: EdgeDeliveryPolicy;
        readonly carrier: Carrier;
        /** What the carrier says of each frame; built before the carrier, which reports to it. */
        readonly outcomes: EdgeCopyOutcomes;
        readonly settlements: ALDeliverySettlementSink;
        readonly queueEngine: InboxOutboxEngine;
        /** The epoch-millisecond integer clock that `queueEngine` schedules by. */
        readonly nowMs: () => number;
        readonly random: () => number;
        readonly newStreamId: () => string;
    }
}

/**
 * Delivery of receipted room sends that its two ends own. The sender's ledger says who still owes a confirmation and sends
 * again to them alone; the receiver's says what the page has. A relay forwards the frames and keeps nothing of them. Both
 * ledgers are one task on the page's shared engine, with no timer and no queue row of their own.
 */
export class EdgeDelivery {
    private readonly dependencies: EdgeDelivery.Dependencies;
    private readonly sender: EdgeSenderLedger<ALMessage>;
    private readonly receiver: EdgeReceiverLedger;
    /** The rooms this page confirms in, by the key its ledger knows them by. */
    private readonly roomRefs = new Map<string, GroupRef>();
    private readonly lastFrameIds = new Map<string, string>();
    private readonly delivered = new AtMostOnceRuns<string>({ maxKeys: MAX_DELIVERED_MESSAGES });
    private readonly refusals: { unsubscribe(): void; };

    constructor(dependencies: EdgeDelivery.Dependencies) {
        const { policy, newStreamId, random, queueEngine, outcomes } = dependencies;
        this.dependencies = dependencies;
        this.sender = new EdgeSenderLedger({ policy: policy.sender, newStreamId });
        this.receiver = new EdgeReceiverLedger({ policy: policy.receiver, random });
        this.refusals = outcomes.refusals.subscribe(({ msgId, number }) => {
            this.sender.acceptRefusal(msgId, number, dependencies.nowMs());
            this.wakeAtEarliestDue();
        });
        queueEngine.includeTask(ENGINE_TASK_ID, {
            name: ENGINE_TASK_ID,
            maxConcurrency: () => 1,
            isWork: () => (this.getEarliestDueAtMs() ?? Infinity) <= dependencies.nowMs(),
            runnable: async () => this.runDueWork(),
            ongoingTasks: []
        });
    }

    dispose(): void {
        this.refusals.unsubscribe();
        this.dependencies.queueEngine.excludeTask(ENGINE_TASK_ID);
    }

    /**
     * Admits an own room send whose delivery its two ends own, and answers as the carrier would. Undefined for a send that
     * the relays account for. Without a fallback carrier a first copy that finds no way is this ledger's to send again.
     */
    async admitSend(
        original: ALMessage,
        carrierGap: 'hold' | 'hand-over'
    ): Promise<ALOutboundEnqueueResult | undefined> {
        const message = this.dependencies.sends ? this.dependencies.carrier.readEdgeSend(original) : undefined;
        if (message === undefined || !isPayloadWithRoomForStamp(message)) {
            return undefined;
        }
        const opened = this.sender.openSend({
            msgId: message.id.msgId,
            message,
            streamKey: toStreamKey(original.targets),
            audience: resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds ?? [],
            byteLength: computeUtf8ByteLength(message.payload.resource),
            expiresAtMs: message.constraints?.expiresAtMs ?? Infinity
        }, this.dependencies.nowMs());
        if (opened.left) {
            return toCapacityRefusal(original, opened.left);
        }
        const copy = opened.right!;
        this.wakeAtEarliestDue();
        const result = await this.dependencies.carrier.enqueueLegIfAbsent(this.toFrame(copy), carrierGap);
        if (isCarrierOwned(result.verdict)) {
            return { ...result, message, trackedReceiptAlgo: 'receiver' };
        }
        if (carrierGap === 'hold' && isWorthAnotherTry(result.verdict)) {
            this.sender.acceptRefusal(copy.msgId, copy.number, this.dependencies.nowMs());
            this.wakeAtEarliestDue();
            return {
                verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
                message,
                entries: [],
                trackedReceiptAlgo: 'receiver',
                hopAcceptance: result.hopAcceptance
            };
        }
        this.endSend(copy.msgId);
        return { ...result, message: original, trackedReceiptAlgo: 'none' };
    }

    /** Ends an own send that the page cancelled or handed to another carrier; false for one it does not hold. */
    closeSend(msgId: string): boolean {
        const receipt = this.sender.readReceipt(msgId);
        const frameId = this.lastFrameIds.get(msgId);
        if (receipt !== undefined && frameId !== undefined) {
            this.dependencies.carrier.cancel(frameId, receipt.message.id.traceId);
        }
        return this.endSend(msgId);
    }

    /** Takes a frame that the page's ingress admitted for itself. Any other message is not this ledger's. */
    acceptFrame(frame: ALMessage): void {
        if (!isALEdgeDeliveryFrame(frame) || !isNamed(frame, this.dependencies.selfSessionId)) {
            return;
        }
        if (frame.payload.typeId === AL_EDGE_COPY_TYPE_ID) {
            this.acceptCopy(frame);
        }
        else {
            this.acceptConfirmation(frame);
        }
        // A first confirmation waits for no round of the engine: the page may close right after the arrival.
        this.runDueWork();
    }

    /** The message in a copy, or undefined for any other frame and for a copy that no page makes. */
    readCopiedMessage(frame: ALMessage): ALMessage | undefined {
        return frame.payload.typeId === AL_EDGE_COPY_TYPE_ID ? decodeEdgeCopy(frame)?.message : undefined;
    }

    /** Hands the message on once, however many copies of it came. */
    async deliverOnce(message: ALMessage, deliver: () => Promise<void>): Promise<void> {
        await this.delivered.run(`${message.id.senderId}/${message.id.msgId}`, deliver);
    }

    private acceptCopy(frame: ALMessage): void {
        const copy = decodeEdgeCopy(frame);
        const groupRef = readALTargetGroupRef(frame);
        if (copy === undefined || groupRef === undefined) {
            return;
        }
        const roomKey = toALGroupTargetKey(groupRef);
        this.roomRefs.set(roomKey, groupRef);
        this.receiver.acceptCopy(toReceivedCopy(copy, roomKey), this.dependencies.nowMs());
    }

    private acceptConfirmation(frame: ALMessage): void {
        const { selfSessionId, nowMs } = this.dependencies;
        for (const statement of decodeEdgeStatements(frame, selfSessionId)) {
            const receipts = this.sender.acceptStatement(frame.id.senderId, statement, nowMs());
            receipts.forEach((receipt) => this.settleReceipt(receipt, []));
        }
    }

    private runDueWork(): void {
        const { carrier, nowMs } = this.dependencies;
        const atMs = nowMs();
        const { copies, unconfirmed } = this.sender.takeDueWork(
            (message, recipient) => carrier.isInRoom(message, recipient),
            atMs
        );
        copies.forEach((copy) => this.sendFrame(this.toFrame(copy), copy));
        unconfirmed.forEach((receipt) => this.settleUnconfirmed(receipt));
        this.receiver.takeDueConfirmations(atMs).forEach((confirmation) => this.sendConfirmation(confirmation, atMs));
        this.wakeAtEarliestDue();
    }

    private sendConfirmation({ roomKey, statements }: EdgeReceiverLedger.Confirmation, atMs: number): void {
        const { selfSessionId, outcomes, policy } = this.dependencies;
        const { collectionEntries } = AL_MESSAGE_RESOURCE_LIMITS;
        for (let from = 0; from < statements.length; from += collectionEntries) {
            const frame = toEdgeConfirmationMessage({
                selfSessionId,
                groupRef: this.roomRefs.get(roomKey)!,
                statements: statements.slice(from, from + collectionEntries),
                nowMs: atMs,
                // Its sender has given the message up over this carrier by then.
                expiresAtMs: atMs + policy.sender.endAfterMs
            });
            outcomes.followFrame(frame.id.msgId, 'confirmation');
            this.sendFrame(frame, undefined);
        }
    }

    /** Nobody waits for it: a copy that the carrier refuses goes again, and a lost confirmation is asked for by a resend. */
    private sendFrame(frame: ALMessage, copy: EdgeSenderLedger.Copy<ALMessage> | undefined): void {
        const { carrier, nowMs } = this.dependencies;
        void carrier.enqueueUncharged(frame).then(({ verdict }) => {
            if (copy !== undefined && !isCarrierOwned(verdict)) {
                this.sender.acceptRefusal(copy.msgId, copy.number, nowMs());
                this.wakeAtEarliestDue();
            }
        }).catch((error) => console.error('Error sending an edge delivery frame', toError(error)));
    }

    private toFrame(copy: EdgeSenderLedger.Copy<ALMessage>): ALMessage {
        const frame = toEdgeCopyMessage({ message: copy.message, copy, nowMs: this.dependencies.nowMs() });
        this.dependencies.outcomes.followFrame(frame.id.msgId, { msgId: copy.msgId, number: copy.number });
        this.lastFrameIds.set(copy.msgId, frame.id.msgId);
        return frame;
    }

    /**
     * The time over RTC is over. When all who did not confirm have left the room, everybody who is still in it has the
     * message, and the receipt is complete with the others outside it, as the server's own is (D532). Else the receipt is
     * exhausted, which hands the message to a fallback carrier where there is one.
     */
    private settleUnconfirmed(receipt: EdgeSenderLedger.Receipt<ALMessage>): void {
        const { carrier, settlements, nowMs, policy } = this.dependencies;
        const { message, confirmed, missing } = receipt;
        const left = missing.filter((recipient) => !carrier.isInRoom(message, recipient));
        if (left.length === missing.length) {
            this.settleReceipt({ ...receipt, missing: [] }, left);
            return;
        }
        this.lastFrameIds.delete(receipt.msgId);
        settlements({
            kind: 'receipt-exhausted',
            msgId: message.id.msgId,
            traceId: message.id.traceId,
            carrier: 'rtc',
            atMs: nowMs(),
            mode: 'receiver',
            cause: 'budget',
            confirmedPeerIds: confirmed,
            refusedPeerIds: [],
            unconfirmedPeerIds: missing,
            outsideAudiencePeerIds: [],
            detail: `${missing.length} of ${
                confirmed.length + missing.length
            } recipients did not confirm within ${policy.sender.endAfterMs} ms`
        });
    }

    private settleReceipt(receipt: EdgeSenderLedger.Receipt<ALMessage>, left: readonly string[]): void {
        const { message, confirmed, missing } = receipt;
        if (missing.length === 0) {
            this.lastFrameIds.delete(receipt.msgId);
        }
        this.dependencies.settlements({
            kind: 'acknowledgement',
            msgId: message.id.msgId,
            traceId: message.id.traceId,
            carrier: 'rtc',
            atMs: this.dependencies.nowMs(),
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: [...confirmed, ...missing, ...left],
            confirmedRecipientPeerIds: confirmed,
            unconfirmedRecipientPeerIds: missing,
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: left,
            complete: missing.length === 0
        });
    }

    private endSend(msgId: string): boolean {
        this.lastFrameIds.delete(msgId);
        return this.sender.closeSend(msgId);
    }

    private getEarliestDueAtMs(): number | undefined {
        const earliestMs = Math.min(
            this.sender.getEarliestDueAtMs() ?? Infinity,
            this.receiver.getEarliestDueAtMs() ?? Infinity
        );
        return earliestMs === Infinity ? undefined : earliestMs;
    }

    private wakeAtEarliestDue(): void {
        this.dependencies.queueEngine.wakeAt(ENGINE_TASK_ID, this.getEarliestDueAtMs());
    }
}

/** Sends that name their audience in the same words share a stream; what the page knew of the room when it sent does not matter. */
function toStreamKey(targets: ALTargets | undefined): string {
    if (targets?.mode !== 'multicast' && targets?.mode !== 'broadcast') {
        return '';
    }
    const { minSnapshotVersion: _minimum, rosterVersion: _roster, ...audience } = targets;
    return JSON.stringify(audience);
}

/** A copy carries the message's payload beside its stamp, and both count towards one limit. */
function isPayloadWithRoomForStamp({ payload }: ALMessage): boolean {
    const stampBytes = 1_024;
    return computeUtf8ByteLength(payload.resource) + stampBytes <= AL_MESSAGE_RESOURCE_LIMITS.payloadBytes;
}

function isNamed(frame: ALMessage, sessionId: string): boolean {
    return resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds.includes(sessionId) ?? false;
}

function toReceivedCopy({ stamp, message }: EdgeDecodedCopy, roomKey: string): EdgeReceiverLedger.Copy {
    return { ...stamp, roomKey, senderId: message.id.senderId };
}

function toCapacityRefusal(message: ALMessage, limit: EdgeSenderLedger.Limit): ALOutboundEnqueueResult {
    const detail = `The page waits for the confirmations of as many messages as it may: ${limit}.`;
    return {
        verdict: { kind: 'refused', reason: 'capacity', limit, detail },
        message,
        entries: [],
        reason: detail,
        trackedReceiptAlgo: 'none'
    };
}

function isCarrierOwned({ kind }: ALDeliveryAdmissionVerdict): boolean {
    return kind === 'admitted' || kind === 'duplicate' || kind === 'pending';
}

/** No way just now, or a full channel. A spent send quota is the application's to hear of. */
function isWorthAnotherTry(verdict: ALDeliveryAdmissionVerdict): boolean {
    return verdict.kind === 'deferred' || (verdict.kind === 'unroutable' && verdict.reason !== 'rate-limited') ||
        (verdict.kind === 'refused' && verdict.reason === 'congested');
}
