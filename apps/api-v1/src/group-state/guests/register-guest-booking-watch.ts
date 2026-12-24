import { toBookingGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { GroupSessionDirectory } from '@shared-server/rallar-system/group-state/schedule/group-session-directory.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import type { Hono } from 'hono';
import type { WSContext, WSEvents } from 'hono/ws';
import type { RegisterWsRoutesInput } from '../../routes/ws-routes.ts';
import { toGroupStateRouteScope } from '../group-state-route-contracts.ts';

interface GuestBookingWatchInput {
    readonly applications: Readonly<Record<string, boolean>>;
    readonly directory: Pick<GroupSessionDirectory, 'read'>;
    readonly observers: SessionViewObservers;
    readonly upgrade: RegisterWsRoutesInput['upgradeWebSocket'];
}

const MAX_BOOKING_SOCKETS = 1024;
const PROOF_TIMEOUT_MS = 5_000;

/** A booking proof can observe its private preview before admission. This socket accepts exactly one proof frame. */
export function registerGuestBookingWatch(app: Hono, input: GuestBookingWatchInput): void {
    let connections = 0;
    app.get(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/session/guest/watch',
        async (context) => {
            if (context.req.header('upgrade')?.toLowerCase() !== 'websocket') {
                return context.text('WebSocket required', 426);
            }
            const room = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId') };
            if (
                !Object.hasOwn(input.applications, room.applicationId) ||
                input.applications[room.applicationId] !== true
            ) {
                return context.text('Guest booking unavailable', 403);
            }
            if (connections >= MAX_BOOKING_SOCKETS) {
                return context.text('Booking watch capacity reached', 503);
            }
            connections++;
            const watch = new GuestBookingSocket(room, input, () => {
                connections--;
            });
            try {
                return await input.upgrade(context, watch.events());
            }
            catch (error) {
                watch.release();
                throw error;
            }
        }
    );
}

class GuestBookingSocket {
    private readonly deadline = setTimeout(() => this.close(1013, 'Booking watch timed out'), PROOF_TIMEOUT_MS);
    private closed = false;
    private received = false;
    private stop?: () => void;
    private socket?: WSContext<ConnectionContext.Socket>;

    private readonly room: GroupRef;
    private readonly input: GuestBookingWatchInput;
    private readonly freeSlot: () => void;

    constructor(room: GroupRef, input: GuestBookingWatchInput, freeSlot: () => void) {
        this.room = room;
        this.input = input;
        this.freeSlot = freeSlot;
    }

    events(): WSEvents<ConnectionContext.Socket> {
        return {
            onOpen: (_, ws) => {
                if (this.closed) {
                    ws.close(1013, 'Booking watch timed out');
                }
                else {
                    this.socket = ws;
                }
            },
            onMessage: async ({ data }) => this.authorize(data),
            onClose: () => this.release(),
            onError: () => this.close(1011, 'Booking watch unavailable')
        };
    }

    private async authorize(proof: string | Blob | ArrayBufferLike): Promise<void> {
        if (this.closed || this.received || typeof proof !== 'string' || proof.length !== 64) {
            this.close(1008, 'Invalid booking watch');
            return;
        }
        this.received = true;
        try {
            const { clientId } = await toBookingGuestCredential(this.room, proof);
            const view = await this.input.directory.read(this.room, clientId, 'guest-booking');
            if (this.closed) {
                return;
            }
            if (!view?.schedule.guestBooking) {
                this.close(1008, 'Guest booking unavailable');
                return;
            }
            clearTimeout(this.deadline);
            this.stop = this.input.observers.subscribe(this.room, () => this.send('changed'));
            this.send('ready');
        }
        catch (error) {
            this.close(error instanceof TypeError ? 1008 : 1011, 'Booking watch unavailable');
        }
    }

    private send(frame: 'ready' | 'changed'): void {
        try {
            this.socket?.send(frame);
        }
        catch {
            this.close(1011, 'Booking watch unavailable');
        }
    }

    private close(code: number, reason: string): void {
        this.release();
        this.socket?.close(code, reason);
    }

    release(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        clearTimeout(this.deadline);
        this.stop?.();
        this.freeSlot();
    }
}
