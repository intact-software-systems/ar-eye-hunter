import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    EDGE_DELIVERY_CONFIRMATION_TYPE_IDS,
    EDGE_DELIVERY_COPY_TYPE_IDS,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialEdgeDelivery,
    type EdgeTrialRefusedCopy,
    type EdgeTrialWithdrawnCopy
} from '../edge-trial-contract.ts';
import { assertMethods } from './assert-methods.ts';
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
    /** First copies that the carrier refused, by its verdict. */
    readonly refusals: Record<string, number> = {};
    readonly confirmationRefusals: Record<string, number> = {};
    private readonly todaysWayMsgIds: string[] = [];
    private readonly refusedCopies: EdgeTrialRefusedCopy[] = [];
    private readonly withdrawnCopies: EdgeTrialWithdrawnCopy[] = [];
    private readonly copyNameByFrame = new Map<string, string>();
    private readonly verdictByCopyName = new Map<string, string>();
    /** Those of which the ledger heard that the carrier does not send them. */
    private readonly endedCopyNames = new Set<string>();
    private readonly cancelledCopyNames = new Set<string>();
    private readonly departedCopyNames = new Set<string>();
    private readonly departures = new Map<string, number>();
    /** Messages of which a copy left and that had not ended. */
    private readonly openMsgIds = new Set<string>();
    private readonly endByMessage = new Map<string, ObservedEnd>();

    constructor(product: EdgeDeliveryProduct) {
        checkTypeIds(product);
        const { delivery, senderLedger, carrier, submission } = product;
        assertMethods('edge delivery', delivery.prototype, ['admitSend', 'toFrame']);
        assertMethods('sender ledger', senderLedger.prototype, [
            'acceptRefusal',
            'acceptDeparture',
            'takeDueWork',
            'readReceipt'
        ]);
        assertMethods('carrier', carrier.prototype, ['enqueueLegIfAbsent', 'enqueueUncharged', 'cancel']);
        assertMethods('submission', submission.prototype, ['submitConfirmationFrame']);
        this.observeSends(delivery.prototype);
        this.observeLedger(senderLedger.prototype);
        this.observeCarrier(carrier.prototype);
    }

    readRecord(): EdgeTrialEdgeDelivery {
        return {
            todaysWayMsgIds: this.todaysWayMsgIds,
            refusedCopies: this.refusedCopies,
            withdrawnCopies: this.withdrawnCopies,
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
        const noteCopyEnd = (msgId: string, number: number) => this.noteCopyEnd(msgId, number);
        const noteDeparture = (msgId: string, number: number) => {
            this.departedCopyNames.add(toCopyName(msgId, number));
            this.departures.set(msgId, (this.departures.get(msgId) ?? 0) + 1);
        };
        const noteEnd = (msgId: string, endsAtMs: number | undefined) => this.noteEnd(msgId, endsAtMs);
        const { openMsgIds } = this;
        prototype.acceptRefusal = function (msgId, copyNumber, nowMs) {
            if (this.readReceipt(msgId) !== undefined) {
                noteCopyEnd(msgId, copyNumber);
            }
            acceptRefusal.call(this, msgId, copyNumber, nowMs);
        };
        prototype.acceptDeparture = function (copy, nowMs) {
            const isFirst = acceptDeparture.call(this, copy, nowMs);
            if (isFirst) {
                noteDeparture(copy.msgId, copy.number);
                openMsgIds.add(copy.msgId);
                noteEnd(copy.msgId, this.readReceipt(copy.msgId)?.endsAtMs);
            }
            return isFirst;
        };
        prototype.takeDueWork = function (readRoomSessionIds, nowMs) {
            const work = takeDueWork.call(this, readRoomSessionIds, nowMs);
            // It is called for each frame that arrives, and mostly finds nothing.
            for (const msgId of hasWork(work) ? openMsgIds : []) {
                const receipt = this.readReceipt(msgId);
                if (receipt === undefined) {
                    openMsgIds.delete(msgId);
                }
                noteEnd(msgId, receipt?.endsAtMs);
            }
            return work;
        };
    }

    /** The ledger hears alike of a copy refused and of one that ended in the carrier, and once for each next hop. */
    private noteCopyEnd(msgId: string, number: number): void {
        const name = toCopyName(msgId, number);
        if (this.endedCopyNames.has(name)) {
            return;
        }
        this.endedCopyNames.add(name);
        const atMs = Date.now();
        const reason = this.verdictByCopyName.get(name);
        if (reason !== undefined) {
            this.refusedCopies.push({ atMs, msgId, number, reason });
            return;
        }
        const by = this.cancelledCopyNames.has(name) ? 'newer-copy' : 'carrier';
        this.withdrawnCopies.push({ atMs, msgId, number, by, hadLeft: this.departedCopyNames.has(name) });
    }

    private noteEnd(msgId: string, endsAtMs: number | undefined): void {
        if (endsAtMs !== undefined) {
            const firstAtMs = this.endByMessage.get(msgId)?.firstAtMs ?? endsAtMs;
            this.endByMessage.set(msgId, { firstAtMs, lastAtMs: endsAtMs });
        }
    }

    private observeCarrier(prototype: EdgeDeliveryProduct['carrier']['prototype']): void {
        const { enqueueLegIfAbsent, enqueueUncharged, cancel } = prototype;
        const { copyNameByFrame, cancelledCopyNames } = this;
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
        prototype.cancel = function (frameId, traceId) {
            const copyName = copyNameByFrame.get(frameId);
            if (copyName !== undefined) {
                cancelledCopyNames.add(copyName);
            }
            return cancel.call(this, frameId, traceId);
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
            if (isFirstCopy(copyName)) {
                this.refusals[reason] = (this.refusals[reason] ?? 0) + 1;
            }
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

/** By any of its lists, whatever the product calls them. */
function hasWork(work: object): boolean {
    return Object.values(work).some((list) => Array.isArray(list) && list.length > 0);
}

function isFirstCopy(copyName: string): boolean {
    return copyName.endsWith('#1');
}

function toCopyName(msgId: string, number: number): string {
    return `${msgId}#${number}`;
}
