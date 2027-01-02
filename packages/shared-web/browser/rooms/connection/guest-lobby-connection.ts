import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { isAccessEnded } from '../../api/read-api-view.ts';
import type { RallarWsFacade, RallarWsLifecycleEvent } from '../../rallar-realtime-facade.ts';
import type { RallarFacade } from '../../rallar.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import type { RallarRoomEvent } from '../events/rallar-room-event.ts';
import type { RallarRoomPresenceRestoreEvent } from '../rallar-room-contracts.ts';
import { DISCONNECT_REASON, RoomConnection } from './room-connection.ts';

export namespace GuestLobbyConnection {
    export interface Browser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
        readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'onStatus' | 'status'>;
        readonly connect: RallarFacade['connect'];
        readonly rooms: Pick<RallarFacade['rooms'], 'join' | 'onPresenceRestore'>;
        session(): AuthSession | undefined;
    }
    export interface Input {
        readonly browser: Browser;
        readonly lobby: GroupRef;
        readonly event: Pick<RallarRoomEvent, 'getReadFailure' | 'getState' | 'refresh' | 'returnToLobby'>;
        readonly signal: AbortSignal;
    }
    export interface State {
        /** What the guest can be told. */
        readonly connection: RoomConnection.State;
        /** The page is on its way back by itself, also while the guest is not told yet. */
        readonly isReturning: boolean;
        /** How often the page was present in its room again; what depends on that presence starts again with each. */
        readonly returns: number;
        /** The way from a released table into the lobby has failed, and the page keeps trying. */
        readonly hasMissedLobby: boolean;
    }
}

/**
 * Keeps a guest in the lobby, or at the table the guest sits at, over short cuts and hidden tabs. It follows the
 * platform while that reopens the socket, and takes the page back where the platform has stopped. A guest who left or
 * whose access ended is not brought back.
 */
export class GuestLobbyConnection {
    private readonly input: GuestLobbyConnection.Input;
    private readonly room: RoomConnection;
    private readonly access = new AbortController();
    private readonly changes = new SynchronousNotifications<GuestLobbyConnection.State>((error) =>
        console.error('Guest lobby connection listener failed', error)
    );
    /** The socket has closed, and the platform has not yet confirmed the guest's presence again. */
    private isReopening = false;
    private returns = 0;
    private hasMissedLobby = false;
    private state: GuestLobbyConnection.State = {
        connection: { kind: 'steady' },
        isReturning: false,
        returns: 0,
        hasMissedLobby: false
    };

    constructor(input: GuestLobbyConnection.Input) {
        this.input = input;
        const { browser } = input;
        const signal = AbortSignal.any([input.signal, this.access.signal]);
        this.room = new RoomConnection({
            ws: {
                ...browser.ws,
                // The way from a released table to the lobby changes the guest's session, and that way goes on.
                onLifecycle: (listener, options) =>
                    browser.ws.onLifecycle((event) => {
                        if (event.reason !== DISCONNECT_REASON || !this.room.isReturning()) {
                            return listener(event);
                        }
                    }, options)
            },
            signal,
            enterRoom: (attempt) => this.enterRoom(attempt),
            changed: () => this.update()
        });
        const stops = [
            browser.ws.onLifecycle((event) => this.observeSocket(event), { emitCurrent: false }),
            browser.rooms.onPresenceRestore((event) => this.observePresence(event)),
            browser.auth.onChange(({ authenticated }) => {
                if (!authenticated) {
                    this.access.abort();
                }
            }, { emitCurrent: false })
        ];
        signal.addEventListener('abort', () => {
            stops.forEach((stop) => stop());
            this.update();
        }, { once: true });
    }

    readonly getState = (): GuestLobbyConnection.State => this.state;

    readonly onChange = (listener: () => void): () => void => this.changes.subscribe(listener).unsubscribe;

    /** A change of room that failed half-way can leave the page without a connection, and nothing else reports that. */
    returnIfLost(): void {
        if (this.input.browser.ws.status().connectState !== 'connected') {
            this.returnByItself();
        }
    }

    /** The page has lost its place and asks for it. A connection that another tab took is only the guest's to take back. */
    returnByItself(): void {
        if (this.room.getState().kind !== 'replaced') {
            this.reconnect();
        }
    }

