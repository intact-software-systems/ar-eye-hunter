import { onLongReconnect } from '@shared-web/browser/connection/on-long-reconnect.ts';
import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

export namespace TownConnection {
    export type State =
        /** Nothing to tell the player. */
        | { readonly kind: 'steady'; }
        /** The page tries to return by itself. */
        | { readonly kind: 'returning'; }
        /** The page tries no more. */
        | { readonly kind: 'lost'; readonly error: Error; }
        /** Another tab of the player took the connection. */
        | { readonly kind: 'replaced'; };
    export interface Input {
        readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'onStatus'>;
        readonly signal: AbortSignal;
        /** Connects and enters the page's town again; it changes nothing once the signal has aborted. */
        rejoin(signal: AbortSignal): Promise<void>;
        changed(state: State): void;
    }
}

/** What a page in a town can tell its player about its connection, and the way back to the town. */
export class TownConnection {
    private readonly input: TownConnection.Input;
    private readonly wayBack: RejoinAfterSuspension;
    private state: TownConnection.State = { kind: 'steady' };
    private isLongReconnect = false;

    constructor(input: TownConnection.Input) {
        this.input = input;
        this.wayBack = startRejoinAfterSuspension({
            ws: input.ws,
            suspended: () => this.change({ kind: 'returning' }),
            rejoin: async (signal) => {
                await input.rejoin(signal);
                signal.throwIfAborted();
                this.change({ kind: 'steady' });
            },
            failed: (error) => this.change({ kind: 'lost', error })
        });
        const stopReplaced = input.ws.onLifecycle((event) => {
            if (event.kind === 'disconnected' && event.reason === CONNECTION_REPLACED_CLOSE.reason) {
                this.change({ kind: 'replaced' });
            }
        }, { emitCurrent: false });
        const stopLongReconnect = onLongReconnect(input.ws, (isLong) => {
            this.isLongReconnect = isLong;
            input.changed(this.getState());
        });
        input.signal.addEventListener('abort', () => {
            this.wayBack.stop();
            stopReplaced();
            stopLongReconnect();
        }, { once: true });
    }

    getState(): TownConnection.State {
        return this.state.kind === 'steady' && this.isLongReconnect ? { kind: 'returning' } : this.state;
    }

    /** The player asks for the connection. */
    reconnect(): void {
        this.wayBack.resume();
    }

    /** The page's first entry failed, which the way back did not try itself. */
    failed(error: Error): void {
        this.change({ kind: 'lost', error });
    }

    private change(state: TownConnection.State): void {
        if (!this.input.signal.aborted) {
            this.state = state;
            this.input.changed(this.getState());
        }
    }
}
