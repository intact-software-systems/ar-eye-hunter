import {
    readALTargetGroupRef,
    toALGroupTargetKey,
    type ALMessage,
    type ALTargets
} from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import {
    isALEdgeCopy,
    isALEdgeDeliveryFrame,
    isALEdgeEveryWayCopy
} from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { newALMessageId } from '../../al-contracts/message-id/al-message-id.ts';
import type { GroupRef } from '../../api/group-types.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import { toError } from '../../resilience/to-error.ts';
import type { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlementSink } from '../delivery/al-delivery-lifecycle.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundEnqueueResult,
    type ALOutboundRuntimeDiagnosticsSink
} from '../outbound/al-outbound-message-runtime.ts';
import type { EdgeConfirmationJoin } from './edge-confirmation-join.ts';
import type { EdgeCopyOutcomes } from './edge-copy-outcomes.ts';
import {
    decodeEdgeCopiedMessage,
    decodeEdgeCopyHead,
    decodeEdgeStatements,
    toEdgeConfirmationMessages,
    toEdgeCopyMessage
} from './edge-delivery-frames.ts';
import type { EdgeDeliveryPolicy } from './edge-delivery-policy.ts';
import { EdgeReceiverLedger } from './edge-receiver-ledger.ts';
import type { EdgeSavedSend, EdgeSavedSends } from './edge-saved-sends.ts';
import { EdgeSenderLedger } from './edge-sender-ledger.ts';
import type { EdgeOwnSend } from './to-edge-own-send.ts';

const ENGINE_TASK_ID = 'edge-delivery';

/** As long as a sender waits for its receipts by default; one that waits longer sends again and gets another. */
const CONFIRMATION_LIFETIME_MS = 8_000;

/** How long a page that is about to go holds no confirmation: what still reaches it is confirmed at once. */
const GOING_LASTS_MS = 250;

export namespace EdgeDelivery {
    /** The RTC carrier, as far as edge delivery needs it. */
    export interface Carrier {
        /** Undefined when the two ends of the message cannot own its delivery. */
        readEdgeSend(message: ALMessage): EdgeOwnSend | undefined;
        /** Admits a first copy as the carrier admits any own send. */
        enqueueLegIfAbsent(copy: ALMessage, carrierGap: 'hold' | 'hand-over'): Promise<ALOutboundEnqueueResult>;
        /** Admits a frame that an earlier send or an arrival caused, which spends no send quota. */
        enqueueUncharged(frame: ALMessage): Promise<ALOutboundEnqueueResult>;
        cancel(frameId: string, traceId: string): void;
        /** Undefined while the page does not know who is in the room. */
        readRoomSessionIds(message: ALMessage): ReadonlySet<string> | undefined;
    }

    export interface Dependencies {
        readonly selfSessionId: string;
        /** Whether this page's own sends go this way; it receives this way in any case. */
        readonly sends: boolean;
        readonly policy: EdgeDeliveryPolicy;
        readonly carrier: Carrier;
        /** Where the carrier holds confirmations for one neighbour; undefined when it joins none. */
        readonly confirmationJoin: Pick<EdgeConfirmationJoin, 'flush'> | undefined;
        /** What the carrier says of each frame; built before the carrier, which reports to it. */
        readonly outcomes: EdgeCopyOutcomes;
        readonly settlements: ALDeliverySettlementSink;
        readonly savedSends: Pick<EdgeSavedSends, 'isOwned' | 'save' | 'remove' | 'onRestoredDo'>;
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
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
    private readonly refusals: { unsubscribe(): void; };
    private disposed = false;

    constructor(dependencies: EdgeDelivery.Dependencies) {
        const { policy, newStreamId, random, queueEngine, outcomes } = dependencies;
        this.dependencies = dependencies;
        this.sender = new EdgeSenderLedger({
            policy: policy.sender,
            newStreamId,
            newFrameId: () => newALMessageId(dependencies.selfSessionId)
        });
        this.receiver = new EdgeReceiverLedger({ policy: policy.receiver, random });
        this.refusals = outcomes.refusals.subscribe(({ msgId, number }) => {
            this.sender.acceptRefusal(msgId, number, dependencies.nowMs());
            this.wakeAtEarliestDue();
        });
        queueEngine.includeOnTimeTask(ENGINE_TASK_ID, async () => this.runDueWork());
    }

