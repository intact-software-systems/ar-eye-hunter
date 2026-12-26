import { LONG_OUTAGE_MS, onLongReconnect } from '@shared-web/browser/connection/on-long-reconnect.ts';
import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsFacade, RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

export namespace TownConnection {
    export type State =
        /** Nothing to tell the player. */
        | { readonly kind: 'steady'; }
        /** The platform has been opening the socket again for a while; asking it to hurry has no effect. */
        | { readonly kind: 'reconnecting'; }
        /** The page tries to return by itself, and at once when its player asks. */
        | { readonly kind: 'returning'; }
        /** The page tries no more. */
        | { readonly kind: 'lost'; readonly error: Error; }
        /** Another tab of the player took the connection. */
        | { readonly kind: 'replaced'; };
    export interface Input {
        readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'onStatus' | 'status'>;
        readonly signal: AbortSignal;
        /** Connects and enters the page's town; it changes nothing once the signal has aborted. */
        enterTown(signal: AbortSignal): Promise<void>;
        changed(state: State): void;
    }
}

/** What a page in a town can tell its player about its connection, and the way back to the town. */
export class TownConnection {
    private readonly input: TownConnection.Input;
    private readonly wayBack: RejoinAfterSuspension;
    private readonly firstEntry = new AbortController();
    private state: TownConnection.State = { kind: 'steady' };
    private isLongReconnect = false;
    /** The way back has taken so long on a page that is shown that its player is told. */
    private isLongReturn = false;
    private longReturn: ReturnType<typeof setTimeout> | undefined;

    constructor(input: TownConnection.Input) {
        this.input = input;
        this.wayBack = startRejoinAfterSuspension({
            ws: input.ws,
            suspended: () => this.startReturn(),
            rejoin: async (signal) => {
                await input.enterTown(signal);
                signal.throwIfAborted();
                this.change({ kind: 'steady' });
            },
            failed: (error) => this.change({ kind: 'lost', error })
        });
        const stopLifecycle = input.ws.onLifecycle((event) => this.observeConnection(event), { emitCurrent: false });
        const stopLongReconnect = onLongReconnect(input.ws, (isLong) => {
            // When the platform gives up, its event follows and says what the page does next.
            if (isLong || input.ws.status().isOpen) {
                this.isLongReconnect = isLong;
                input.changed(this.getState());
            }
        });
        document.addEventListener('visibilitychange', () => this.timeReturn(), { signal: input.signal });
        input.signal.addEventListener('abort', () => {
            clearTimeout(this.longReturn);
            this.wayBack.stop();
            stopLifecycle();
            stopLongReconnect();
        }, { once: true });
    }

    getState(): TownConnection.State {
        if (this.state.kind === 'steady' && this.isLongReconnect) {
            return { kind: 'reconnecting' };
        }
        return this.state.kind === 'returning' && !this.isLongReturn ? { kind: 'steady' } : this.state;
    }

    /** The page's first entry. The way back replaces it when the connection is lost meanwhile. */
    enter(): void {
        const signal = AbortSignal.any([this.input.signal, this.firstEntry.signal]);
        this.input.enterTown(signal).catch((error) => {
            if (!signal.aborted) {
                this.change({ kind: 'lost', error: toError(error) });
            }
        });
    }

    /** The player asks for the connection. */
    reconnect(): void {
        this.wayBack.resume();
    }

    /** The player is connected and has left what could not be reached. */
    settle(): void {
        if (this.state.kind === 'lost' || this.state.kind === 'replaced') {
            this.change({ kind: 'steady' });
        }
    }

    /** What the player already reads goes on; a player who only looked at another tab is told nothing. */
    private startReturn(): void {
        this.firstEntry.abort();
        this.isLongReturn = this.getState().kind !== 'steady';
        this.change({ kind: 'returning' });
    }

    private timeReturn(): void {
        clearTimeout(this.longReturn);
        if (this.state.kind !== 'returning' || this.isLongReturn || document.visibilityState !== 'visible') {
            return;
        }
        this.longReturn = setTimeout(() => {
            this.isLongReturn = true;
            this.input.changed(this.getState());
        }, LONG_OUTAGE_MS);
    }

    private observeConnection({ kind, reason }: RallarWsLifecycleEvent): void {
        if (kind === 'connected' && this.state.kind === 'lost') {
            this.wayBack.resume();
        }
        if (kind !== 'disconnected') {
            return;
        }
        this.isLongReconnect = false;
        this.input.changed(this.getState());
        if (reason === CONNECTION_REPLACED_CLOSE.reason) {
            this.change({ kind: 'replaced' });
        }
        else if (reason === 'rallar-disconnect' && this.state.kind === 'returning') {
            this.change({ kind: 'lost', error: new Error('The connection was ended during the way back.') });
        }
    }

    private change(state: TownConnection.State): void {
        if (!this.input.signal.aborted) {
            this.state = state;
            this.timeReturn();
            this.input.changed(this.getState());
        }
    }
}
