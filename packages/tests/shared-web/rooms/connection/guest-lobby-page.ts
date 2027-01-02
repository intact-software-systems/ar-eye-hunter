import { vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import type {
    RallarWsLifecycleEvent,
    RallarWsLifecycleListener,
    RallarWsStatus,
    RallarWsStatusListener
} from '@shared-web/browser/rallar-realtime-facade.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomPresenceRestoreEvent } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import {
    RECONNECT_EXHAUSTED_REASON,
    SERVER_CLOCK_ENDED_REASON_PREFIX
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import { WS_STATUS } from '../../../shared-react/disconnection/switchable-ws-status.ts';
import { createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';

/** What a request meets: the server's answer, no network, or a refusal with this status. */
type Outcome = 'answered' | 'unreachable' | number;

export interface EventCommand {
    readonly url: string;
    readonly body: string;
}

/**
 * The browser of a guest in an event lobby, under the real event and its page. The test plays the network, the server
 * and the platform, which ends a hidden page's connection and returns a page's presence after a short cut.
 */
export class GuestLobbyPage {
    readonly joins: GroupRef[] = [];
    readonly commands: EventCommand[] = [];
    connects = 0;
    eventReads = 0;
    read: Outcome = 'answered';
    change: Outcome = 'answered';
    connect: Outcome = 'answered';
    join: Outcome = 'answered';
    onConnect = (): void => {};
    view: RoomEvent.View;
    private readonly lobby: GroupRef;
    private session: AuthSession | undefined;
    private status: RallarWsStatus = WS_STATUS.open;
    private visibility: DocumentVisibilityState = 'visible';
    private readonly lifecycle = new Set<RallarWsLifecycleListener>();
    private readonly statuses = new Set<RallarWsStatusListener>();
    private readonly authentications = new Set<RallarAuthChangeListener>();
    private readonly restores = new Set<(event: RallarRoomPresenceRestoreEvent) => void>();

    constructor(view: RoomEvent.View) {
        this.view = view;
        this.lobby = view.lobby;
        this.session = this.toSession(view.lobby);
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => this.visibility);
        vi.spyOn(rallar, 'session').mockImplementation(() => this.session);
        vi.spyOn(rallar, 'disconnect').mockResolvedValue(undefined);
        vi.spyOn(rallar, 'connect').mockImplementation(async () => {
            this.connects += 1;
            this.onConnect();
            // A connection that stands is answered at once and without an event, also while its socket is closed.
            if (this.status.connectState !== 'connected') {
                this.answer(this.connect);
                this.changeStatus(WS_STATUS.open);
                this.tell({ kind: 'connected' });
            }
            return {} as Awaited<ReturnType<typeof rallar.connect>>;
        });
        this.installSocket();
        this.installRooms();
        installCredentialStore();
        vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => this.fetch(url, init));
    }

    /** The guest sits at a table, so the connection belongs to that table's room. */
    enter(groupId: string): void {
        this.session = this.toSession({ ...this.lobby, groupId });
    }

    /** The platform ends a hidden page's connection at once. */
    hide(): void {
        this.visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        if (this.status.connectState !== 'connected') {
            return;
        }
        this.disconnect(SERVER_CLOCK_ENDED_REASON_PREFIX + 'page-hidden');
    }

    show(): void {
        this.visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
    }

    /** The network is gone, and the platform starts to reopen the socket by itself. */
    cut(): void {
        this.read =
            this.change =
            this.connect =
            this.join =
                'unreachable';
        this.changeStatus(WS_STATUS.dropped);
        this.tell({ kind: 'close', code: 1006, intentional: false });
    }

    restoreNetwork(): void {
        this.read =
            this.change =
            this.connect =
            this.join =
                'answered';
    }

    /** The platform's own way back after a cut, up to the server's word that the guest is present again. */
    reopen(): void {
        this.openSocketAgain('restored');
    }

    /** The socket opens, but the guest's presence does not come back with it. */
    failReopening(): void {
        this.openSocketAgain('failed');
    }

    /** The socket opens, but the room no longer lists the guest. */
    reopenWithoutRoom(): void {
        this.openSocketAgain('ended');
    }

    giveUpReconnecting(): void {
        this.disconnect(RECONNECT_EXHAUSTED_REASON);
    }

    /** The platform asked the table's room and heard that the seat is gone, so it ends the connection as a page would. */
    endSeat(): void {
        this.disconnect('rallar-disconnect');
    }

    openInAnotherTab(): void {
        this.disconnect(CONNECTION_REPLACED_CLOSE.reason);
    }

    /** The host removed the guest, or the evening is over: the server takes the seat away. */
    endAccess(): void {
        this.read =
            this.change =
            this.connect =
            this.join =
                403;
        this.session = undefined;
        this.authentications.forEach((listener) => listener({ authenticated: false, reason: 'unauthorized' }));
    }

    private disconnect(reason: string): void {
        this.changeStatus(WS_STATUS.notConnected);
        this.tell({ kind: 'disconnected', reason, intentional: true });
    }

    private openSocketAgain(status: RallarRoomPresenceRestoreEvent['status']): void {
        this.restoreNetwork();
        this.changeStatus(WS_STATUS.open);
        this.tell({ kind: 'open' });
        this.restores.forEach((listener) => listener({ roomRef: this.session!.guestRoom!, status, error: undefined }));
    }

    private installSocket(): void {
        vi.spyOn(rallar.ws, 'status').mockImplementation(() => this.status);
        vi.spyOn(rallar.ws, 'onLifecycle').mockImplementation((listener) => subscribe(this.lifecycle, listener));
        vi.spyOn(rallar.ws, 'onStatus').mockImplementation((listener) => {
            const unsubscribe = subscribe(this.statuses, listener);
            void listener(this.status);
            return unsubscribe;
        });
        vi.spyOn(rallar.auth, 'onChange').mockImplementation((listener) => subscribe(this.authentications, listener));
        vi.spyOn(rallar.auth, 'activateGuest').mockImplementation(async ({ room }) => {
            if (this.status.connectState === 'connected') {
                this.disconnect('rallar-disconnect');
            }
            this.session = this.toSession(room as GroupRef);
        });
    }

    private installRooms(): void {
        vi.spyOn(rallar.rooms, 'onPresenceRestore').mockImplementation((listener) => subscribe(this.restores, listener));
        vi.spyOn(rallar.rooms, 'join').mockImplementation(async (room) => {
            const ref = room as GroupRef;
            this.answer(this.join);
            this.joins.push(ref);
            return createGroupSnapshotFixture({ ...ref, sessionIds: [this.session!.sessionId] });
        });
    }

    private async fetch(url: string, init: RequestInit): Promise<Response> {
        if (init.method === 'POST' && url.includes('/event/')) {
            this.commands.push({ url, body: String(init.body) });
            return this.respond(this.change, this.toReceipt(JSON.parse(String(init.body))));
        }
        if (url.endsWith('/event/guest/status')) {
            return Response.json({ transferred: false });
        }
        if (!url.endsWith('/event')) {
            return this.respond(this.read === 'answered' ? 404 : this.read, {});
        }
        this.eventReads += 1;
        return this.respond(this.read, this.view);
    }

    private respond(outcome: Outcome, answer: object): Response {
        if (typeof outcome === 'number') {
            return refuse(outcome);
        }
        this.answer(outcome);
        return Response.json(answer);
    }

    /** A claimed seat comes with the access to its table. */
    private toReceipt({ action, groupId }: Pick<RoomEvent.Offer, 'groupId'> & { readonly action: string; }): object {
        const { revision } = this.view;
        if (action !== 'claim') {
            return { revision };
        }
        const room = { ...this.lobby, groupId };
        const { clientId, sessionId, accessToken } = this.toSession(room);
        const issuedAtEpochMs = Date.now();
        const expiresAtEpochMs = issuedAtEpochMs + ROOM_GUEST_LIFETIME_MS;
        return { revision, room, access: { clientId, sessionId, accessToken, issuedAtEpochMs, expiresAtEpochMs } };
    }

    /** Passes only an answered request. */
    private answer(outcome: Outcome): void {
        if (typeof outcome === 'number') {
            throw new ApiHttpError('GET', '/refused', outcome, '');
        }
        if (outcome === 'unreachable') {
            throw new TypeError('Failed to fetch');
        }
    }

    private changeStatus(status: RallarWsStatus): void {
        this.status = status;
        this.statuses.forEach((listener) => void listener(status));
    }

    private tell(event: Omit<RallarWsLifecycleEvent, 'atEpochMs' | 'status'>): void {
        this.lifecycle.forEach((listener) => void listener({ ...event, atEpochMs: 1, status: this.status }));
    }

    private toSession(guestRoom: GroupRef): AuthSession {
        return {
            clientId: this.view.principalId,
            username: 'Bea',
            sessionId: guestRoom.groupId + '-seat',
            accessToken: 'fixture',
            expiresAtEpochMs: 9e15,
            guestRoom
        };
    }
}

/** The saved credentials, without the browser's storage, which answers in real time. */
function installCredentialStore(): void {
    const rows = new Map<string, string>();
    vi.spyOn(browserCredentialStore, 'read').mockImplementation(async (key) => rows.get(key) ?? null);
    vi.spyOn(browserCredentialStore, 'write').mockImplementation(async (key, value) => void rows.set(key, value));
    vi.spyOn(browserCredentialStore, 'remove').mockImplementation(async (key) => void rows.delete(key));
    vi.spyOn(browserCredentialStore, 'readOrCreate').mockImplementation(async (key, value) => {
        rows.set(key, rows.get(key) ?? value);
        return rows.get(key)!;
    });
}

function subscribe<Listener>(listeners: Set<Listener>, listener: Listener): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

function refuse(status: number): Response {
    return Response.json({ error: 'refused' }, { status });
}
