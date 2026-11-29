import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';

/** Revocation can close an admitted socket before its final private event notice arrives. */
export class PickupTransferRecovery {
    moved = false;
    private readonly transfer: GuestEventTransfer;
    private readonly signal: AbortSignal;
    private readonly onMoved: () => void;

    constructor(transfer: GuestEventTransfer, signal: AbortSignal, onMoved: () => void) {
        this.transfer = transfer;
        this.signal = signal;
        this.onMoved = onMoved;
    }

    async check(): Promise<boolean> {
        if (this.moved) return true;
        if (!await this.transfer.transferred(this.signal)) return false;
        if (!this.moved && !this.signal.aborted) {
            this.moved = true;
            this.onMoved();
            await rallar.disconnect();
        }
        return this.moved;
    }

    watch(): void {
        const activity = new BrowserActivity();
        // Offline closes cannot read the server. Reopening the socket or foregrounding retries the proof.
        const recover = () => { void this.check().catch(() => {}); };
        const stopSocket = rallar.ws.onLifecycle(({ kind }) => {
            if (kind === 'close' || kind === 'disconnected' || kind === 'connected') recover();
        }, { emitCurrent: false });
        const stopActivity = activity.onChange(() => { if (activity.isActive()) recover(); });
        this.signal.addEventListener('abort', () => { stopSocket(); stopActivity(); }, { once: true });
    }
}
