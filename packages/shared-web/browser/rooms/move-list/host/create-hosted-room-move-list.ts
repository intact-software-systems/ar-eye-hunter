import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { RoomDirectorSuccessionRuntime } from '../../../../game/director/room-director-succession-runtime.ts';
import { BrowserActivity } from '../../../browser-activity.ts';
import type { RallarMessagesOperations } from '../../../messages/rallar-message-operations.ts';
import { createDefaultTabSessionStorage } from '../../../page-reload/create-default-tab-session-storage.ts';
import type { RallarConnectionOperations } from '../../../rallar-connection-facade.ts';
import type { RallarWsFacade } from '../../../rallar-realtime-facade.ts';
import type { RallarRtcFacade } from '../../../rallar-rtc-facade.ts';
import type { BrowserRallarRooms } from '../../browser-rallar-rooms.ts';
import type { ServerRoomMoveList } from '../server-room-move-list.ts';
import { HostedRoomMoveList } from './hosted-room-move-list.ts';
import { RoomMoveListLink } from './room-move-list-link.ts';

/** A lost host has a minute to return, then any player in the room may take its place. The room names no deputy. */
const HOST_POLICY: RoomDirectorSuccession.Policy = {
    reconnectWindowMs: 60_000,
    deputyWindowMs: 2_000,
    deputyPrincipalId: null
};

export namespace CreateHostedRoomMoveList {
    /** What a hosted list needs of the browser object; the `rallar` object fits. */
    export interface Browser
        extends
            Pick<ServerRoomMoveList.Browser, 'auth' | 'session'>,
            Pick<RallarConnectionOperations, 'compareDeadline' | 'deadlineAfter'> {
        readonly messages: Pick<RallarMessagesOperations, 'room'>;
        readonly rtc: Pick<RallarRtcFacade, 'readyPeerIds'>;
        readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'status'>;
        readonly rooms: Pick<
            BrowserRallarRooms,
            'session' | 'onChange' | 'onPresenceRestore' | 'readDirector' | 'watchDirector' | 'changeDirector'
        >;
    }
}

export function createHostedRoomMoveList(
    browser: CreateHostedRoomMoveList.Browser,
    room: GroupRef
): HostedRoomMoveList {
    const readSnapshot = () => browser.rooms.session(room).snapshot();
    const compareDeadline = (deadlineEpochMs: number) => browser.compareDeadline(deadlineEpochMs);
    return new HostedRoomMoveList({
        room,
        timers: createDefaultTimers(),
        link: new RoomMoveListLink(browser.messages, room, () => browser.rtc.readyPeerIds().length > 0),
        storage: createDefaultTabSessionStorage(),
        session: () => browser.session(),
        readSnapshot,
        nowEpochMs: () => browser.deadlineAfter(0),
        compareDeadline,
        isConnected: () => browser.ws.status().isOpen,
        refreshSnapshot: async (signal) => {
            await browser.rooms.session(room).refresh({ signal });
        },
        createSuccession: (seat) =>
            new RoomDirectorSuccessionRuntime({
                rooms: browser.rooms,
                session: { roomRef: room, snapshot: readSnapshot },
                seat,
                policy: HOST_POLICY,
                compareDeadline,
                appointed: () => {}
            }),
        subscribe: (events) => subscribeRoomEvents(browser, events)
    });
}

function subscribeRoomEvents(
    { rooms, ws, auth }: CreateHostedRoomMoveList.Browser,
    events: HostedRoomMoveList.RoomEvents
): () => void {
    const activity = new BrowserActivity();
    const subscriptions = new SubscriptionScope()
        .add(rooms.onChange(events.roomChanged, { emitCurrent: false }))
        .add(rooms.onPresenceRestore(({ status }) => status === 'restored' && events.connectionReturned()))
        .add(ws.onLifecycle(({ kind }) => {
            if (kind === 'open' || kind === 'connected') {
                events.connectionReturned();
            }
            else if (kind === 'close' || kind === 'disconnected') {
                events.connectionLost();
            }
        }, { emitCurrent: false }))
        .add(auth.onChange(events.sessionChanged, { emitCurrent: false }))
        .add(activity.onChange(() => activity.isActive() && events.pageActivated()));
    return () => subscriptions.unsubscribe();
}
