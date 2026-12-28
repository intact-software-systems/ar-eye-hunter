import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useEffect, useRef } from 'react';

import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { watchPageInterruption } from '@shared-web/browser/connection/server-clock/watch-page-interruption.ts';
import type { RallarRoomState } from '@shared-web/browser/rallar.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { isRoomEntryRefused } from '@shared-web/browser/rooms/entry/is-room-entry-refused.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import type { ArenaPresenceNotice } from '../../squad-link.ts';
import type { ArenaConnectionState } from '../arena-connection-contracts.ts';
import {
    ARENA_ROOM_SCOPE,
    arenaRecentRooms,
    arenaRoomEntry,
    forgetUntoldArenaLeave,
    stopArenaRoomEntry,
    tellUntoldArenaLeave,
    waitForArenaLeave
} from '../arena-room-entry.ts';
import {
    startArenaSessionSubscriptions,
    type ArenaSessionSubscriptionsInput
} from './start-arena-session-subscriptions.ts';

interface ArenaConnectionSessionLifecycleInput extends ArenaSessionSubscriptionsInput {
    readonly connectionState: ArenaConnectionState;
    readonly currentNetworkSignal: () => AbortSignal;
    /** Dates this page's notices (`useArenaPresenceLifecycle`). */
    readonly nowDeviceEpochMs: () => number;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly setConnectionState: Dispatch<SetStateAction<ArenaConnectionState>>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
    readonly setPresenceNotices: Dispatch<SetStateAction<readonly ArenaPresenceNotice[]>>;
    readonly setSession: Dispatch<SetStateAction<AuthSession | undefined>>;
}

interface ArenaSessionStarted {
    readonly kind: 'started';
    readonly session: AuthSession;
    readonly entry: RallarRoomEntry.State;
    readonly roomState: Pick<RallarRoomState, 'rooms' | 'currentRoomId'>;
}
interface ArenaSessionSignedOut {
    readonly kind: 'signed-out';
}
type ArenaSessionStart =
    | ArenaSessionStarted
    | ArenaSessionSignedOut
    | { readonly kind: 'superseded'; }
    | { readonly kind: 'failed'; readonly error: Error; };

interface ArenaConnectionSessionActions {
    connect(): Promise<void>;
    reconnect(): void;
}

export function useArenaConnectionSessionLifecycle(
    input: ArenaConnectionSessionLifecycleInput
): ArenaConnectionSessionActions {
    const rejoiningRef = useRef<RejoinAfterSuspension | undefined>(undefined);
    const connect = useCallback(() => connectArenaSession(input, () => rejoiningRef.current?.resume()), [
        input.bumpNetworkGeneration,
        input.currentNetworkSignal,
        input.isCurrentNetworkGeneration
    ]);
    const reconnect = useCallback(() => rejoiningRef.current?.resume(), []);
    const signedOut = input.connectionState === 'signed-out';
    // Declared before the effect that connects, so an end of the first connection is heard. A sign-out ends a rejoin.
    useEffect(() => {
        if (signedOut) {
            forgetUntoldArenaLeave();
        }
        const rejoining = startArenaRejoining(input);
        const stopTakeovers = observeArenaTakeovers(input);
        rejoiningRef.current = rejoining;
        return () => {
            rejoining.stop();
            stopTakeovers();
        };
    }, [
        input.bumpNetworkGeneration,
        input.currentNetworkSignal,
        input.isCurrentNetworkGeneration,
        signedOut
    ]);
    useEffect(() => {
        void connect();
        const unsubscribe = rallar.auth.onChange((state) => {
            if (state.session?.guestRoom) {
                void connect();
            }
        }, { emitCurrent: false });
        return () => {
            unsubscribe();
            void arenaRecentRooms.stop();
            arenaRoomEntry.stop();
        };
    }, [connect]);
    useEffect(() => {
        if (input.connectionState !== 'connected') {
            return;
        }
        return startArenaSessionSubscriptions(input);
    }, [input.connectionState]);
    useEffect(() => {
        if (input.connectionState !== 'connected') {
            return;
        }
        return arenaRoomEntry.onChange((state) => {
            if (state.status === 'pending') {
                void arenaRoomEntry.resume();
            }
        });
    }, [input.connectionState]);
    return { connect, reconnect };
}

function startArenaRejoining(input: ArenaConnectionSessionLifecycleInput): RejoinAfterSuspension {
    return startRejoinAfterSuspension({
        ws: rallar.ws,
        suspended: () => {
            endArenaConnection(input);
            input.setConnectionState('rejoining');
        },
        rejoin: async (signal) => {
            signal.addEventListener('abort', () => endArenaConnection(input), { once: true });
            // Room entry reads the saved arena then, and a leave still running decides whether it is the player's.
            await waitForArenaLeave();
            signal.throwIfAborted();
            await enterArenaAgain(input);
        },
        failed: (error) => showRejoinFailed(input, error)
    });
}

function observeArenaTakeovers(input: ArenaConnectionSessionLifecycleInput): () => void {
    return rallar.ws.onLifecycle((event) => {
        if (event.kind === 'disconnected' && event.reason === CONNECTION_REPLACED_CLOSE.reason) {
            endArenaConnection(input);
            forgetUntoldArenaLeave();
            showArenaLeft(input);
            input.setConnectionState('replaced');
        }
    }, { emitCurrent: false });
}

