import { BrowserCallLifecycleRuntime } from '@shared-web/browser/calls/browser-call-lifecycle-runtime.ts';
import { BrowserCallSignalRuntime } from '@shared-web/browser/calls/browser-call-signal-runtime.ts';
import { BrowserDirectorAppointmentRuntime } from '@shared-web/browser/director/browser-director-appointment-runtime.ts';
import { BrowserDirectorRelayRuntime } from '@shared-web/browser/director/browser-director-relay-runtime.ts';
import { BrowserDirectorRelayTransport } from '@shared-web/browser/director/browser-director-relay-transport.ts';
import { BrowserDirectorStatusRuntime } from '@shared-web/browser/director/browser-director-status-runtime.ts';
import type { RallarDirectorFacade } from '@shared-web/browser/director/rallar-director-facade.ts';
import { BrowserRallarPeopleRuntime } from '@shared-web/browser/people/browser-rallar-people-runtime.ts';
import type { RallarPeopleOperations } from '@shared-web/browser/people/rallar-people-contracts.ts';
import type { RallarCallsFacade } from '@shared-web/browser/rallar-calls-facade.ts';
import { createBrowserRallarRooms, type BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import type { RallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import { BrowserRallarStatsRuntime } from '@shared-web/browser/stats/browser-rallar-stats-runtime.ts';
import type { RallarStatsOperations } from '@shared-web/browser/stats/rallar-stats-operations.ts';
import { readConfiguredValue } from '@shared/cache/RepositoryManager.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { subscribeViewInvalidations } from '../api/subscribe-view-invalidations.ts';
import { EnteredRoomRecovery } from '../rooms/entry/entered-room-recovery.ts';

import type { RallarTargetedChannelDefinition } from '../rallar-facade-contract.ts';
import type {
    BrowserMediaComposition,
    BrowserMessagingComposition,
    BrowserRealtimeCoreComposition
} from './browser-communication-composition.ts';
import {
    registerBrowserRoomsLifecycle,
    type RegisterBrowserRoomsLifecycleInput
} from './browser-lifecycle-composition.ts';
import type { BrowserStateComposition, BrowserStateEventComposition } from './browser-runtime-composition.ts';

export interface BrowserRoomsComposition {
    readonly rooms: BrowserRallarRooms;
}

export interface BrowserPeopleStatsComposition {
    readonly people: RallarPeopleOperations;
    readonly stats: RallarStatsOperations;
}

export interface BrowserCallsComposition {
    readonly calls: RallarCallsFacade;
}

export interface BrowserDirectorComposition {
    readonly directorRelays: BrowserDirectorRelayRuntime;
    readonly directorStatus: BrowserDirectorStatusRuntime;
    readonly director: RallarDirectorFacade;
}

export interface CreateBrowserRoomsCompositionInput
    extends Pick<RegisterBrowserRoomsLifecycleInput, 'lifecycle' | 'page'> {
    readonly state: BrowserStateComposition;
    readonly stateEvents: BrowserStateEventComposition;
    readonly messaging: BrowserMessagingComposition;
    readonly realtime: BrowserRealtimeCoreComposition;
    readonly session: RallarSessionController;
    /** The page's relays act in its rooms, so they stop when it leaves them all and outlast what the rooms outlast. */
    readonly directorRelays: Pick<BrowserDirectorRelayRuntime, 'stopAll'>;
}

export interface CreateBrowserPeopleStatsCompositionInput {
    readonly state: BrowserStateComposition;
    readonly stateEvents: BrowserStateEventComposition;
    readonly session: RallarSessionController;
}

export interface CreateBrowserCallsCompositionInput {
    readonly state: BrowserStateComposition;
    readonly messaging: BrowserMessagingComposition;
    readonly realtime: BrowserRealtimeCoreComposition;
    readonly media: BrowserMediaComposition;
    readonly session: RallarSessionController;
}

export interface CreateBrowserDirectorCompositionInput {
    readonly state: BrowserStateComposition;
    readonly messaging: BrowserMessagingComposition;
    readonly session: RallarSessionController;
}

/** The room is lost already, so a state that cannot be read or told, as with blocked storage, does not undo that. */
function publishRoomLoss(state: Pick<BrowserStateComposition, 'stateStore'>, selectedRoomLost: boolean): void {
    if (!selectedRoomLost) {
        return;
    }
    try {
        state.stateStore.emit();
    }
    catch (error) {
        console.error('Error publishing the Rallar state after a room was lost', error);
    }
}

export function createBrowserRoomsComposition(
    input: CreateBrowserRoomsCompositionInput
): BrowserRoomsComposition {
    const recovery = new EnteredRoomRecovery({
        leaving: () =>
            [
                input.state.resolveDefaultRoomRef(),
                // The first room call of a page connects it, and only then is there a cache to read.
                readConfiguredValue(() => input.state.roomStateStore.departureRoom())
            ].filter((room) => room !== undefined),
        entered: () => input.state.roomStateStore.enteredRooms(),
        depart: (room) => {
            input.state.roomStateStore.refuseReturn(room);
            publishRoomLoss(input.state, input.state.roomStateStore.departRoom(room));
        },
        refuse: (room) => publishRoomLoss(input.state, input.state.roomStateStore.refuseReturn(room)),
        departEveryRoom: () => {
            input.directorRelays.stopAll();
            publishRoomLoss(input.state, input.state.roomStateStore.departEveryRoom());
        },
        findSnapshot: (room) => input.state.roomStateStore.findGroupSnapshot(room),
        timers: createDefaultTimers(),
        newPresenceGenerationId: () => crypto.randomUUID(),
        requireSession: input.session.requireSession,
        connect: input.session.acquireConnection,
        readPublicationKey: input.session.readPublicationKey,
        acceptSnapshots: async (restored) => {
            restored.groups.forEach((snapshot) => input.state.roomStateStore.resumeSelection(snapshot));
            await input.state.stateStore.acceptSnapshots(restored);
        }
    });
    registerBrowserRoomsLifecycle({ lifecycle: input.lifecycle, page: input.page, enteredRoomRecovery: recovery });
    input.realtime.wsController.facade.onLifecycle((event) => recovery.onSocket(event.kind), { emitCurrent: false });
    subscribeViewInvalidations({
        browser: { messages: input.messaging.messages, session: input.session.readSession },
        resource: 'room-access',
        changed: (notice) =>
            recovery.observeAccessNotice(
                notice?.resource === 'room-access' ? { ...notice.scope, groupId: notice.groupId } : undefined
            )
    });
    input.state.stateStore.onAfterEmit(() => {
        input.state.roomStateStore.forgetEndedAbsences();
        const context = input.session.readMiddleware();
        if (!context) {
            return;
        }
        recovery.observeRooms(context.session);
        if (context.middleware.heartbeat.groupPresence) {
            recovery.observePresence(context);
        }
    });
    const rooms = createBrowserRallarRooms({
        changeRoom: (groupIds, operation) => recovery.changeRoom(groupIds, operation),
        onPresenceRestore: (listener) => recovery.onRestore(listener),
        stateStore: input.state.roomStateStore,
        roomEvents: input.stateEvents.roomEvents,
        ws: input.realtime.wsController.facade,
        auth: input.session.auth,
        roomLayoutSlots: input.state.roomLayoutSlots,
        messages: input.messaging.messages,
        realtime: input.realtime.realtime,
        connect: input.session.acquireConnection,
        readEarliestServerEpochMs: () => input.session.readMiddleware()?.serverTime.readWindow().right?.earliestEpochMs,
        requireSession: input.session.requireSession,
        readPublicationKey: input.session.readPublicationKey,
        readSession: input.session.readSession,
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveOperationScope: input.session.resolveOperationScope,
        resolveDefaultRoom: input.state.resolveDefaultRoom,
        resolveDefaultRoomRef: input.state.resolveDefaultRoomRef,
        runAuthAwareOperation: input.session.runAuthAwareOperation,
        runRoomLeave: input.session.runRoomLeave,
        withdrawPresence: (room) => {
            const { roomStateStore } = input.state;
            const { currentRoom, shownRoom } = roomStateStore.state();
            const withdrawn = roomStateStore.withdrawPresence(room);
            publishRoomLoss(input.state, !currentRoom && shownRoom !== undefined && !roomStateStore.state().shownRoom);
            return withdrawn;
        },
        departKeptRoom: (room, clearCurrent) =>
            publishRoomLoss(input.state, input.state.roomStateStore.departKeptRoom(room, clearCurrent)),
        acceptSnapshots: async (snapshotInput) => await input.state.stateStore.acceptSnapshots(snapshotInput)
    });
    return { rooms };
}

export function createBrowserPeopleStatsComposition(
    input: CreateBrowserPeopleStatsCompositionInput
): BrowserPeopleStatsComposition {
    const people = new BrowserRallarPeopleRuntime({
        stateStore: input.state.stateStore,
        stateEvents: input.stateEvents.stateEvents,
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveOperationScope: input.session.resolveOperationScope,
        runAuthAwareOperation: input.session.runAuthAwareOperation,
        connect: input.session.acquireConnection,
        acceptSnapshots: async (snapshotInput) => await input.state.stateStore.acceptSnapshots(snapshotInput)
    });
    const stats = new BrowserRallarStatsRuntime({
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveOperationScope: input.session.resolveOperationScope,
        requireSession: input.session.requireSession,
        runAuthAwareOperation: input.session.runAuthAwareOperation
    });
    return {
        people,
        stats
    };
}

export function createBrowserCallsComposition(
    input: CreateBrowserCallsCompositionInput
): BrowserCallsComposition {
    const callLifecycle = new BrowserCallLifecycleRuntime({
        connect: input.session.acquireConnection,
        readMiddleware: input.session.readMiddleware,
        resolveTargetPeerIds: (target) => input.realtime.realtimeTargeted.resolvePeerIds(target),
        createTargetedChannel: <T>(definition: RallarTargetedChannelDefinition) =>
            input.realtime.realtimeTargeted.create<T>(definition),
        rtc: input.realtime.rtc,
        media: input.media.media,
        readSourceStatuses: () => input.media.localMediaSources.readStatuses()
    });
    const callSignals = new BrowserCallSignalRuntime({
        nowMs: Date.now,
        createCallId: () => crypto.randomUUID(),
        connect: async () => {
            await input.session.acquireConnection();
        },
        readSession: input.session.readSession,
        requireSession: input.session.requireSession,
        resolveRoomRef: (room) => input.state.roomStateStore.resolveRoomRef(room),
        resolveTargetPeerIds: (target) => input.realtime.realtimeTargeted.resolvePeerIds(target),
        messages: input.messaging.messages,
        readSourceStatus: (kind) => input.media.localMediaSources.readStatus(kind),
        startCall: async (startInput) => await callLifecycle.start(startInput)
    });
    const calls: RallarCallsFacade = {
        start: async (startInput) => await callLifecycle.start(startInput),
        invite: async (inviteInput) => await callSignals.invite(inviteInput),
        onInvite: (listener) => callSignals.onInvite(listener),
        onSignal: (listener) => callSignals.onSignal(listener)
    };
    return { calls };
}

export function createBrowserDirectorComposition(
    input: CreateBrowserDirectorCompositionInput
): BrowserDirectorComposition {
    const directorStatus = new BrowserDirectorStatusRuntime({
        readWindow: () => input.session.readMiddleware()?.serverTime.readWindow().right,
        roomStateStore: input.state.roomStateStore,
        readSession: input.session.readSession,
        resolveDefaultRoom: input.state.resolveDefaultRoom
    });
    const directorAppointments = new BrowserDirectorAppointmentRuntime({
        roomStateStore: input.state.roomStateStore,
        status: directorStatus,
        requireSession: input.session.requireSession,
        connect: input.session.acquireConnection,
        resolveOperationOptions: input.session.resolveOperationOptions,
        resolveDefaultRoom: input.state.resolveDefaultRoom,
        runAuthAwareOperation: input.session.runAuthAwareOperation,
        acceptSnapshots: async (snapshotInput) => await input.state.stateStore.acceptSnapshots(snapshotInput)
    });
    const relayTransport = new BrowserDirectorRelayTransport({
        messages: input.messaging.messages,
        readSession: input.session.readSession,
        isWebSocketDown: () =>
            input.session.readMiddleware()?.middleware.webSocketQueueBox.readHealth().isOpen === false
    });
    const directorRelays = new BrowserDirectorRelayRuntime({
        status: directorStatus,
        transport: relayTransport,
        messages: input.messaging.messages,
        timers: createDefaultTimers(),
        readSession: input.session.readSession,
        isConnected: () => input.session.readMiddleware() !== undefined
    });
    const director: RallarDirectorFacade = {
        appoint: async (room, options) => await directorAppointments.appoint(room, options),
        resign: async (room, options) => await directorAppointments.resign(room, options),
        status: (room, options) => directorStatus.read(room, options),
        onStatus: (listener) => directorStatus.onStatus(listener),
        createRelay: (config) => directorRelays.create(config)
    };
    input.state.stateStore.onAfterEmit(() => directorStatus.emit());
    return { directorRelays, directorStatus, director };
}