    dispose(): void {
        this.disposed = true;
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
        const send = this.dependencies.sends ? this.dependencies.carrier.readEdgeSend(original) : undefined;
        if (send === undefined || !isPayloadWithRoomForStamp(send.message)) {
            return undefined;
        }
        const { message, receiptWaitMs, isSaved } = send;
        if (this.sender.isKnown(message.id.msgId)) {
            return { verdict: { kind: 'duplicate' }, message, entries: [], trackedReceiptAlgo: 'receiver' };
        }
        const opened = this.sender.openSend({
            ...toLedgerSend(message),
            streamKey: toStreamKey(original.targets),
            endAfterMs: receiptWaitMs,
            hasFallback: carrierGap === 'hand-over',
            isSaved
        }, this.dependencies.nowMs());
        if (opened.left) {
            return toCapacityRefusal(original, opened.left);
        }
        const copy = opened.right!;
        this.wakeAtEarliestDue();
        const result = await this.dependencies.carrier.enqueueLegIfAbsent(this.toFrame(copy), carrierGap);
        const durable = isSaved && this.dependencies.savedSends.isOwned();
        if (isCarrierOwned(result.verdict)) {
            this.acceptAdmission(copy.msgId);
            const verdict = result.verdict.kind === 'admitted' ? { ...result.verdict, durable } : result.verdict;
            return { ...result, verdict, message, trackedReceiptAlgo: 'receiver' };
        }
        if (carrierGap === 'hold' && isWorthAnotherTry(result.verdict)) {
            this.sender.acceptRefusal(copy.msgId, copy.number, this.dependencies.nowMs());
            this.acceptAdmission(copy.msgId);
            return {
                verdict: { kind: 'admitted', durable, queuedAttempts: 1 },
                message,
                entries: [],
                trackedReceiptAlgo: 'receiver',
                hopAcceptance: result.hopAcceptance
            };
        }
        this.sender.withdrawSend(copy.msgId);
        return { ...result, message: original, trackedReceiptAlgo: 'none' };
    }

    private acceptAdmission(msgId: string): void {
        this.sender.acceptAdmission(msgId);
        this.saveOpenSend(msgId);
        this.wakeAtEarliestDue();
    }

    /**
     * Goes on with the saved sends of the page before this one, whether or not this page's own go this way, once it owns
     * the session's work. `watch` first hears of those with a fallback carrier, so that none ends before it is watched.
     */
    async resumeSavedSends(watch: (resumed: readonly ALMessage[]) => void): Promise<void> {
        await this.dependencies.savedSends.onRestoredDo(({ sends, refused }) => {
            if (this.disposed) {
                return;
            }
            const atMs = this.dependencies.nowMs();
            for (const { key, message } of refused) {
                writeALOutboundRuntimeDiagnostic(this.dependencies.diagnostics, {
                    kind: 'resumed-send-refused',
                    key,
                    reason: message,
                    atMs
                });
            }
            watch(sends.filter((send) => send.hasFallback && !this.isKnown(send)).map(({ message }) => message));
            // The page may have handed one over just now, which the connection before this one had begun.
            sends.filter((send) => !this.isKnown(send)).forEach((send) => this.resumeSend(send, atMs));
            this.wakeAtEarliestDue();
        });
    }

    private isKnown({ message }: EdgeSavedSend): boolean {
        return this.sender.isKnown(message.id.msgId);
    }

    /**
     * While somebody is missing, a page saves the send with every copy, which go at most the longest wait apart. So what
     * passed beyond that since it was saved is time without a page, and does not count, as it does not for today's receipts.
     */
    private resumeSend({ message, confirmed, hasFallback, endsAtMs, savedAtMs }: EdgeSavedSend, nowMs: number): void {
        const { maxMs } = this.dependencies.policy.sender.resendWait;
        this.sendCopy(this.sender.resumeSend(
            {
                ...toLedgerSend(message),
                streamKey: toStreamKey(message.targets),
                endAfterMs: endsAtMs - Math.min(nowMs, savedAtMs + maxMs),
                hasFallback,
                isSaved: true
            },
            confirmed,
            nowMs
        ));
        this.saveOpenSend(message.id.msgId);
    }

    private removeSavedSend({ msgId, isSaved }: EdgeSenderLedger.Receipt<ALMessage>): void {
        if (isSaved) {
            this.dependencies.savedSends.remove(msgId);
        }
    }

