import {
    hasUnfinishedRelicParticipation,
    RELIC_TOPICS,
    RELIC_TYPES,
    type RelicServerEvent
} from '@relic-hunters/mod.ts';
import { relicPlayerId } from '@relic-hunters/src/relic-tournament-participation.ts';
import { subscribeViewRecovery } from '@shared-web/browser/api/subscribe-view-recovery.ts';
import { toSignInFailureWithoutCodeField } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import {
    rallar,
    type RallarJoinRoomOptions,
    type RallarUnsubscribe
} from '@shared-web/browser/rallar.ts';
import { RallarRoomDirectory } from '@shared-web/browser/rooms/directory/rallar-room-directory.ts';
import { isRoomLeftByLastOwner } from '@shared-web/browser/rooms/entry/is-room-left-by-last-owner.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarRoomMove } from '@shared-web/browser/rooms/move/rallar-room-move.ts';
import { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';
import { readRallarGameSessionParticipation } from '@shared-web/game/match/rallar-game-participation.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type {
    GroupJoinMode,
    GroupRef,
    GroupSnapshot
} from '@shared/api/group-types.ts';
import { createRallarAiRoomNameSeed } from '@shared/rallar-ai/rallar-ai-room-names.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    fetchRelicSnapshot,
    initializeRelicGame,
    resetRelicGame,
    sendRelicCommand
} from './api.ts';
import { createRelicAuthorityClientBridge } from './rallar-game-authority-adapter.ts';
import type { RelicHuntersRuntime } from './relic-hunters-runtime.ts';
import { changeRelicRoom, type RelicRoomChangeDependencies } from './runtime/change-relic-room.ts';
import { RelicExpeditionParticipation } from './runtime/relic-expedition-participation.ts';
import { sendRelicWsCommand } from './send-relic-ws-command.ts';
import { subscribeRelicHunterEvents } from './subscribe-relic-hunter-events.ts';
import { subscribeRelicRoundTransitions } from './subscribe-relic-round-transitions.ts';

export const RELIC_ROOM_SCOPE = { applicationId: 'rallar-server', workspaceId: 'default' };
const SNAPSHOT_CHANNEL = { topicId: RELIC_TOPICS.snapshot, typeId: RELIC_TYPES.snapshot };

