import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

import type { RallarWsFacade, RallarWsLifecycleEvent } from '../../rallar-realtime-facade.ts';
import type { RallarFacade } from '../../rallar.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import type { RallarRoomEvent } from '../events/rallar-room-event.ts';
import type { RallarRoomPresenceRestoreEvent } from '../rallar-room-contracts.ts';
import { RoomConnection } from './room-connection.ts';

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
    private state: GuestLobbyConnection.State = { connection: { kind: 'steady' }, isReturning: false, returns: 0 };

    constructor(input: GuestLobbyConnection.Input) {
        this.input = input;
        const { browser } = input;
        const signal = AbortSignal.any([input.signal, this.access.signal]);
        this.room = new RoomConnection({
            ws: browser.ws,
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
            this.reconnect();
        }
    }

    reconnect(): void {
        if (!this.access.signal.aborted && !this.input.signal.aborted) {
            this.isReopening = false;
            this.room.reconnect();
        }
    }

    private async enterRoom(signal: AbortSignal): Promise<void> {
        const { browser, lobby, event } = this.input;
        const room = browser.session()?.guestRoom;
        if (!room) {
            throw new Error('The guest has no room to return to.');
        }
        if (!isSameGroupRef(room, lobby) && !await this.readSeatedAt(room.groupId, signal)) {
            await event.returnToLobby();
            return;
        }
        await browser.connect({ signal });
        signal.throwIfAborted();
        await browser.rooms.join(room, { signal, presenceOnly: true, preserveCurrentMembership: true });
    }

    /** The table may have been released meanwhile. Its room then refuses the guest, whose place in the lobby stands. */
    private async readSeatedAt(groupId: string, signal: AbortSignal): Promise<boolean> {
        const { event } = this.input;
        await event.refresh();
        signal.throwIfAborted();
        const { view } = event.getState();
        if (!view) {
            throw new Error('The lobby could not be read.', { cause: event.getReadFailure() });
        }
        return view.offer?.deadline === null && view.offer.groupId === groupId;
    }

    private observeSocket({ kind, intentional }: RallarWsLifecycleEvent): void {
        if (kind === 'close' && !intentional) {
            this.isReopening = true;
        }
        else if (kind === 'connected' || kind === 'disconnected') {
            this.isReopening = false;
        }
        this.update();
    }

    private observePresence({ roomRef, status }: RallarRoomPresenceRestoreEvent): void {
        const room = this.input.browser.session()?.guestRoom;
        if (!room || !isSameGroupRef(roomRef, room) || this.room.isReturning()) {
            return;
        }
        if (status === 'failed') {
            this.reconnect();
        }
        else if (status !== 'retrying') {
            this.isReopening = false;
            this.update();
        }
    }

    private update(): void {
        const hasAccess = !this.access.signal.aborted && !this.input.signal.aborted;
        const connection: RoomConnection.State = hasAccess ? this.room.getState() : { kind: 'steady' };
        const isReturning = hasAccess && (this.isReopening || this.room.isReturning());
        const isBack = hasAccess && this.state.isReturning && !isReturning && connection.kind === 'steady';
        this.state = { connection, isReturning, returns: this.state.returns + (isBack ? 1 : 0) };
        this.changes.publishLatest(this.state);
    }
}
