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
import { isApiUnreachable } from '@shared-web/browser/api/read-api-view.ts';
import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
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
import { createRallarAiFunnyRoomName, createRallarAiRoomNameSeed } from '@shared/rallar-ai/mod.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { GAME_ROOM_NAME } from '../../arena-contracts.ts';
import type {
    ArenaConnection,
    ArenaConnectionState,
    DirectorAttemptSource
} from '../arena-connection-contracts.ts';
import {
    ARENA_ROOM_SCOPE,
    arenaRoomEntry,
    keepArena,
    leaveArena,
    leaveArenaUntold,
    waitForArenaLeave
} from '../arena-room-entry.ts';
import type { ArenaMatchHandle } from '../match/create-arena-match-handle.ts';
import { ARENA_ROOM_NAME_THEME } from './arena-room-name-theme.ts';
import {
    OPEN_ARENA_DIRECTORY_QUERY,
    useArenaDirectoryActions,
    type ArenaDirectoryActionsInput
} from './use-arena-directory-actions.ts';
import { useArenaEntryAttempts, type SayArenaEntrySentence } from './use-arena-entry-attempts.ts';

const PREVIOUS_ARENA_KEPT =
    'You are in the arena, but leaving the previous arena failed. Your membership there may remain.';
const ARENA_FULL = 'This arena is full. Choose another one or start your own.';
const NO_ARENA_AVAILABLE = 'No available arena. Try again or create one.';

interface ArenaSessionActionsInput extends ArenaDirectoryActionsInput {
    readonly arenaMatchRef: Readonly<RefObject<ArenaMatchHandle | undefined>>;
    readonly attemptDirectorAppointment: (source: DirectorAttemptSource) => Promise<void>;
    readonly clearRoomScopedArenaState: () => void;
    readonly connect: () => Promise<void>;
    readonly reconnect: () => void;
    readonly isNetworkEnabled: () => boolean;
    readonly resetForSignedOutAuth: () => void;
    readonly roomId: string | undefined;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly rooms: readonly RallarRoomSummary[];
    readonly setConnectionState: Dispatch<SetStateAction<ArenaConnectionState>>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
    readonly setLeaving: Dispatch<SetStateAction<boolean>>;
    readonly setSession: Dispatch<SetStateAction<AuthSession | undefined>>;
}

/** What a press on one of the page's own entry controls works with. */
interface ArenaEntryActionInput extends ArenaSessionActionsInput {
    readonly startEntryAttempt: () => SayArenaEntrySentence;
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
    if (pendingLogout) {
        await pendingLogout;
    }
    input.setConnectionState('connecting');
    input.setError(undefined);
    try {
        input.setSession(await signIn(authentication));
    }
    catch (error) {
        // The connection has not begun, so a refusal is no fault of it.
        input.setConnectionState('signed-out');
        input.setError(toError(error).message);
        return;
    }
    await input.connect();
}

async function signIn({ mode, username, password, displayName }: ArenaAuthentication): Promise<AuthSession> {
    try {
        return mode === 'login'
            ? await rallar.auth.login({ username, password })
            : await rallar.auth.registerAndLogin({ username, password, displayName: displayName || username });
    }
    catch (error) {
        throw toSignInFailure(toError(error));
    }
}

function useArenaRoomActions(
    sessionInput: ArenaSessionActionsInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Pick<
    ArenaConnection,
    'createArenaRoom' | 'quickJoinArenaRoom' | 'joinRoom' | 'watchRoom' | 'joinAsPlayer' | 'leaveRoom'
> {
    const startEntryAttempt = useArenaEntryAttempts(sessionInput);
    const input: ArenaEntryActionInput = { ...sessionInput, startEntryAttempt };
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
        keepArena(roomId);
        arenaRoomEntry.enter({
            intent: 'join',
            roomRef: { ...ARENA_ROOM_SCOPE, groupId: roomId },
            joinCode: null,
            participation: 'spectator'
        });
        await arenaRoomEntry.resume();
        await refreshRooms();
    }, [refreshRooms]);
    const joinAsPlayer = useCallback(() => promoteArenaSpectator(input, refreshRooms), [input.roomIdRef, refreshRooms]);
    const leaveRoom = useCallback(() => leaveArenaRoom(input, refreshRooms), [
        input.connectionState,
        input.roomIdRef,
        refreshRooms
    ]);
    return { createArenaRoom, quickJoinArenaRoom, joinRoom, watchRoom, joinAsPlayer, leaveRoom };
}

