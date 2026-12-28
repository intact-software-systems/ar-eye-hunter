import type { ALParsedControlMessage, ALServerControlMessage } from './al-control.ts';

export const AL_CONTROL_ACK_TYPE_ID = 'al.control.ack.v3';
/** Several ACKs in one RTC frame (`al-ack-bundle.ts`), read by `decodeALAcks` alone: `decodeALControlMessage` refuses it. */
export const AL_CONTROL_ACK_BUNDLE_TYPE_ID = 'al.control.ack.bundle.v1';
export const AL_CONTROL_NACK_TYPE_ID = 'al.control.nack.v5';
export const AL_CONTROL_REPAIR_TYPE_ID = 'al.control.repair.v3';
export const AL_CONTROL_RECEIPT_TYPE_ID = 'al.control.receipt.v1';
export const AL_CONTROL_ORDERING_REPORT_TYPE_ID = 'al.control.ordering-report.v1';

/**
 * Every other `al.control.*` id is refused `unsupported`: `al.control.ack.v1` and `al.control.ack.v2`, and
 * `al.control.nack.v1` and `al.control.nack.v2`, which carried no proof slot, the NACK no origin;
 * `al.control.repair.v1`, which carried missing sequences as lists where later versions carry ranges; and
 * `al.control.nack.v3` and `al.control.repair.v2`, which carried no gap request number; and `al.control.nack.v4`, whose
 * gap NACK carried no relay hop count.
 */
export function isALControlTypeId(typeId: string): boolean {
    return typeId === AL_CONTROL_ACK_TYPE_ID ||
        typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID ||
        typeId === AL_CONTROL_NACK_TYPE_ID ||
        typeId === AL_CONTROL_REPAIR_TYPE_ID ||
        typeId === AL_CONTROL_RECEIPT_TYPE_ID ||
        typeId === AL_CONTROL_ORDERING_REPORT_TYPE_ID;
}

/** A lone ACK's type id, or a bundle's: `decodeALAcks` reads both. */
export function isALAckTypeId(typeId: string): boolean {
    return typeId === AL_CONTROL_ACK_TYPE_ID || typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID;
}

/** The WS server's own word to an origin (a receipt or an ordering report), which no peer may speak or relay. */
export function isALServerControlMessage(control: ALParsedControlMessage): control is ALServerControlMessage {
    return control.type === 'receipt' || control.type === 'ordering-report';
}

/** A server control's type id: a receipt or an ordering report. */
export function isALServerControlTypeId(typeId: string): boolean {
    return typeId === AL_CONTROL_RECEIPT_TYPE_ID || typeId === AL_CONTROL_ORDERING_REPORT_TYPE_ID;
}
