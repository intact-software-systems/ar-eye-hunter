import { toError } from '@shared/resilience/to-error.ts';
import { isRetryableApiViewFailure } from '@shared-web/browser/api/read-api-view.ts';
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

    /** A cold launch has no admitted socket yet. An explicit retry or network/foreground return wakes its status read. */
    async restore(retry: HTMLButtonElement): Promise<boolean> {
        const activity = new BrowserActivity();
        while (true) {
            this.signal.throwIfAborted();
            try { return await this.check(); }
            catch (failure) {
                this.signal.throwIfAborted();
                if (!isRetryableApiViewFailure(toError(failure))) throw failure;
            }
            retry.hidden = false;
            const wake = Promise.withResolvers<void>();
            const stopActivity = activity.onChange(() => { if (activity.isActive()) wake.resolve(); });
            const resume = () => wake.resolve();
            retry.addEventListener('click', resume);
            this.signal.addEventListener('abort', resume);
            try { await wake.promise; }
            finally {
                retry.hidden = true;
                retry.removeEventListener('click', resume);
                this.signal.removeEventListener('abort', resume);
                stopActivity();
            }
        }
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
