import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    EDGE_DELIVERY_CONFIRMATION_TYPE_IDS,
    EDGE_DELIVERY_COPY_TYPE_IDS,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialEdgeDelivery,
    type EdgeTrialRefusedCopy
} from '../edge-trial-contract.ts';
import type { EdgeDeliveryProduct, EdgeProductCopy } from './way-product.ts';

/** A copy after the message's first. */
export interface ObservedEdgeResend {
    readonly atMs: number;
    readonly msgId: string;
    readonly recipients: readonly string[];
    readonly departuresBefore: number;
}

interface ObservedEnd {
    readonly firstAtMs: number;
    readonly lastAtMs: number;
}

const TAKEN_VERDICTS: readonly string[] = ['admitted', 'duplicate', 'pending'];

/**
 * Notes what edge delivery does inside and tells nobody: a copy refused, one that goes again, a send left to today's way,
 * and an end that moved. Each of its own methods is called as before, and what it answers is passed on unchanged.
 */
export class ObservedEdgeDelivery {
    readonly resends: ObservedEdgeResend[] = [];
    /** Copies that the carrier refused, by its verdict. */
    readonly refusals: Record<string, number> = {};
    readonly confirmationRefusals: Record<string, number> = {};
    private readonly todaysWayMsgIds: string[] = [];
    private readonly refusedCopies: EdgeTrialRefusedCopy[] = [];
    private readonly copyNameByFrame = new Map<string, string>();
    private readonly verdictByCopyName = new Map<string, string>();
    private readonly refusedCopyNames = new Set<string>();
    private readonly departures = new Map<string, number>();
    private readonly endByMessage = new Map<string, ObservedEnd>();

    constructor(product: EdgeDeliveryProduct) {
        checkTypeIds(product);
        this.observeSends(product.delivery.prototype);
        this.observeLedger(product.senderLedger.prototype);
        this.observeCarrier(product.carrier.prototype);
    }

    readRecord(): EdgeTrialEdgeDelivery {
        return {
            todaysWayMsgIds: this.todaysWayMsgIds,
            refusedCopies: this.refusedCopies,
            movedEnds: [...this.endByMessage]
                .map(([msgId, { firstAtMs, lastAtMs }]) => ({ msgId, byMs: lastAtMs - firstAtMs }))
                .filter(({ byMs }) => byMs > 0)
        };
    }

    private observeSends(prototype: EdgeDeliveryProduct['delivery']['prototype']): void {
        const { admitSend, toFrame } = prototype;
        const noteTodaysWay = (msgId: string) => this.todaysWayMsgIds.push(msgId);
        const noteCopy = (copy: EdgeProductCopy, frameId: string) => this.noteCopy(copy, frameId);
        prototype.admitSend = function (message, carrierGap) {
            const admission = admitSend.call(this, message, carrierGap);
            void admission.then((result) => {
                if (result === undefined && message.payload.typeId === EDGE_TRIAL_DATA_TYPE_ID) {
                    noteTodaysWay(message.id.msgId);
                }
            }, () => undefined);
            return admission;
        };
        prototype.toFrame = function (copy) {
            const frame = toFrame.call(this, copy);
            noteCopy(copy, frame.id.msgId);
            return frame;
        };
    }

    private noteCopy({ msgId, number, recipients }: EdgeProductCopy, frameId: string): void {
        this.copyNameByFrame.set(frameId, toCopyName(msgId, number));
        if (number > 1) {
            const departuresBefore = this.departures.get(msgId) ?? 0;
            this.resends.push({ atMs: Date.now(), msgId, recipients, departuresBefore });
        }
    }

