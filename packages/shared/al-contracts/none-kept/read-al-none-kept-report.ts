import { readALTargetGroupRef, type ALMessage } from '../al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '../al-control-type-ids.ts';
import {
    decodeALControlMessage,
    newALNackControlMessage,
    type ALNackPayload,
    type ALNackRefusedOrigin
} from '../al-control.ts';

/**
 * A NACK by which a receiver tells origins that it keeps none of their unreceipted live values of one channel, because
 * they come too late. It ends nothing and no one stores it: over WS alone, the server hands each origin's socket its part.
 */
export type ALNoneKeptReport = ALNackPayload & Readonly<Required<Pick<ALNackPayload, 'refusedChannel'>>>;

/** Told by the envelope alone: every `none-kept` NACK is addressed in a room, and no other NACK the product makes is. */
export function isALRoomAddressedNack(msg: ALMessage): boolean {
    return msg.payload.typeId === AL_CONTROL_NACK_TYPE_ID && readALTargetGroupRef(msg) !== undefined;
}

/** The message's `none-kept` NACK; undefined for any other message, and for one a decoder refuses. */
export function readALNoneKeptReport(msg: ALMessage): ALNoneKeptReport | undefined {
    if (!isALRoomAddressedNack(msg)) {
        return undefined;
    }
    const control = decodeALControlMessage(msg).right;
    return control?.type === 'nack' && control.payload.refusedChannel !== undefined
        ? { ...control.payload, refusedChannel: control.payload.refusedChannel }
        : undefined;
}

export interface ToALNoneKeptReportForInput {
    readonly id: ALMessage['id'];
    readonly report: ALNoneKeptReport;
    /** One of those the report names. */
    readonly origin: ALNackRefusedOrigin;
}

/** The report as one of its origins gets it: it names nobody else. */
export function toALNoneKeptReportFor({ id, report, origin }: ToALNoneKeptReportForInput): ALMessage {
    return newALNackControlMessage(id, {
        ...report,
        toPeerId: origin.peerId,
        originPeerId: origin.peerId,
        refusedChannel: { ...report.refusedChannel, origins: [origin] }
    });
}