/**
 * A director's page sends no more to its room once it has left it, so while `leave` runs no shot or hit waits for a
 * tick. The match itself does the same for every way in through `arenaRoomEntry`.
 */
async function runWithoutCombatTick<T>(
    input: Pick<ArenaSessionActionsInput, 'arenaMatchRef'>,
    leave: () => Promise<T>
): Promise<T> {
    const collectAgain = input.arenaMatchRef.current?.combatTick.suspend();
    try {
        return await leave();
    }
    finally {
        collectAgain?.();
    }
}

async function quickJoinArena(
    input: ArenaEntryActionInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<boolean> {
    const { sessionRef } = input;
    const session = sessionRef.current;
    if (!session) {
        return false;
    }
    arenaRoomEntry.cancel();
    const isCurrent = () =>
        sessionRef.current?.sessionId === session.sessionId && sessionRef.current?.clientId === session.clientId;
    const say = input.startEntryAttempt();
    let roomId: string | undefined;
    let failure: Error | undefined;
    try {
        await waitForArenaLeave();
        if (!isCurrent()) {
            return false;
        }
        const result = await runWithoutCombatTick(
            input,
            () => rallar.rooms.quickJoin({ kind: 'room', q: OPEN_ARENA_DIRECTORY_QUERY })
        );
        roomId = result.status === 'joined' ? result.snapshot.group.groupId : undefined;
    }
    catch (error) {
        failure = toError(error);
        roomId = toJoinedRoomSnapshot(failure, 'quick-join')?.group.groupId;
    }
    if (!isCurrent()) {
        return false;
    }
    if (roomId === undefined) {
        say(failure ? toArenaEntryRefusal(failure, null) : NO_ARENA_AVAILABLE);
        return false;
    }
    adoptArenaRoom(input, roomId);
    if (failure) {
        say(PREVIOUS_ARENA_KEPT);
    }
    await refreshRooms();
    return true;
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

function toArenaCreationRefusal(error: Error): string {
    return error.name === 'RallarRoomJoinPartialFailureError'
        ? 'The arena was created, but connecting failed. Refresh your rooms and select it to retry.'
        : 'Could not create the arena. Check your connection and try again.';
}

function adoptArenaRoom(input: ArenaSessionActionsInput, roomId: string): void {
    keepArena(roomId);
    // The room subscription normally adopts first, while previous-room cleanup is still pending.
    if (input.roomIdRef.current !== roomId) {
        input.clearRoomScopedArenaState();
        input.roomIdRef.current = roomId;
        input.setRoomId(roomId);
    }
}

async function createAndSelectArenaRoom(
    input: ArenaEntryActionInput,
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
    const say = input.startEntryAttempt();
    let snapshot: GroupSnapshot;
    try {
        snapshot = await runWithoutCombatTick(input, () =>
            rallar.rooms.createAndSwitch({
                displayName,
                maxSpectators: 16,
                ...options,
                retention: { mode: 'temporary', reconnectGraceMs: 600_000 }
            }));
    }
    catch (error) {
        if (sessionRef.current?.sessionId !== session.sessionId || sessionRef.current?.clientId !== session.clientId) {
            return undefined;
        }
        const failure = toError(error);
        const joinedRoom = toJoinedRoomSnapshot(failure, 'create-and-switch');
        if (!joinedRoom) {
            say(toArenaCreationRefusal(failure));
            throw error;
        }
        snapshot = joinedRoom;
        adoptArenaRoom(input, snapshot.group.groupId);
        say('The new arena is ready, but leaving the previous arena failed. Your membership there remains.');
    }
    if (sessionRef.current?.sessionId !== session.sessionId || sessionRef.current?.clientId !== session.clientId) {
        return undefined;
    }
    adoptArenaRoom(input, snapshot.group.groupId);
    await refreshRooms();
    return snapshot;
}

async function enterArenaRoom(
    input: ArenaEntryActionInput,
    refreshRooms: ArenaConnection['refreshRooms'],
    nextRoomId: string
): Promise<void> {
    const { sessionRef } = input;
    const session = sessionRef.current;
    if (!session) {
        return;
    }
    const isCurrent = () =>
        sessionRef.current?.sessionId === session.sessionId && sessionRef.current?.clientId === session.clientId;
    arenaRoomEntry.cancel();
    keepArena(nextRoomId);
    const say = input.startEntryAttempt();
    let roomId: string | undefined;
    let failure: Error | undefined;
    try {
        await waitForArenaLeave();
        if (!isCurrent()) {
            return;
        }
        roomId = (await runWithoutCombatTick(input, () => rallar.rooms.enter(nextRoomId))).roomId;
    }
    catch (error) {
        failure = toError(error);
        roomId = toJoinedRoomSnapshot(failure, 'join')?.group.groupId;
    }
    if (!isCurrent()) {
        return;
    }
    if (roomId !== undefined) {
        adoptArenaRoom(input, roomId);
    }
    if (failure) {
        say(
            roomId === undefined
                ? toArenaEntryRefusal(failure, { ...ARENA_ROOM_SCOPE, groupId: nextRoomId })
                : PREVIOUS_ARENA_KEPT
        );
    }
    await refreshRooms();
}

async function promoteArenaSpectator(
    input: ArenaEntryActionInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<void> {
    const roomId = input.roomIdRef.current;
    const session = input.sessionRef.current;
    if (!roomId || !session) {
        return;
    }
    // Takes back its message only: an entered arena is returned to after a reload, and a preview stays open.
    if (arenaRoomEntry.getState().status === 'failed') {
        arenaRoomEntry.cancel();
    }
    const say = input.startEntryAttempt();
    try {
        await rallar.rooms.join(roomId, { participation: 'player' });
    }
    catch (error) {
        if (input.sessionRef.current !== session) {
            return;
        }
        say(toArenaEntryRefusal(toError(error), { ...ARENA_ROOM_SCOPE, groupId: roomId }));
    }
    await refreshRooms();
}

async function leaveArenaRoom(
    input: ArenaEntryActionInput,
    refreshRooms: ArenaConnection['refreshRooms']
): Promise<void> {
    const roomId = input.roomIdRef.current;
    const session = input.sessionRef.current;
    if (!roomId || !session) {
        return;
    }
    // Leaving takes back the last message, and silences an attempt whose answer is still to come.
    input.startEntryAttempt();
    const leave = { roomId, clientId: session.clientId };
    if (input.connectionState === 'rejoining' || !rallar.ws.status().isOpen) {
        // The players a direct connection still reaches; starting the way back ends this match's sends.
        input.arenaMatchRef.current?.combatTick.publishOpen();
        showLeftWhileAway(input);
        leaveArenaUntold(leave);
        return;
    }
    input.setLeaving(true);
    try {
        // A socket can count as open for a while after the network was lost.
        const standsAfter = (failure: Error) =>
            input.roomIdRef.current === roomId && (!rallar.ws.status().isOpen || isApiUnreachable(failure));
        const end = await runWithoutCombatTick(input, () => leaveArena(leave, standsAfter)).finally(() =>
            input.setLeaving(false)
        );
        if (end === 'untold') {
            showLeftWhileAway(input);
            return;
        }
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

/**
 * Starts the way back anew. The platform reconnects its socket for minutes before it says that the connection was lost,
 * and returns its player to the arena; so does an attempt that is already entering it.
 */
function showLeftWhileAway(input: ArenaSessionActionsInput): void {
    input.roomIdRef.current = undefined;
    input.setRoomId(undefined);
    input.clearRoomScopedArenaState();
    input.reconnect();
}