    private observeLedger(prototype: EdgeDeliveryProduct['senderLedger']['prototype']): void {
        const { acceptRefusal, acceptDeparture, takeDueWork } = prototype;
        const noteRefusal = (msgId: string, number: number) => this.noteRefusal(msgId, number);
        const noteDeparture = (msgId: string) => this.departures.set(msgId, (this.departures.get(msgId) ?? 0) + 1);
        const noteEnd = (msgId: string, endsAtMs: number | undefined) => this.noteEnd(msgId, endsAtMs);
        prototype.acceptRefusal = function (msgId, copyNumber, nowMs) {
            if (this.readReceipt(msgId) !== undefined) {
                noteRefusal(msgId, copyNumber);
            }
            acceptRefusal.call(this, msgId, copyNumber, nowMs);
        };
        prototype.acceptDeparture = function (copy, nowMs) {
            const isFirst = acceptDeparture.call(this, copy, nowMs);
            if (isFirst) {
                noteDeparture(copy.msgId);
                noteEnd(copy.msgId, this.readReceipt(copy.msgId)?.endsAtMs);
            }
            return isFirst;
        };
        prototype.takeDueWork = function (readRoomSessionIds, nowMs) {
            const work = takeDueWork.call(this, readRoomSessionIds, nowMs);
            work.dueMsgIds.forEach((msgId) => noteEnd(msgId, this.readReceipt(msgId)?.endsAtMs));
            return work;
        };
    }

    /** Each next hop may refuse the copy, which the ledger takes as one refusal. */
    private noteRefusal(msgId: string, number: number): void {
        const name = toCopyName(msgId, number);
        if (!this.refusedCopyNames.has(name)) {
            this.refusedCopyNames.add(name);
            const reason = this.verdictByCopyName.get(name) ?? 'given-up';
            this.refusedCopies.push({ atMs: Date.now(), msgId, number, reason });
        }
    }

    private noteEnd(msgId: string, endsAtMs: number | undefined): void {
        if (endsAtMs !== undefined) {
            const firstAtMs = this.endByMessage.get(msgId)?.firstAtMs ?? endsAtMs;
            this.endByMessage.set(msgId, { firstAtMs, lastAtMs: endsAtMs });
        }
    }

    private observeCarrier(prototype: EdgeDeliveryProduct['carrier']['prototype']): void {
        const { enqueueLegIfAbsent, enqueueUncharged } = prototype;
        // The note is taken before the product acts on the answer, since it asks first.
        const withNote = (message: ALMessage, answering: Promise<ALOutboundEnqueueResult>) => {
            void answering.then((result) => this.noteVerdict(message, result), () => undefined);
            return answering;
        };
        prototype.enqueueLegIfAbsent = function (message, carrierGap) {
            return withNote(message, enqueueLegIfAbsent.call(this, message, carrierGap));
        };
        prototype.enqueueUncharged = function (message) {
            return withNote(message, enqueueUncharged.call(this, message));
        };
    }

    private noteVerdict({ id, payload }: ALMessage, { verdict }: ALOutboundEnqueueResult): void {
        if (TAKEN_VERDICTS.includes(verdict.kind)) {
            return;
        }
        const reason = JSON.stringify({
            kind: verdict.kind,
            ...('reason' in verdict && { reason: verdict.reason })
        });
        const copyName = this.copyNameByFrame.get(id.msgId);
        if (copyName !== undefined) {
            this.verdictByCopyName.set(copyName, reason);
            this.refusals[reason] = (this.refusals[reason] ?? 0) + 1;
        }
        else if (EDGE_DELIVERY_CONFIRMATION_TYPE_IDS.includes(payload.typeId)) {
            this.confirmationRefusals[reason] = (this.confirmationRefusals[reason] ?? 0) + 1;
        }
    }
}

/** The frames are counted by type, so a product that renamed them would seem to send none. */
function checkTypeIds({ copyTypeIds, confirmationTypeIds }: EdgeDeliveryProduct): void {
    if (
        copyTypeIds.join() !== EDGE_DELIVERY_COPY_TYPE_IDS.join() ||
        confirmationTypeIds.join() !== EDGE_DELIVERY_CONFIRMATION_TYPE_IDS.join()
    ) {
        throw new Error(`The product's frames are ${[...copyTypeIds, ...confirmationTypeIds].join(', ')}`);
    }
}

function toCopyName(msgId: string, number: number): string {
    return `${msgId}#${number}`;
}
