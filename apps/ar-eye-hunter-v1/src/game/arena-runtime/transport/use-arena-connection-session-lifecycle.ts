import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import { useCallback, useEffect, useRef } from 'react';

import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/rejoin-after-suspension.ts';
import type { RallarDirectorStatus, RallarRoomState, RallarRoomSummary } from '@shared-web/browser/rallar.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { RemotePlayer } from '../../arena-contracts.ts';
import { ARENA_RALLAR_GAME_DATA_CHANNEL_LANES } from '../../rallar-game-match-adapter.ts';
import type { ArenaPresenceNotice } from '../../squad-link.ts';
import type {
    ArenaConnectionState,
    DirectorAttemptSource,
    DirectorAttemptState
} from '../arena-connection-contracts.ts';
import { isArenaPlayerSession, isCurrentArenaSpectator } from '../arena-participation.ts';
import { ARENA_ROOM_SCOPE, arenaRecentRooms, arenaRoomEntry } from '../arena-room-entry.ts';

interface ArenaConnectionSessionLifecycleInput {
    readonly attemptDirectorAppointment: (source: DirectorAttemptSource) => Promise<void>;
    readonly isDirectorAway: (roomId: string) => boolean;
    readonly directorAttemptRef: RefObject<DirectorAttemptState>;
    readonly nowMs: () => number;
    readonly clearRoomScopedArenaState: () => void;
    readonly bumpNetworkGeneration: () => number;
    readonly connectionState: ArenaConnectionState;
    readonly currentNetworkSignal: () => AbortSignal;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setConnectionState: Dispatch<SetStateAction<ArenaConnectionState>>;
    readonly setDirectorStatus: Dispatch<SetStateAction<RallarDirectorStatus>>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
    readonly setPresenceNotices: Dispatch<SetStateAction<readonly ArenaPresenceNotice[]>>;
    readonly setRemotePlayers: Dispatch<SetStateAction<ReadonlyMap<string, RemotePlayer>>>;
    readonly setRoomId: Dispatch<SetStateAction<string | undefined>>;
    readonly setRooms: Dispatch<SetStateAction<readonly RallarRoomSummary[]>>;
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
            await enterArenaAgain(input);
        },
        failed: (error) => showRejoinFailed(input, error)
    });
}