    /** Replaces the row of a send that is saved and open; the row of any other stays as it is. */
    private saveOpenSend(msgId: string): void {
        const receipt = this.sender.readReceipt(msgId);
        if (receipt?.isSaved) {
            const { message, confirmed, hasFallback, endsAtMs } = receipt;
            this.dependencies.savedSends.save({
                message,
                confirmed,
                hasFallback,
                endsAtMs,
                savedAtMs: this.dependencies.nowMs()
            });
        }
    }

    /**
     * Says what this page has, and passes on what it holds of others, without a timer: a page that goes may run none again.
     * Undefined when no confirmation is held or on its way, else settles once each was handed to its channel or given up.
     */
    flushConfirmations(): Promise<void> | undefined {
        const { confirmationJoin, outcomes, nowMs } = this.dependencies;
        const atMs = nowMs();
        const holdsFromMs = atMs + GOING_LASTS_MS;
        const passedOn = confirmationJoin?.flush(holdsFromMs);
        this.receiver.takeHeldConfirmations(atMs, holdsFromMs)
            .forEach((confirmation) => this.sendConfirmation(confirmation, atMs));
        const own = outcomes.confirmations.waitForEnd();
        return passedOn === undefined ? own : Promise.all([passedOn, own]).then(() => undefined);
    }

    /** Ends an own send that the page cancelled or handed to another carrier, also one that it did not offer yet. */
    closeSend(msgId: string): void {
        const receipt = this.sender.readReceipt(msgId);
        if (receipt !== undefined) {
            this.cancelFrames(receipt.message, receipt.openFrameIds);
        }
        this.sender.closeSend(msgId);
        this.dependencies.savedSends.remove(msgId);
    }

    /** Takes a frame that the page's ingress admitted for itself. Any other message is not this ledger's. */
    acceptFrame(frame: ALMessage): void {
        if (!isALEdgeDeliveryFrame(frame) || !isNamed(frame, this.dependencies.selfSessionId)) {
            return;
        }
        if (isALEdgeCopy(frame)) {
            this.acceptCopy(frame);
        }
        else {
            this.acceptConfirmation(frame);
        }
        // A first confirmation waits for no round of the engine, as the page may close right after the arrival. A page with
        // more than one open link still holds it to the next mark of the join.
        this.runDueWork();
    }

    /** The type of the message in a copy, or undefined for any other frame and for a copy that no page makes. */
    readCopiedTypeId(frame: ALMessage): string | undefined {
        return isALEdgeCopy(frame) ? decodeEdgeCopyHead(frame)?.typeId : undefined;
    }

    /** The message in a copy; undefined as for its type. */
    readCopiedMessage(frame: ALMessage): ALMessage | undefined {
        return isALEdgeCopy(frame) ? decodeEdgeCopiedMessage(frame) : undefined;
    }

    private acceptCopy(frame: ALMessage): void {
        const stamp = decodeEdgeCopyHead(frame)?.stamp;
        const groupRef = readALTargetGroupRef(frame);
        if (stamp === undefined || groupRef === undefined) {
            return;
        }
        const roomKey = toALGroupTargetKey(groupRef);
        this.roomRefs.set(roomKey, groupRef);
        const takesEveryWay = isALEdgeEveryWayCopy(frame);
        this.receiver.acceptCopy(
            { ...stamp, roomKey, senderId: frame.id.senderId, takesEveryWay },
            this.dependencies.nowMs()
        );
    }

    private acceptConfirmation(frame: ALMessage): void {
        const { selfSessionId, nowMs } = this.dependencies;
        for (const statement of decodeEdgeStatements(frame, selfSessionId)) {
            const receipts = this.sender.acceptStatement(frame.id.senderId, statement, nowMs());
            receipts.forEach((receipt) => {
                this.settleReceipt(receipt);
                if (receipt.missing.length > 0) {
                    this.saveOpenSend(receipt.msgId);
                }
                else {
                    this.removeSavedSend(receipt);
                }
            });
        }
    }

    private runDueWork(): void {
        const { carrier, nowMs } = this.dependencies;
        const atMs = nowMs();
        const { copies, unconfirmed, expired } = this.sender.takeDueWork(
            (message) => carrier.readRoomSessionIds(message),
            atMs
        );
        for (const copy of copies) {
            this.cancelFrames(copy.message, copy.replacedFrameIds);
            this.sendCopy(copy);
            this.saveOpenSend(copy.msgId);
        }
        unconfirmed.forEach((receipt) => this.settleUnconfirmed(receipt));
        expired.forEach((receipt) => this.removeSavedSend(receipt));
        this.receiver.takeDueConfirmations(atMs).forEach((confirmation) => this.sendConfirmation(confirmation, atMs));
        this.wakeAtEarliestDue();
    }