/**
 * Room entry stops, so its next start reads the arena this tab saved and enters it, as a page load does. A refused entry
 * saved an arena its player never got into, so the one they are in is saved over it. The generation ends a connect still
 * running, whose failure this end explains.
 */
function endArenaConnection(input: ArenaConnectionSessionLifecycleInput): void {
    const refused = isRoomEntryRefused(arenaRoomEntry.getState().failure);
    const principalId = rallar.session()?.clientId;
    input.bumpNetworkGeneration();
    stopArenaRoomEntry();
    // Signed out, the page may be saying why (D1320); an attempt to rejoin ends after that.
    if (principalId) {
        input.setError(undefined);
    }
    if (refused && input.roomIdRef.current && principalId) {
        arenaRoomEntry.returnTo({ ...ARENA_ROOM_SCOPE, groupId: input.roomIdRef.current }, principalId);
    }
}

function showArenaLeft(input: ArenaConnectionSessionLifecycleInput): void {
    input.roomIdRef.current = undefined;
    input.setRoomId(undefined);
    input.clearRoomScopedArenaState();
    input.setDirectorStatus(rallar.director.status(undefined));
}

function showRejoinFailed(input: ArenaConnectionSessionLifecycleInput, error: Error): void {
    endArenaConnection(input);
    showArenaLeft(input);
    input.setError(error.message);
    input.setConnectionState('rejoin-failed');
}

/** Connects without an arena when it is closed to its player, who is then told; rejects when it could not connect. */
async function enterArenaAgain(input: ArenaConnectionSessionLifecycleInput): Promise<void> {
    const start = await startArenaSession(input);
    if (start.kind === 'failed') {
        throw start.error;
    }
    if (start.kind === 'superseded') {
        throw new Error('The connection ended before the arena was entered.');
    }
    const failure = start.kind === 'started' ? start.entry.failure : null;
    if (failure && !isRoomEntryRefused(failure)) {
        throw new Error(failure.message, { cause: failure.cause });
    }
    // Room entry names an account only for an arena that was entered, not for an invitation.
    const entered = start.kind === 'started' && start.entry.principalId !== null;
    const hadArena = entered || input.roomIdRef.current !== undefined;
    if (start.kind === 'signed-out' || start.roomState.currentRoomId !== input.roomIdRef.current) {
        showArenaLeft(input);
    }
    showArenaStart(input, start);
    // Another account's arena is none of this player's.
    if (failure && hadArena && failure.kind !== 'account-mismatch') {
        if (entered) {
            arenaRoomEntry.cancel();
        }
        const createdAtEpochMs = input.nowDeviceEpochMs();
        input.setPresenceNotices([{
            id: `rejoin:${createdAtEpochMs}`,
            kind: 'left',
            message: `You are not in an arena. ${failure.message}`,
            createdAtEpochMs
        }]);
    }
}

/** `rejoin` goes on with a connect that failed because the page was hidden, or the server could not serve it then. */
async function connectArenaSession(input: ArenaConnectionSessionLifecycleInput, rejoin: () => void): Promise<void> {
    input.setConnectionState('connecting');
    input.setError(undefined);
    const watch = watchPageInterruption(new BrowserActivity());
    const start = await startArenaSession(input);
    const interrupted = watch.stop();
    if (start.kind === 'failed') {
        if (interrupted || isTemporaryApiFailure(start.error)) {
            rejoin();
            return;
        }
        input.setConnectionState('error');
        input.setError(start.error.message);
    }
    else if (start.kind !== 'superseded') {
        showArenaStart(input, start);
    }
}

function showArenaStart(
    input: ArenaConnectionSessionLifecycleInput,
    start: ArenaSessionStarted | ArenaSessionSignedOut
): void {
    if (start.kind === 'signed-out') {
        input.setConnectionState('signed-out');
        input.setSession(undefined);
        return;
    }
    input.setSession(start.session);
    input.setRooms(start.roomState.rooms);
    input.setRoomId(start.roomState.currentRoomId);
    input.setConnectionState('connected');
}

/** Connects and enters the tab's arena; `superseded` once a later connect, or an end of the connection, overtook it. */
async function startArenaSession(input: ArenaConnectionSessionLifecycleInput): Promise<ArenaSessionStart> {
    const destination = arenaRoomEntry.start();
    void arenaRecentRooms.start();
    const generation = input.bumpNetworkGeneration();
    const signal = input.currentNetworkSignal();
    const isSuperseded = () => !input.isCurrentNetworkGeneration(generation) || signal.aborted;
    try {
        const startup = await rallar.start({
            refreshRooms: destination.status === 'idle',
            signal
        });
        if (isSuperseded()) {
            return { kind: 'superseded' };
        }
        if (!startup.session) {
            return { kind: 'signed-out' };
        }
        const { told, refusal } = await tellUntoldArenaLeave(startup.session.clientId, () => !isSuperseded());
        if (isSuperseded()) {
            return { kind: 'superseded' };
        }
        if (refusal) {
            input.setError(refusal.message);
        }
        const entry = await arenaRoomEntry.resume();
        if (isSuperseded()) {
            return { kind: 'superseded' };
        }
        const roomState = told || entry.status === 'entered'
            ? rallar.rooms.state()
            : startup.roomState ?? rallar.rooms.state();
        return { kind: 'started', session: startup.session, entry, roomState };
    }
    catch (error) {
        return isSuperseded() ? { kind: 'superseded' } : { kind: 'failed', error: toError(error) };
    }
}
