import type { SubscribeViewRecovery } from '@shared-web/browser/api/subscribe-view-recovery.ts';
import type { RallarMessage, RallarMessageTransport } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { matchesRallarMessageSelector, normalizeRallarMessageSelector } from '@shared-web/browser/messages/rallar-message-selectors.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import type { RallarRoomPresenceRestoreEvent, RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

export class ViewPushBrowser implements SubscribeViewRecovery.RoomBrowser {
    private readonly frames = new SynchronousNotifications<RallarMessage<ApiJsonValue>>((error) => {
        throw error;
    });
    private readonly lifecycle = new SynchronousNotifications<RallarWsLifecycleEvent>((error) => {
        throw error;
    });

    private readonly returns = new SynchronousNotifications<RallarRoomPresenceRestoreEvent>((error) => {
        throw error;
    });
    private readonly roomChanges = new SynchronousNotifications<RallarRoomState>((error) => {
        throw error;
    });
    private roomState: RallarRoomState = { rooms: [], members: [], shownRoom: undefined };

    readonly messages: SubscribeViewRecovery.Browser['messages'] = {
        ws: {
            onMessage: (selector, listener) => {
                const match = normalizeRallarMessageSelector(selector);
                return this.frames.subscribe((message) => {
                    if (matchesRallarMessageSelector(match, message.raw)) {
                        return listener(message);
                    }
                }).unsubscribe;
            }
        }
    };
    readonly ws: SubscribeViewRecovery.Browser['ws'] = {
        onLifecycle: (listener) => this.lifecycle.subscribe(listener).unsubscribe
    };

    readonly rooms: Pick<BrowserRallarRooms, 'onPresenceRestore' | 'onChange'> = {
        onChange: (listener, options) =>
            options?.emitCurrent === false
                ? this.roomChanges.subscribe(listener).unsubscribe
                : this.roomChanges.subscribeAndNotify(listener, this.roomState).unsubscribe,
        onPresenceRestore: (listener) => this.returns.subscribe(listener).unsubscribe
    };

    readonly session: () => AuthSession | undefined;

    constructor(session: () => AuthSession | undefined) {
        this.session = session;
    }

    deliver(raw: ALMessage, transport: RallarMessageTransport = 'ws'): void {
        this.frames.publishLatest({
            raw,
            transport,
            payload: JSON.parse(raw.payload.resource),
            senderId: raw.id.senderId,
            typeId: raw.payload.typeId,
            topicId: raw.route.topicId,
            contextId: raw.route.contextId,
            resourceId: raw.route.resourceId,
            traceId: raw.id.traceId,
            receivedAtEpochMs: 1,
            reply: () => Promise.reject(new Error('Invalidation has no reply'))
        });
    }

    returnTo(roomRef: RallarRoomPresenceRestoreEvent['roomRef']): void {
        this.returns.publishLatest({ roomRef, status: 'restored', error: undefined });
    }

    showRoom(currentRoom: GroupSnapshot): void {
        this.roomState = { rooms: [], members: [], currentRoom, shownRoom: currentRoom };
        this.roomChanges.publishLatest(this.roomState);
    }

    close(code: number): void {
        this.lifecycle.publishLatest({
            kind: 'close',
            code,
            intentional: false,
            atEpochMs: 3,
            status: {
                connectState: 'idle',
                readyState: 'closed',
                isOpen: false,
                reconnecting: false,
                reconnectEnabled: false,
                reconnectAttempts: 0,
                maxReconnectAttempts: 10,
                reconnectExhausted: false
            }
        });
    }

    reopen(kind: RallarWsLifecycleEvent['kind'] = 'open'): void {
        this.lifecycle.publishLatest({
            kind,
            atEpochMs: 2,
            status: {
                connectState: 'connected',
                readyState: 'open',
                isOpen: true,
                reconnecting: false,
                reconnectEnabled: true,
                reconnectAttempts: 0,
                maxReconnectAttempts: 10,
                reconnectExhausted: false
            }
        });
    }
}
