import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import {
    useCallback,
    useRef
} from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type {
    RallarCreateRoomInput,
    RallarRoomSummary,
    RallarRoomSwitchOperation
} from '@shared-web/browser/rallar.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toRoomEntryFailure } from '@shared-web/browser/rooms/entry/to-room-entry-failure.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupJoinMode, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { QuickJoinGroupResult } from '@shared/api/mutation/group-quick-join.ts';
import { createRallarAiFunnyRoomName, createRallarAiRoomNameSeed } from '@shared/rallar-ai/mod.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { GAME_ROOM_NAME } from '../../arena-contracts.ts';
import type {
    ArenaConnection,
    ArenaConnectionState,
    DirectorAttemptSource
} from '../arena-connection-contracts.ts';
import { ARENA_ROOM_SCOPE, arenaRoomEntry, leaveArena } from '../arena-room-entry.ts';
import { ARENA_ROOM_NAME_THEME } from './arena-room-name-theme.ts';
import {
    OPEN_ARENA_DIRECTORY_QUERY,
    useArenaDirectoryActions,
    type ArenaDirectoryActionsInput
} from './use-arena-directory-actions.ts';

const PREVIOUS_ARENA_KEPT =
    'You are in the arena, but leaving the previous arena failed. Your membership there may remain.';
const ARENA_FULL = 'This arena is full. Choose another one or start your own.';

interface ArenaSessionActionsInput extends ArenaDirectoryActionsInput {
    readonly attemptDirectorAppointment: (source: DirectorAttemptSource) => Promise<void>;
    readonly clearRoomScopedArenaState: () => void;
    readonly connect: () => Promise<void>;
    readonly isNetworkEnabled: () => boolean;
    readonly resetForSignedOutAuth: () => void;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly rooms: readonly RallarRoomSummary[];
    readonly setConnectionState: Dispatch<SetStateAction<ArenaConnectionState>>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
    readonly setLeaving: Dispatch<SetStateAction<boolean>>;
    readonly setSession: Dispatch<SetStateAction<AuthSession | undefined>>;
}

interface ArenaAuthentication {
    readonly mode: 'login' | 'register';
    readonly username: string;
    readonly password: string;
    readonly displayName: string | undefined;
}

export function useArenaSessionActions(
    input: ArenaSessionActionsInput
): Pick<
    ArenaConnection,
    | 'login'
    | 'register'
    | 'logout'
    | 'refreshRooms'
    | 'changeDirectoryOrder'
    | 'createArenaRoom'
    | 'quickJoinArenaRoom'
    | 'joinRoom'
    | 'watchRoom'
    | 'joinAsPlayer'
    | 'leaveRoom'
    | 'appointSelfAsDirector'
> {
    const authentication = useArenaAuthentication(input);
    const directory = useArenaDirectoryActions(input);
    const rooms = useArenaRoomActions(input, directory.refreshRooms);
    const appointSelfAsDirector = useCallback(async () => {
        if (input.isNetworkEnabled()) {
            await input.attemptDirectorAppointment('manual');
        }
    }, [input.attemptDirectorAppointment, input.isNetworkEnabled]);
    return { ...authentication, ...directory, ...rooms, appointSelfAsDirector };
}

function useArenaAuthentication(
    input: ArenaSessionActionsInput
): Pick<ArenaConnection, 'login' | 'register' | 'logout'> {
    const pendingLogoutRef = useRef<Promise<void> | undefined>(undefined);
    const login = useCallback(
        (username: string, password: string) =>
            authenticateArena(
                input,
                { username, password, mode: 'login', displayName: undefined },
                pendingLogoutRef.current
            ),
        [input.connect]
    );
    const register = useCallback(
        (username: string, password: string, displayName?: string) =>
            authenticateArena(input, { username, password, displayName, mode: 'register' }, pendingLogoutRef.current),
        [input.connect]
    );
    const logout = useCallback(() => {
        pendingLogoutRef.current ??= logoutArena(input).finally(() => {
            pendingLogoutRef.current = undefined;
        });
        return pendingLogoutRef.current;
    }, [input.resetForSignedOutAuth]);
    return { login, register, logout };
}

async function logoutArena(input: ArenaSessionActionsInput): Promise<void> {
    input.resetForSignedOutAuth();
    try {
        await rallar.auth.logout();
    }
    catch {
        // The facade already performed local cleanup; revocation is best effort.
    }
    finally {
        input.resetForSignedOutAuth();
    }
}

