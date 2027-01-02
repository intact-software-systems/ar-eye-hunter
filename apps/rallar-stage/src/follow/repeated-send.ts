import type { RallarMessageHandle } from '@shared-web/browser/rallar.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

/** How long one try has before the phone sends the message again. */
export const TRY_MS = 5_000;

interface WantedMessage {
    readonly key: string;
    send(): Promise<RallarMessageHandle>;
}

/** Sends a message at once, and again every few seconds for as long as the show does not have it. */
export class RepeatedSend {
    private readonly timers = createDefaultTimers();
    private lastTry: { readonly key: string; readonly atMs: number; } | undefined;
    private cancelNextTry = (): void => {};

    /** Undefined while there is nothing to send or nobody to send it to. Whoever comes back gets the message at once. */
    follow(wanted: WantedMessage | undefined): void {
        this.cancelNextTry();
        if (!wanted) {
            this.lastTry = undefined;
            return;
        }
        const nowMs = this.timers.nowMs();
        if (this.lastTry?.key !== wanted.key || nowMs - this.lastTry.atMs >= TRY_MS) {
            this.lastTry = { key: wanted.key, atMs: nowMs };
            void this.attempt(wanted);
        }
        this.cancelNextTry = this.timers.schedule(() => this.follow(wanted), this.lastTry.atMs + TRY_MS - nowMs);
    }

    stop(): void {
        this.cancelNextTry();
    }

    private async attempt(wanted: WantedMessage): Promise<void> {
        try {
            await wanted.send();
        }
        catch (error) {
            console.warn('The message waits for the next try:', toError(error).message);
        }
    }
}