function observeArenaTakeovers(input: ArenaConnectionSessionLifecycleInput): () => void {
    return rallar.ws.onLifecycle((event) => {
        if (event.kind === 'disconnected' && event.reason === CONNECTION_REPLACED_CLOSE.reason) {
            endArenaConnection(input);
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
    const refused = isEntryRefused(arenaRoomEntry.getState().failure);
    const principalId = rallar.session()?.clientId;
    input.bumpNetworkGeneration();
    arenaRoomEntry.stop();
    input.setError(undefined);
    if (refused && input.roomIdRef.current && principalId) {
        arenaRoomEntry.returnTo({ ...ARENA_ROOM_SCOPE, groupId: input.roomIdRef.current }, principalId);
    }
}

/** Another attempt cannot change the answer. */
function isEntryRefused(failure: RallarRoomEntry.Failure | null): boolean {
    return failure !== null && failure.kind !== 'transport' && failure.kind !== 'partial';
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
    if (failure && !isEntryRefused(failure)) {
        throw new Error(failure.message);
    }
    if (start.kind === 'signed-out' || start.roomState.currentRoomId !== input.roomIdRef.current) {
        showArenaLeft(input);
    }
    showArenaStart(input, start);
    if (failure) {
        const createdAtEpochMs = input.nowMs();
        input.setPresenceNotices([{
            id: `rejoin:${createdAtEpochMs}`,
            kind: 'left',
            message: `You are not in an arena. ${failure.message}`,
            createdAtEpochMs
        }]);
    }
}

/** A page hidden during its connect cannot finish it, so that failure is left to `rejoin`. */
async function connectArenaSession(input: ArenaConnectionSessionLifecycleInput, rejoin: () => void): Promise<void> {
    input.setConnectionState('connecting');
    input.setError(undefined);
    const activity = new BrowserActivity();
    let interrupted = !activity.isActive();
    const stopWatching = activity.onChange(() => {
        interrupted ||= !activity.isActive();
    });
    const start = await startArenaSession(input);
    stopWatching();
    if (start.kind === 'failed' && interrupted) {
        rejoin();
    }
    else if (start.kind === 'failed') {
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
            dataChannelLanes: ARENA_RALLAR_GAME_DATA_CHANNEL_LANES,
            signal
        });
        if (isSuperseded()) {
            return { kind: 'superseded' };
        }
        if (!startup.session || !startup.connected) {
            return { kind: 'signed-out' };
        }
        const entry = await arenaRoomEntry.resume();
        if (isSuperseded()) {
            return { kind: 'superseded' };
        }
        const roomState = entry.status === 'entered' ? rallar.rooms.state() : startup.roomState ?? rallar.rooms.state();
        return { kind: 'started', session: startup.session, entry, roomState };
    }
    catch (error) {
        return isSuperseded() ? { kind: 'superseded' } : { kind: 'failed', error: toError(error) };
    }
}

function startArenaSessionSubscriptions(input: ArenaConnectionSessionLifecycleInput): () => void {
    let spectating = isCurrentArenaSpectator();
    const subscriptions = rallar.subscriptions()
        .add(
            rallar.rooms.onChange((state) => {
                const nextSpectating = isCurrentArenaSpectator();
                if (input.roomIdRef.current !== state.currentRoomId || spectating !== nextSpectating) {
                    input.bumpNetworkGeneration();
                    spectating = nextSpectating;
                    input.clearRoomScopedArenaState();
                    input.roomIdRef.current = state.currentRoomId;
                }
                const snapshot = input.arenaSnapshotRef.current;
                if (snapshot) {
                    const players = snapshot.players.filter((player) =>
                        isArenaPlayerSession(state.currentRoom, player.sessionId, input.nowMs())
                    );
                    if (players.length !== snapshot.players.length) {
                        const next = { ...snapshot, players };
                        input.setArenaSnapshot(next);
                    }
                }
                input.setRemotePlayers((previous) =>
                    new Map(
                        [...previous].filter(([sessionId]) =>
                            isArenaPlayerSession(state.currentRoom, sessionId, input.nowMs())
                        )
                    )
                );
                input.setRooms(state.rooms);
                input.setRoomId(state.currentRoomId);
                input.setDirectorStatus(
                    rallar.director.status(state.currentRoomRef)
                );
            })
        )
        .add(
            rallar.director.onStatus((status) => {
                input.setDirectorStatus(status);
            })
        );

    registerArenaSessionTimers(input, subscriptions);
    return () => subscriptions.unsubscribe();
}

function registerArenaSessionTimers(
    input: ArenaConnectionSessionLifecycleInput,
    subscriptions: ReturnType<typeof rallar.subscriptions>
): void {
    const directorPoll = window.setInterval(() => {
        const currentRoomId = input.roomIdRef.current;
        input.setDirectorStatus(rallar.director.status(currentRoomId));
        // A room whose director has left its presence, or stayed in it silent past its grace, is attempted again, at
        // most each read and backing off after an attempt that did not appoint, so a closed director tab leaves the room
        // without a director until its session leaves the room's presence, and a backed-off read later.
        if (
            currentRoomId && input.isDirectorAway(currentRoomId) &&
            input.directorAttemptRef.current.status !== 'pending'
        ) {
            void input.attemptDirectorAppointment('auto');
        }
    }, 1_000);
    subscriptions.add(() => window.clearInterval(directorPoll));

    const prune = window.setInterval(() => {
        const cutoff = input.nowMs() - 10_000;
        input.setRemotePlayers((previous) => {
            const next = new Map(
                [...previous].filter(([, remote]) => remote.lastSeenEpochMs >= cutoff)
            );
            return next.size === previous.size ? previous : next;
        });
    }, 2_000);
    subscriptions.add(() => window.clearInterval(prune));
}