    /** The guest asks for the connection, also for one that another tab took. */
    reconnect(): void {
        if (!this.access.signal.aborted && !this.input.signal.aborted) {
            this.isReopening = false;
            this.room.reconnect();
        }
    }

    private async enterRoom(signal: AbortSignal): Promise<void> {
        const room = this.input.browser.session()?.guestRoom;
        if (!room) {
            throw new Error('The guest has no room to return to.');
        }
        const isPresent = await this.readPlaceIn(room, signal)
            ? await this.joinRoom(room, signal)
            : await this.leaveTable();
        signal.throwIfAborted();
        if (isPresent) {
            this.confirmPresence();
        }
    }

    private async joinRoom(room: GroupRef, signal: AbortSignal): Promise<boolean> {
        const { browser } = this.input;
        try {
            await browser.connect({ signal });
            signal.throwIfAborted();
            await browser.rooms.join(room, { signal, presenceOnly: true, preserveCurrentMembership: true });
            return true;
        }
        catch (error) {
            // The host can release the table between the look at the lobby and the entry.
            if (!isAccessEnded(toError(error)) || await this.readPlaceIn(room, signal)) {
                throw error;
            }
            return await this.leaveTable();
        }
    }

    /** Answers whether the guest is in the lobby; an unconfirmed action comes first, and only its guest can settle it. */
    private async leaveTable(): Promise<boolean> {
        const { event } = this.input;
        if (event.getState().retryPending) {
            return false;
        }
        try {
            await event.returnToLobby();
            return true;
        }
        catch (error) {
            this.hasMissedLobby = true;
            this.update();
            throw error;
        }
    }

    /** The guest is present in the room. If the socket has closed again meanwhile, the platform's word follows. */
    private confirmPresence(): void {
        this.hasMissedLobby = false;
        this.isReopening = !this.input.browser.ws.status().isOpen;
        this.returns += this.isReopening ? 0 : 1;
    }

    /** A table may have been released meanwhile. Its room then refuses the guest, whose place in the lobby stands. */
    private async readPlaceIn(room: GroupRef, signal: AbortSignal): Promise<boolean> {
        const { event, lobby } = this.input;
        if (isSameGroupRef(room, lobby)) {
            return true;
        }
        await event.refresh();
        signal.throwIfAborted();
        const { view } = event.getState();
        if (!view) {
            throw new Error('The lobby could not be read.', { cause: event.getReadFailure() });
        }
        return view.offer?.deadline === null && view.offer.groupId === room.groupId;
    }

    private observeSocket({ kind, intentional, reason }: RallarWsLifecycleEvent): void {
        if (kind === 'close' && !intentional) {
            this.isReopening = true;
        }
        else if (reason === DISCONNECT_REASON && this.isReopening && !this.input.event.getState().busy) {
            // Not the page's own change of room: the platform found during a cut that the guest's seat has ended.
            this.returnByItself();
        }
        else if (kind === 'connected' || kind === 'disconnected') {
            this.isReopening = false;
        }
        if (kind === 'connected' && this.room.getState().kind === 'replaced') {
            // The guest went on in this tab, for example with "Resume seat". The way back ends with the guest in the room.
            this.reconnect();
        }
        this.update();
    }

    private observePresence({ roomRef, status }: RallarRoomPresenceRestoreEvent): void {
        const room = this.input.browser.session()?.guestRoom;
        if (!room || !isSameGroupRef(roomRef, room) || this.room.isReturning()) {
            return;
        }
        if (status === 'failed') {
            this.returnByItself();
        }
        else if (status !== 'retrying' && this.isReopening) {
            if (status === 'restored') {
                this.confirmPresence();
            }
            else {
                this.isReopening = false;
            }
            this.update();
        }
    }

    private update(): void {
        const hasAccess = !this.access.signal.aborted && !this.input.signal.aborted;
        const connection: RoomConnection.State = hasAccess ? this.room.getState() : { kind: 'steady' };
        const isReturning = hasAccess && (this.isReopening || this.room.isReturning());
        const hasMissedLobby = isReturning && this.hasMissedLobby;
        this.state = { connection, isReturning, returns: this.returns, hasMissedLobby };
        this.changes.publishLatest(this.state);
    }
}
