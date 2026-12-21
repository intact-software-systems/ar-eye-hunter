// SCRATCH evidence seam, never merged: selects how a WebSocket connect is ordered against the session's current
// generation. 'clock' is main's rule (start, then id). 'counter' and 'queue' are the two prototypes under comparison.
export type ScratchConnectOrder = 'clock' | 'counter' | 'queue';

let order: ScratchConnectOrder = readInitialOrder();

function readInitialOrder(): ScratchConnectOrder {
    const value = typeof process === 'undefined' ? undefined : process.env.SCRATCH_CONNECT_ORDER;
    return value === 'counter' || value === 'queue' ? value : 'clock';
}

export function getScratchConnectOrder(): ScratchConnectOrder {
    return order;
}

export function setScratchConnectOrder(next: ScratchConnectOrder): void {
    order = next;
}
