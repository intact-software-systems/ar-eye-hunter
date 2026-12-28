import {
    BrowserFacadeRuntimeState,
    type RallarAuthRuntimePort,
    type RallarBrowserFacadeRuntimeContext,
    type RallarConnectionRuntimePort,
    type RallarStateRuntimePort
} from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import {
    createDefaultPublicationKeyStore
} from '@shared-web/browser/composition/create-default-publication-key-store.ts';
import {
    browserTransportRuntime,
    type BrowserTransportRuntimePort
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { RallarPageReloadFacade } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import {
    createRallarStateEvents,
    type RallarStateEventsPort
} from '@shared-web/browser/people/browser-rallar-people-events.ts';
import type { RallarDefaults } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import {
    createRoomLayoutSlots,
    type RallarRoomLayoutSlotsPort
} from '@shared-web/browser/rooms/formation/room-layout-slots.ts';
import { readServedReplacedNeighborPeerIds } from '@shared-web/browser/rooms/read-served-replaced-neighbor-peer-ids.ts';
import {
    createRoomEvents,
    type RallarRoomEventsPort
} from '@shared-web/browser/rooms/room-events.ts';
import {
    resolveBrowserRoomTransportTarget,
    type BrowserRoomTransportTarget
} from '@shared-web/browser/rooms/room-group-state-translation.ts';
import {
    RoomStateStore,
    type RallarRoomStateStorePort
} from '@shared-web/browser/rooms/room-state-store.ts';
import { subscribeRoomTransportTarget } from '@shared-web/browser/rooms/room-transport-target-observation.ts';
import { browserTabSession, type BrowserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';
import {
    createRallarLifecycleCoordinator,
    type RallarLifecycleCoordinator
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { RallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import {
    createRallarStateCacheReadPort,
    RallarStateStore,
    type RallarStatePort
} from '@shared-web/browser/state-cache/rallar-state-store.ts';
import {
    createBrowserWebSocketInbox,
    type BrowserWebSocketInbox
} from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { PublicationKeyStore } from '@shared/signature/publication-key-store.ts';

export interface BrowserRuntimeFoundation {
    readonly runtime: RallarBrowserFacadeRuntimeContext;
    readonly connectionRuntime: RallarConnectionRuntimePort;
    readonly stateRuntime: RallarStateRuntimePort;
    readonly authRuntime: RallarAuthRuntimePort;
    readonly lifecycle: RallarLifecycleCoordinator;
    readonly transportRuntime: BrowserTransportRuntimePort;
    /** The transport runtime's reload state, which its connects feed. */
    readonly pageReload: RallarPageReloadFacade;
    /** The WebCrypto for publication signing and verification; the default foundation reads the page's. */
    readonly subtle: SubtleCrypto | undefined;
    /** Where the pages of a session, this one among them, share the session's key pair. */
    readonly publicationKeyStore: PublicationKeyStore;
    /** The page's pin of the session its tab runs as, which every send-time read of the session goes through. */
    readonly tabSession: BrowserTabSession;
}

export interface BrowserStateComposition {
    readonly stateStore: RallarStatePort;
    readonly roomStateStore: RallarRoomStateStorePort;
    readonly roomLayoutSlots: RallarRoomLayoutSlotsPort;
    readonly readDefaults: () => RallarDefaults | undefined;
    readonly resolveDefaultRoomRef: () => GroupRef | undefined;
    readonly resolveDefaultRoom: () => string | GroupRef | undefined;
    readonly resolveRoomTransportTarget: (
        room: string | GroupRef
    ) => BrowserRoomTransportTarget;
    readonly subscribeRoomTransportTarget: (
        room: string | GroupRef,
        listener: () => void | Promise<void>
    ) => RallarUnsubscribe;
}

export interface BrowserStateEventComposition {
    readonly wsInbox: BrowserWebSocketInbox;
    readonly roomEvents: RallarRoomEventsPort;
    readonly stateEvents: RallarStateEventsPort;
}

export interface CreateBrowserRuntimeFoundationInput {
    readonly subtle: SubtleCrypto | undefined;
    readonly publicationKeyStore: PublicationKeyStore;
}

export interface CreateBrowserStateCompositionInput {
    readonly runtime: RallarBrowserFacadeRuntimeContext;
    readonly stateRuntime: RallarStateRuntimePort;
    readonly tabSession: BrowserTabSession;
}

export interface CreateBrowserStateEventCompositionInput {
    readonly connectionRuntime: RallarConnectionRuntimePort;
    readonly session: RallarSessionController;
}

export function createDefaultBrowserRuntimeFoundation(): BrowserRuntimeFoundation {
    return createBrowserRuntimeFoundation({
        subtle: globalThis.crypto?.subtle,
        publicationKeyStore: createDefaultPublicationKeyStore()
    });
}

export function createBrowserRuntimeFoundation(input: CreateBrowserRuntimeFoundationInput): BrowserRuntimeFoundation {
    const transportRuntime = browserTransportRuntime;
    const runtime = new BrowserFacadeRuntimeState(transportRuntime);
    const connectionRuntime: RallarConnectionRuntimePort = {
        readConnectState: runtime.readConnectState,
        setConnectState: runtime.setConnectState,
        readMiddleware: runtime.readMiddleware,
        requireMiddleware: runtime.requireMiddleware,
        setDefaults: runtime.setDefaults,
        defaults: runtime.defaults,
        readDefaults: runtime.readDefaults,
        readDefaultScope: runtime.readDefaultScope,
        resolveOperationScope: runtime.resolveOperationScope,
        resolveOperationOptions: runtime.resolveOperationOptions
    };
    const stateRuntime: RallarStateRuntimePort = {
        readStateCacheUnsubscribe: runtime.readStateCacheUnsubscribe,
        setStateCacheUnsubscribe: runtime.setStateCacheUnsubscribe,
        currentRoomRef: runtime.currentRoomRef,
        setCurrentRoom: runtime.setCurrentRoom,
        clearCurrentRoomIfMatches: runtime.clearCurrentRoomIfMatches,
        readDefaultScope: runtime.readDefaultScope,
        resolveOperationScope: runtime.resolveOperationScope
    };
    const authRuntime: RallarAuthRuntimePort = {
        setAuthExpiryTimer: runtime.setAuthExpiryTimer,
        clearAuthExpiryTimer: runtime.clearAuthExpiryTimer,
        readAuthEndPromise: runtime.readAuthEndPromise,
        setAuthEndPromise: runtime.setAuthEndPromise,
        endedAuthSessionKeys: runtime.endedAuthSessionKeys
    };
    return {
        runtime,
        connectionRuntime,
        stateRuntime,
        authRuntime,
        lifecycle: createRallarLifecycleCoordinator(),
        transportRuntime,
        pageReload: transportRuntime.pageReload,
        subtle: input.subtle,
        publicationKeyStore: input.publicationKeyStore,
        tabSession: browserTabSession
    };
}

export function createBrowserStateComposition(
    input: CreateBrowserStateCompositionInput
): BrowserStateComposition {
    const stateCache = createRallarStateCacheReadPort();
    const roomLayoutSlots = createRoomLayoutSlots();
    const readSession = (): AuthSession | undefined => input.tabSession.readUnlessBlocked();
    const roomStateStore = new RoomStateStore({
        runtime: input.stateRuntime,
        readSession,
        stateCache
    });
    const stateStore = new RallarStateStore({
        runtime: input.stateRuntime,
        roomStateStore,
        stateCache
    });
    const readDefaults = input.runtime.readDefaults;
    const resolveDefaultRoomRef = (): GroupRef | undefined => {
        const defaultRoom = readDefaults()?.room;
        if (!defaultRoom) {
            return undefined;
        }
        return (
            defaultRoom.roomRef ??
                (defaultRoom.roomId
                    ? roomStateStore.resolveGroupRefFromRoomId(defaultRoom.roomId)
                    : undefined)
        );
    };
    const resolveDefaultRoom = (): string | GroupRef | undefined =>
        resolveDefaultRoomRef() ?? readDefaults()?.room?.roomId;
    return {
        stateStore,
        roomStateStore,
        roomLayoutSlots,
        readDefaults,
        resolveDefaultRoomRef,
        resolveDefaultRoom,
        resolveRoomTransportTarget: (room) => {
            const snapshot = roomStateStore.findGroupSnapshot(room);
            const acceptedOverlay = snapshot && roomLayoutSlots.readAccepted(snapshot.group);
            const connected = input.runtime.readMiddleware();
            return resolveBrowserRoomTransportTarget({
                sessionId: readSession()?.sessionId,
                snapshot,
                acceptedOverlay,
                replacedNeighborPeerIds: connected && snapshot && acceptedOverlay
                    ? readServedReplacedNeighborPeerIds(connected, snapshot, acceptedOverlay)
                    : []
            });
        },
        subscribeRoomTransportTarget: (room, listener) =>
            subscribeRoomTransportTarget(
                {
                    room,
                    stateStore: roomStateStore,
                    slots: roomLayoutSlots
                },
                listener
            )
    };
}

export function createBrowserStateEventComposition(
    input: CreateBrowserStateEventCompositionInput
): BrowserStateEventComposition {
    const wsInbox = createBrowserWebSocketInbox({
        readMiddleware: input.connectionRuntime.readMiddleware
    });
    const roomEvents = createRoomEvents({
        wsInbox,
        readDefaultScope: input.session.readDefaultScope,
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveOperationScope: input.session.resolveOperationScope,
        runAuthAwareOperation: input.session.runAuthAwareOperation
    });
    const stateEvents = createRallarStateEvents({
        wsInbox,
        readDefaultScope: input.session.readDefaultScope,
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveOperationScope: input.session.resolveOperationScope,
        runAuthAwareOperation: input.session.runAuthAwareOperation
    });
    return { wsInbox, roomEvents, stateEvents };
}
