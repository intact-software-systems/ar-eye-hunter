import type { ALMessage } from '../al-contract.ts';

/**
 * The two frames of a room send whose delivery its two ends own: a copy of the message, and a receiver's statement of what
 * it has. Both ask for no receipt, so a relay forwards them and keeps nothing.
 */
export const AL_EDGE_COPY_TYPE_ID = 'al.edge.copy';
export const AL_EDGE_CONFIRMATION_TYPE_ID = 'al.edge.confirmation';

/**
 * The same two for a repair that one way did not bring. A relay passes the one copy on every way there is. The answers to
 * it, one from each recipient, would flood a mesh that way, so each takes one way that shares no link with its first.
 */
export const AL_EDGE_EVERY_WAY_COPY_TYPE_ID = 'al.edge.copy.every-way';
export const AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID = 'al.edge.confirmation.other-way';

export function isALEdgeDeliveryFrame(message: ALMessage): boolean {
    return isALEdgeCopy(message) || isALEdgeConfirmation(message);
}

export function isALEdgeCopy({ payload: { typeId } }: ALMessage): boolean {
    return typeId === AL_EDGE_COPY_TYPE_ID || typeId === AL_EDGE_EVERY_WAY_COPY_TYPE_ID;
}

export function isALEdgeConfirmation({ payload: { typeId } }: ALMessage): boolean {
    return typeId === AL_EDGE_CONFIRMATION_TYPE_ID || typeId === AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID;
}

export function isALEdgeEveryWayCopy({ payload: { typeId } }: ALMessage): boolean {
    return typeId === AL_EDGE_EVERY_WAY_COPY_TYPE_ID;
}

export function isALEdgeOtherWayConfirmation({ payload: { typeId } }: ALMessage): boolean {
    return typeId === AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID;
}
