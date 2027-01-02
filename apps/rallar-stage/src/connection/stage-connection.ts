import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import { LONG_OUTAGE_MS, onLongReconnect } from '@shared-web/browser/websocket/on-long-reconnect.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

export namespace StageConnection {
    export type State =
        | { readonly kind: 'here'; }
        /** On its way to the room by itself; `isSlow` once an attempt failed or the way took long on a page that is shown. */
        | { readonly kind: 'entering'; readonly isSlow: boolean; }
        /** Another tab of this browser took the connection. */
        | { readonly kind: 'replaced'; }
        /** The page tries no more: the server refused it for good, or no attempt succeeded for 15 minutes. */
        | { readonly kind: 'lost'; readonly error: Error; };

    export interface Input {
        readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'onStatus' | 'status'>;
        enterRoom(signal: AbortSignal): Promise<void>;
        changed(): void;
    }
}

/** The page's way into its room, and back once the platform has ended the connection of a hidden or locked page. */
export class StageConnection {
    private readonly input: StageConnection.Input;
    private readonly wayBack: RejoinAfterSuspension;
    private readonly subscriptions = new SubscriptionScope();
    private state: StageConnection.State = { kind: 'entering', isSlow: false };
    private isLongReconnect = false;
    private slowTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(input: StageConnection.Input) {
        this.input = input;
        this.wayBack = startRejoinAfterSuspension({
            ws: input.ws,
            suspended: () => this.startEntering(),
            rejoin: (signal) => this.enterRoom(signal),
            failed: (error) => this.change({ kind: 'lost', error })
        });
        this.subscriptions
            .add(() => this.wayBack.stop())
            .add(input.ws.onLifecycle(({ kind, reason }) => {
                if (kind === 'disconnected' && reason === CONNECTION_REPLACED_CLOSE.reason) {
                    this.change({ kind: 'replaced' });
                }
            }, { emitCurrent: false }))
            .add(onLongReconnect(input.ws, (isLong) => {
                // When the platform gives up, the way back follows and goes on with what the person already reads.
                if (isLong || input.ws.status().isOpen) {
                    this.isLongReconnect = isLong;
                    input.changed();
                }
            }))
            .add(() => clearTimeout(this.slowTimer))
            .add(() => document.removeEventListener('visibilitychange', this.timeEntering));
        document.addEventListener('visibilitychange', this.timeEntering);
    }

    getState(): StageConnection.State {
        return this.state.kind === 'here' && this.isLongReconnect ? { kind: 'entering', isSlow: true } : this.state;
    }

    /** The first entry, and a person's wish to try again, also from the tab that lost the connection to another one. */
    enter(): void {
        this.wayBack.resume();
    }

    stop(): void {
        this.subscriptions.unsubscribe();
    }

    private startEntering(): void {
        const shown = this.getState();
        this.isLongReconnect = false;
        this.change({ kind: 'entering', isSlow: shown.kind === 'entering' && shown.isSlow });
    }

    /** From the moment the page is shown and not in the room, also while it is offline and no attempt starts. */
    private readonly timeEntering = (): void => {
        clearTimeout(this.slowTimer);
        if (this.state.kind === 'entering' && !this.state.isSlow && document.visibilityState === 'visible') {
            this.slowTimer = setTimeout(() => this.change({ kind: 'entering', isSlow: true }), LONG_OUTAGE_MS);
        }
    };

    private async enterRoom(signal: AbortSignal): Promise<void> {
        try {
            await this.input.enterRoom(signal);
        }
        catch (error) {
            if (!signal.aborted) {
                this.change({ kind: 'entering', isSlow: true });
            }
            throw error;
        }
        signal.throwIfAborted();
        this.change({ kind: 'here' });
    }

    private change(state: StageConnection.State): void {
        this.state = state;
        this.timeEntering();
        this.input.changed();
    }
}