    private sendConfirmation(
        { roomKey, statements, takesOtherWay }: EdgeReceiverLedger.Confirmation,
        atMs: number
    ): void {
        const { selfSessionId, outcomes } = this.dependencies;
        const frames = toEdgeConfirmationMessages({
            selfSessionId,
            groupRef: this.roomRefs.get(roomKey)!,
            statements,
            takesOtherWay,
            nowMs: atMs,
            expiresAtMs: atMs + CONFIRMATION_LIFETIME_MS
        });
        for (const frame of frames) {
            outcomes.followConfirmation(frame.id.msgId);
            // A refused one is lost, and asked for by a resend.
            this.sendFrame(frame, (verdict) => outcomes.confirmations.acceptVerdict(frame.id.msgId, verdict));
        }
    }

    private sendCopy(copy: EdgeSenderLedger.Copy<ALMessage>): void {
        this.sendFrame(this.toFrame(copy), (verdict) => {
            if (!isCarrierOwned(verdict)) {
                this.sender.acceptRefusal(copy.msgId, copy.number, this.dependencies.nowMs());
                this.wakeAtEarliestDue();
            }
        });
    }

    private sendFrame(frame: ALMessage, acceptVerdict: (verdict: ALDeliveryAdmissionVerdict) => void): void {
        void this.dependencies.carrier.enqueueUncharged(frame).then(({ verdict }) => acceptVerdict(verdict))
            .catch((error) => console.error('Error sending an edge delivery frame', toError(error)));
    }

    /** The carrier may hold a frame for a channel that is not open, and would send it once the channel is. */
    private cancelFrames({ id: { traceId } }: ALMessage, frameIds: readonly string[]): void {
        frameIds.forEach((frameId) => this.dependencies.carrier.cancel(frameId, traceId));
    }

    private toFrame(copy: EdgeSenderLedger.Copy<ALMessage>): ALMessage {
        const frame = toEdgeCopyMessage({ message: copy.message, copy });
        this.dependencies.outcomes.followCopy(frame.id.msgId, { msgId: copy.msgId, number: copy.number });
        return frame;
    }

    /** The time over RTC is over: a fallback carrier takes the message over, or the send has failed. */
    private settleUnconfirmed(receipt: EdgeSenderLedger.Receipt<ALMessage>): void {
        const { settlements, nowMs } = this.dependencies;
        const { message, confirmed, missing } = receipt;
        if (receipt.hasFallback) {
            this.cancelFrames(message, receipt.openFrameIds);
        }
        else {
            this.removeSavedSend(receipt);
        }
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
            detail: `${missing.length} of ${confirmed.length + missing.length} recipients did not confirm in time`
        });
    }

    private settleReceipt(receipt: EdgeSenderLedger.Receipt<ALMessage>): void {
        const { message, confirmed, missing } = receipt;
        this.dependencies.settlements({
            kind: 'acknowledgement',
            msgId: message.id.msgId,
            traceId: message.id.traceId,
            carrier: 'rtc',
            atMs: this.dependencies.nowMs(),
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: [...confirmed, ...missing],
            confirmedRecipientPeerIds: confirmed,
            unconfirmedRecipientPeerIds: missing,
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: missing.length === 0
        });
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

function toLedgerSend(
    message: ALMessage
): Pick<EdgeSenderLedger.Send<ALMessage>, 'msgId' | 'message' | 'audience' | 'byteLength' | 'expiresAtMs'> {
    return {
        msgId: message.id.msgId,
        message,
        audience: resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds ?? [],
        byteLength: computeUtf8ByteLength(message.payload.resource),
        expiresAtMs: message.constraints?.expiresAtMs ?? Infinity
    };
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

/** No way just now. A spent send quota, or a full channel that the message may not wait for, is the application's to hear of. */
function isWorthAnotherTry(verdict: ALDeliveryAdmissionVerdict): boolean {
    return verdict.kind === 'deferred' || (verdict.kind === 'unroutable' && verdict.reason !== 'rate-limited');
}