/** The browser facade owns admission and transport; the runtime owns the expedition page lifecycle. */
export function browserRelicRuntimeDeps(): RelicHuntersRuntime.Dependencies {
    const expeditionParticipation = new RelicExpeditionParticipation({
        createRequestId: () => crypto.randomUUID(),
        data: rallar.data,
        withParticipationLock: withRelicParticipationLock,
        sendRestCommand: sendRelicCommand,
        fetchSnapshot: fetchRelicSnapshot
    });
    const roomChange = createDefaultRelicRoomChangeDependencies(expeditionParticipation);
    const authority = createRelicAuthorityClientBridge(rallar);
    return {
        createRequestId: () => crypto.randomUUID(),
        withParticipationLock: withRelicParticipationLock,
        data: rallar.data,
        ...createRelicRoomCapabilities(roomChange),
        timers: createDefaultTimers(),
        serverClock: rallar,
        restoreSession: () => rallar.auth.restore(),
        login: (username, password) => rallar.auth.login({ username, password }).catch(rejectSignIn),
        register: (username, password, displayName) =>
            rallar.auth.registerAndLogin({ username, password, displayName: displayName || username })
                .catch(rejectSignIn),
        logout: () => rallar.auth.logout(),
        activity: new BrowserActivity(),
        isSocketOpen: () => rallar.ws.status().isOpen,
        onSocketLifecycle: (listener) => rallar.ws.onLifecycle(listener, { emitCurrent: false }),
        startRejoining: (input) => startRejoinAfterSuspension({ ...input, ws: rallar.ws }),
        roomScope: RELIC_ROOM_SCOPE,
        onAuthChange: (listener) => rallar.auth.onChange(listener, { emitCurrent: true }),
        start: (options) => rallar.start(options),
        subscriptions: () => rallar.subscriptions(),
        roomState: () => rallar.rooms.state(),
        refreshRooms: () => rallar.rooms.refresh(),
        waitForPresence: (roomId, options) =>
            rallar.rooms.waitForPresence({ ...RELIC_ROOM_SCOPE, groupId: roomId }, options),
        onRoomsChange: (handler) => rallar.rooms.onChange(handler),
        onSnapshotMessage: subscribeToServerSnapshots,
        onAuthoritySnapshotMessage: (handler) => authority.start(handler),
        onSnapshotRecovery: (changed) => subscribeViewRecovery({ browser: rallar, rooms: rallar.rooms, changed }),
        onRoundTransitionMessage: (roomId, subscription) =>
            subscribeRelicRoundTransitions(rallar, roomId, subscription),
        onHunterEventMessage: (roomId, subscription) => subscribeRelicHunterEvents(rallar, roomId, subscription),
        authorityStatus: () => authority.status(),
        publishRtcSnapshot: (snapshot) => authority.publishSnapshotRepair(snapshot),
        createRoomNameSeed: () => createRallarAiRoomNameSeed('relic-hunters'),
        createRoom: (displayName, joinMode, directoryListing) =>
            changeRelicRoom(roomChange, () => createRelicRoom(displayName, joinMode, directoryListing)),
        joinRoom: async (roomId, participation) => {
            await changeRelicRoom(
                roomChange,
                () =>
                    joinRelicRoom({ ...RELIC_ROOM_SCOPE, groupId: roomId }, {
                        ...(participation === 'preserve' ? {} : { participation }),
                        leaveCurrent: true
                    }),
                roomId
            );
        },
        leaveRoom: leaveRelicRoom,
        initializeGame: (roomId) => initializeRelicGame(roomId),
        fetchSnapshot: (roomId) => fetchRelicSnapshot(roomId),
        sendWsCommand: (roomId, command) => sendRelicWsCommand(rallar, roomId, command),
        sendRestCommand: sendRelicCommand,
        resetGame: (roomId) => resetRelicGame(roomId)
    };
}

/**
 * Only the configured authority may publish the current room's public snapshot. A lost server time ends the connection,
 * so a snapshot refused while this page's lease cannot be judged is read again once the socket reopens
 * (`onSnapshotRecovery`).
 */
function subscribeToServerSnapshots(handler: (event: RelicServerEvent) => void): RallarUnsubscribe {
    return rallar.messages.ws.onMessage<RelicServerEvent>(SNAPSHOT_CHANNEL, (message) => {
        const state = rallar.rooms.state();
        const target = readALTargetGroupRef(message.raw);
        const serverPeerId = rallar.serverPeerId();
        const session = rallar.auth.restore();
        if (
            serverPeerId && message.senderId === serverPeerId && target && state.currentRoomRef &&
            isSameGroupRef(target, state.currentRoomRef) && session &&
            readRallarGameSessionParticipation(state.currentRoom, session.sessionId, rallar).status === 'present'
        ) {
            handler(message.payload);
        }
    });
}

function createRelicRoom(
    displayName: string,
    joinMode: GroupJoinMode,
    directoryListing?: GroupDirectoryListing
): Promise<GroupSnapshot> {
    return rallar.rooms.createAndSwitch({
        displayName,
        maxMembers: 4,
        maxSpectators: 16,
        joinMode,
        directoryListing,
        retention: { mode: 'temporary', reconnectGraceMs: 600_000 }
    });
}

