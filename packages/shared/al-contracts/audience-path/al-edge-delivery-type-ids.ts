import type { ALMessage } from '../al-contract.ts';

/**
 * The two frames of a room send whose delivery its two ends own: a copy of the message, and a receiver's statement of what
 * it has. Both ask for no receipt, so a relay forwards them and keeps nothing.
 */
export const AL_EDGE_COPY_TYPE_ID = 'al.edge.copy';
export const AL_EDGE_CONFIRMATION_TYPE_ID = 'al.edge.confirmation';

export function isALEdgeDeliveryFrame(message: ALMessage): boolean {
    const { typeId } = message.payload;
    return typeId === AL_EDGE_COPY_TYPE_ID || typeId === AL_EDGE_CONFIRMATION_TYPE_ID;
}