async function authenticateArena(
    input: ArenaSessionActionsInput,
    authentication: ArenaAuthentication,
    pendingLogout: Promise<void> | undefined
): Promise<void> {
    try {
        if (pendingLogout) {
            await pendingLogout;
        }
        input.setConnectionState('connecting');
        input.setError(undefined);
        const session = authentication.mode === 'login'
            ? await rallar.auth.login({ username: authentication.username, password: authentication.password })
            : await rallar.auth.registerAndLogin({
                username: authentication.username,
                password: authentication.password,
                displayName: authentication.displayName || authentication.username
            });
        input.setSession(session);
        await input.connect();
    }
    catch (error) {
        input.setConnectionState('error');
        input.setError(error instanceof Error ? error.message : String(error));
    }
}

function useArenaRoomActions(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Pick<
    ArenaConnection,
    'createArenaRoom' | 'quickJoinArenaRoom' | 'joinRoom' | 'watchRoom' | 'joinAsPlayer' | 'leaveRoom'
> {
    const createArenaRoom = useCallback(
        (joinMode: GroupJoinMode = 'open', directoryListing?: GroupDirectoryListing) =>
            createAndSelectArenaRoom(input, refreshRooms, {
                joinMode,
                ...(directoryListing === undefined ? {} : { directoryListing })
            }),
        [
            input.sessionRef,
            input.setRoomId,
            input.clearRoomScopedArenaState,
            input.rooms,
            refreshRooms
        ]
    );
    const joinRoom = useCallback((roomId: string) => enterArenaRoom(input, refreshRooms, roomId), [
        input.sessionRef,
        input.setRoomId,
        input.clearRoomScopedArenaState,
        refreshRooms
    ]);
    const quickJoinArenaRoom = useCallback(() => quickJoinArena(input, refreshRooms), [
        input.sessionRef,
        input.setRoomId,
        input.clearRoomScopedArenaState,
        refreshRooms
    ]);
    const watchRoom = useCallback(async (roomId: string) => {
        input.setError(undefined);
        arenaRoomEntry.enter({
            intent: 'join',
            roomRef: { ...ARENA_ROOM_SCOPE, groupId: roomId },
            joinCode: null,
            participation: 'spectator'
        });
        await arenaRoomEntry.resume();
        await refreshRooms();
    }, [input.setError, refreshRooms]);
    const joinAsPlayer = useCallback(() => promoteArenaSpectator(input, refreshRooms), [input.roomIdRef, refreshRooms]);
    const leaveRoom = useCallback(() => leaveArenaRoom(input, refreshRooms), [input.roomIdRef, refreshRooms]);
    return { createArenaRoom, quickJoinArenaRoom, joinRoom, watchRoom, joinAsPlayer, leaveRoom };
}

async function quickJoinArena(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<'joined' | 'unavailable' | undefined> {
    const session = input.sessionRef.current;
    if (!session) {
        return undefined;
    }
    arenaRoomEntry.cancel();
    const isCurrent = () =>
        input.sessionRef.current?.sessionId === session.sessionId &&
        input.sessionRef.current?.clientId === session.clientId;
    input.setError(undefined);
    let result: QuickJoinGroupResult;
    try {
        result = await rallar.rooms.quickJoin({ kind: 'room', q: OPEN_ARENA_DIRECTORY_QUERY });
    }
    catch (error) {
        if (!isCurrent()) {
            return undefined;
        }
        const failure = toError(error);
        const joinedRoom = toJoinedRoomSnapshot(failure, 'quick-join');
        if (!joinedRoom) {
            throw new Error(toArenaEntryRefusal(failure, null), { cause: failure });
        }
        result = { status: 'joined', snapshot: joinedRoom };
        input.setError(PREVIOUS_ARENA_KEPT);
    }
    if (!isCurrent()) {
        return undefined;
    }
    if (result.status === 'joined') {
        adoptArenaRoom(input, result.snapshot.group.groupId);
        await refreshRooms();
    }
    return result.status;
}

function toJoinedRoomSnapshot(error: Error, operation: RallarRoomSwitchOperation): GroupSnapshot | undefined {
    if (
        error.name !== 'RallarRoomSwitchPartialFailureError' ||
        !('operation' in error) || error.operation !== operation || !('joinedRoom' in error)
    ) {
        return undefined;
    }
    try {
        validateAuthoritativeGroupSnapshot(error.joinedRoom);
        return error.joinedRoom;
    }
    catch {
        return undefined;
    }
}

/** The sentences of the room link, except that a full arena is named; `roomRef` is null when the server chose the arena. */
function toArenaEntryRefusal(error: Error, roomRef: GroupRef | null): string {
    return error instanceof ApiHttpError && error.mutationFailure?.code === 'group-full'
        ? ARENA_FULL
        : toRoomEntryFailure(error, roomRef).message;
}

function adoptArenaRoom(input: ArenaSessionActionsInput, roomId: string): void {
    // The room subscription normally adopts first, while previous-room cleanup is still pending.
    if (input.roomIdRef.current !== roomId) {
        input.clearRoomScopedArenaState();
        input.roomIdRef.current = roomId;
        input.setRoomId(roomId);
    }
}

async function createAndSelectArenaRoom(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms'],
    options: Pick<RallarCreateRoomInput, 'joinMode' | 'directoryListing'>
): Promise<GroupSnapshot | undefined> {
    const { sessionRef, rooms } = input;
    const session = sessionRef.current;
    if (!session) {
        return undefined;
    }
    arenaRoomEntry.cancel();
    const displayName = createRallarAiFunnyRoomName({
        baseName: GAME_ROOM_NAME,
        theme: ARENA_ROOM_NAME_THEME,
        seed: createRallarAiRoomNameSeed('ar-eye-hunter'),
        existingNames: rooms.map((room) => room.name)
    });
    input.setError(undefined);
    let snapshot: GroupSnapshot;
    try {
        snapshot = await rallar.rooms.createAndSwitch({
            displayName,
            maxSpectators: 16,
            ...options,
            retention: { mode: 'temporary', reconnectGraceMs: 600_000 }
        });
    }
    catch (error) {
        if (sessionRef.current?.sessionId !== session.sessionId || sessionRef.current?.clientId !== session.clientId) {
            return undefined;
        }
        const joinedRoom = error instanceof Error ? toJoinedRoomSnapshot(error, 'create-and-switch') : undefined;
        if (!joinedRoom) {
            throw error;
        }
        snapshot = joinedRoom;
        input.setError('The new arena is ready, but leaving the previous arena failed. Your membership there remains.');
    }
    if (sessionRef.current?.sessionId !== session.sessionId || sessionRef.current?.clientId !== session.clientId) {
        return undefined;
    }
    adoptArenaRoom(input, snapshot.group.groupId);
    await refreshRooms();
    return snapshot;
}

async function enterArenaRoom(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms'],
    nextRoomId: string
): Promise<void> {
    const { sessionRef } = input;
    const session = sessionRef.current;
    if (!session) {
        return;
    }
    arenaRoomEntry.cancel();
    input.setError(undefined);
    let roomId: string | undefined;
    let notice: string | undefined;
    try {
        roomId = (await rallar.rooms.enter(nextRoomId)).roomId;
    }
    catch (error) {
        const failure = toError(error);
        roomId = toJoinedRoomSnapshot(failure, 'join')?.group.groupId;
        notice = roomId === undefined
            ? toArenaEntryRefusal(failure, { ...ARENA_ROOM_SCOPE, groupId: nextRoomId })
            : PREVIOUS_ARENA_KEPT;
    }
    if (sessionRef.current?.sessionId !== session.sessionId || sessionRef.current?.clientId !== session.clientId) {
        return;
    }
    input.setError(notice);
    if (roomId !== undefined) {
        adoptArenaRoom(input, roomId);
    }
    await refreshRooms();
}

async function promoteArenaSpectator(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<void> {
    const roomId = input.roomIdRef.current;
    const session = input.sessionRef.current;
    if (!roomId || !session) {
        return;
    }
    input.setError(undefined);
    try {
        await rallar.rooms.join(roomId, { participation: 'player' });
        await refreshRooms();
    }
    catch (error) {
        if (input.roomIdRef.current === roomId && input.sessionRef.current === session) {
            input.setError(toArenaEntryRefusal(toError(error), { ...ARENA_ROOM_SCOPE, groupId: roomId }));
        }
    }
}

async function leaveArenaRoom(
    input: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<void> {
    const roomId = input.roomIdRef.current;
    const session = input.sessionRef.current;
    if (!roomId || !session) {
        return;
    }
    input.setError(undefined);
    input.setLeaving(true);
    try {
        await leaveArena(roomId).finally(() => input.setLeaving(false));
    }
    catch (error) {
        if (input.sessionRef.current !== session) {
            return;
        }
        // A refused last owner is out of the arena, though still its member; after any other failure the page stays in.
        if (input.roomIdRef.current === roomId) {
            input.setError(error instanceof Error ? error.message : String(error));
            return;
        }
    }
    await refreshRooms();
}
