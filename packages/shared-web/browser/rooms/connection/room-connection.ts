import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '../../connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsFacade, RallarWsLifecycleEvent } from '../../rallar-realtime-facade.ts';
import { LONG_OUTAGE_MS, onLongReconnect } from '../../websocket/on-long-reconnect.ts';

/** Ends a connection without naming a fault: the page or its session goes, or the seat of an event's guest has ended. */
export const DISCONNECT_REASON = 'rallar-disconnect';

export namespace RoomConnection {
    export type State =
        /** Nothing to tell the player. */
        | { readonly kind: 'steady'; }
        /** The page was not in its room yet, and its first entry takes long. */
        | { readonly kind: 'entering'; }
        /** The connection is lost, and a press has no effect: the platform opens the socket, or the device is offline. */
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
        /** Connects and enters the page's room; it changes nothing once the signal has aborted. */
        enterRoom(signal: AbortSignal): Promise<void>;
        changed(state: State): void;
    }
}

/** What a page in a room can tell its player about its connection, and the way back to the room. */
export class RoomConnection {
    private readonly input: RoomConnection.Input;
    private readonly wayBack: RejoinAfterSuspension;
    private state: RoomConnection.State = { kind: 'steady' };
    private hasEntered = true;
    private isLongReconnect = false;
    /** The way back has taken so long on a page that is shown that its player is told. */
    private isLongReturn = false;
    private longReturn: ReturnType<typeof setTimeout> | undefined;

    constructor(input: RoomConnection.Input) {
        this.input = input;
        this.wayBack = startRejoinAfterSuspension({
            ws: input.ws,
            suspended: () => this.startReturn(),
            rejoin: async (signal) => {
                await input.enterRoom(signal);
                signal.throwIfAborted();
                this.hasEntered = true;
                // A socket that closed for long on the way may have been replaced, and then nothing else tells its end.
                this.isLongReconnect &&= !input.ws.status().isOpen;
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
        for (const change of ['online', 'offline']) {
            window.addEventListener(change, () => input.changed(this.getState()), { signal: input.signal });
        }
        input.signal.addEventListener('abort', () => {
            clearTimeout(this.longReturn);
            this.wayBack.stop();
            stopLifecycle();
            stopLongReconnect();
        }, { once: true });
    }

    getState(): RoomConnection.State {
        switch (this.state.kind) {
            case 'steady':
                return this.isLongReconnect ? { kind: 'reconnecting' } : this.state;
            case 'returning':
                return this.isLongReturn ? this.describeReturn() : { kind: 'steady' };
            default:
                return this.state;
        }
    }

    private describeReturn(): RoomConnection.State {
        if (!navigator.onLine) {
            return { kind: 'reconnecting' };
        }
        return { kind: this.hasEntered ? 'returning' : 'entering' };
    }

    /** The page's first entry, which goes the way back's way: a hidden page and a short fault do not end it. */
    enter(): void {
        this.hasEntered = false;
        this.wayBack.resume();
    }

    /** The player asks for the connection. */
    reconnect(): void {
        this.wayBack.resume();
    }

    /** Whether the page is on its way to the server by itself, also before its player is told. */
    isReturning(): boolean {
        return this.state.kind === 'returning';
    }

    /** The player is connected and has left what could not be reached. */
    settle(): void {
        if (this.state.kind === 'lost' || this.state.kind === 'replaced') {
            this.change({ kind: 'steady' });
        }
    }

    /** The session has ended; whoever signs in next reads nothing about its connection. */
    endSession(): void {
        this.change({ kind: 'steady' });
    }

    /** What the player already reads goes on; a player who only looked at another tab is told nothing. */
    private startReturn(): void {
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
        else if (reason === DISCONNECT_REASON && this.state.kind === 'returning') {
            this.change({ kind: 'lost', error: new Error('The connection was ended during the way back.') });
        }
    }

    private change(state: RoomConnection.State): void {
        if (!this.input.signal.aborted) {
            this.state = state;
            this.timeReturn();
            this.input.changed(this.getState());
        }
    }
}