/** Watching is admission, not an implicit exit for another live tab of the same hunter. */
async function joinRelicRoom(roomRef: GroupRef, options: RallarJoinRoomOptions): Promise<GroupSnapshot> {
    if (options.participation === 'spectator') {
        const session = rallar.session();
        const state = await rallar.rooms.refresh();
        if (
            options.signal?.aborted || !session || rallar.session()?.sessionId !== session.sessionId ||
            rallar.session()?.clientId !== session.clientId
        ) {
            throw new Error('Room entry changed while checking expedition participation.');
        }
        const room = state.rooms.find((candidate) => isSameGroupRef(candidate.roomRef, roomRef))?.snapshot;
        const member = room?.members.find((candidate) =>
            candidate.principalId === session?.clientId && candidate.status === 'active'
        );
        if (session && room && member && member.role !== 'spectator') {
            const playerIds = new Set([
                session.sessionId,
                ...room.activeSessions.filter((presence) =>
                    presence.principalId === session.clientId &&
                    readRallarGameSessionParticipation(room, presence.sessionId, rallar).status !== 'absent'
                ).map((presence) => presence.sessionId)
            ]);
            const signal = options.signal
                ? AbortSignal.any([options.signal, AbortSignal.timeout(10_000)])
                : AbortSignal.timeout(10_000);
            const snapshot = await fetchRelicSnapshot(roomRef.groupId, signal);
            if (
                signal.aborted || rallar.session()?.sessionId !== session.sessionId ||
                rallar.session()?.clientId !== session.clientId
            ) {
                throw new Error('Room entry changed while checking expedition participation.');
            }
            playerIds.add(relicPlayerId(snapshot?.tournament?.binding ?? null, session));
            if ([...playerIds].some((playerId) => hasUnfinishedRelicParticipation(snapshot, playerId))) {
                throw new Error('Leave the expedition room before watching another expedition.');
            }
        }
    }
    return await rallar.rooms.join(roomRef, options);
}

function withRelicParticipationLock<T>(roomId: string, sessionId: string, run: () => Promise<T>): Promise<T> {
    return navigator.locks.request(`relic-expedition:${JSON.stringify([roomId, sessionId])}`, run);
}

function createDefaultRelicRoomChangeDependencies(
    participation: RelicExpeditionParticipation
): RelicRoomChangeDependencies {
    return {
        session: () => rallar.session(),
        currentRoomId: () => rallar.rooms.state().currentRoomId,
        withParticipationLock: withRelicParticipationLock,
        participation,
        fetchSnapshot: (roomId) => fetchRelicSnapshot(roomId)
    };
}

/** Every leave of the room. Its error is a sentence for the player, who is then still in it. */
async function leaveRelicRoom(roomId: string): Promise<void> {
    try {
        await rallar.rooms.leave({ roomRef: { ...RELIC_ROOM_SCOPE, groupId: roomId } });
    }
    catch (error) {
        if (isRoomLeftByLastOwner(rallar.rooms, roomId, toError(error))) {
            return;
        }
        throw new Error('The server did not confirm that you left the room. Try again.', { cause: error });
    }
}

function createRelicRoomCapabilities(
    roomChange: RelicRoomChangeDependencies
): Pick<RelicHuntersRuntime.Dependencies, 'roomEntry' | 'recentRooms' | 'roomMove' | 'directory'> {
    const roomEntry = RallarRoomEntry.createBrowser({
        auth: rallar.auth,
        session: () => rallar.session(),
        rooms: {
            onChange: (handler, options) => rallar.rooms.onChange(handler, options),
            join: (roomRef, options) =>
                changeRelicRoom(roomChange, () => joinRelicRoom(roomRef, options), roomRef.groupId)
        }
    }, { scope: RELIC_ROOM_SCOPE });
    const recentRooms = RallarRecentRooms.createBrowser(rallar, roomEntry, { scope: RELIC_ROOM_SCOPE });
    return {
        roomEntry,
        recentRooms,
        roomMove: RallarRoomMove.createBrowser(
            rallar,
            (destination, run) => changeRelicRoom(roomChange, run, destination.groupId),
            { scope: RELIC_ROOM_SCOPE }
        ),
        directory: RallarRoomDirectory.createBrowser(rallar, {
            scope: RELIC_ROOM_SCOPE,
            request: { kind: 'room', q: 'relic hunters', limit: 50, includeEmpty: false, order: 'online-members' },
            refreshIntervalMs: 30_000,
            timeoutMs: 10_000,
            maxAttempts: 1
        })
    };
}

function rejectSignIn(error: Error): never {
    throw toSignInFailureWithoutCodeField(error, 'New accounts are not made here. Log in with an account you have.');
}
