import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import { useCallback, useEffect } from 'react';

import type { RallarDirectorStatus, RallarRoomSummary } from '@shared-web/browser/rallar.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { RemotePlayer } from '../../arena-contracts.ts';
import { ARENA_RALLAR_GAME_DATA_CHANNEL_LANES } from '../../rallar-game-match-adapter.ts';
import type {
    ArenaConnectionEnd,
    ArenaConnectionState,
    DirectorAttemptSource,
    DirectorAttemptState
} from '../arena-connection-contracts.ts';
import { toArenaConnectionEnd } from '../arena-connection-end.ts';
import { isArenaPlayerSession, isCurrentArenaSpectator } from '../arena-participation.ts';
import { arenaRecentRooms, arenaRoomEntry } from '../arena-room-entry.ts';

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
    readonly arenaSnapshotRef: RefObject<ArenaSnapshot | undefined>;
    readonly setArenaSnapshot: Dispatch<SetStateAction<ArenaSnapshot | undefined>>;
    readonly setRemotePlayers: Dispatch<SetStateAction<ReadonlyMap<string, RemotePlayer>>>;
    readonly setRoomId: Dispatch<SetStateAction<string | undefined>>;
    readonly setRooms: Dispatch<SetStateAction<readonly RallarRoomSummary[]>>;
    readonly setSession: Dispatch<SetStateAction<AuthSession | undefined>>;
}

interface ArenaConnectionSessionActions {
    connect(): Promise<void>;
    reconnect(): Promise<void>;
}

export function useArenaConnectionSessionLifecycle(
    input: ArenaConnectionSessionLifecycleInput
): ArenaConnectionSessionActions {
    const connectionInputs = [
        input.bumpNetworkGeneration,
        input.currentNetworkSignal,
        input.isCurrentNetworkGeneration
    ];
    const connect = useCallback(() => connectArenaSession(input, 'error'), connectionInputs);
    // A failed reconnect leaves the tab ended, so its player can ask again.
    const reconnect = useCallback(() => connectArenaSession(input, 'lost'), connectionInputs);
    // Declared before the effect that connects, so an end of the first connection is heard.
    useEffect(() =>
        rallar.ws.onLifecycle((event) => {
            const end = toArenaConnectionEnd(event);
            if (end) {
                endArenaConnection(input, end);
            }
        }, { emitCurrent: false }), [input.bumpNetworkGeneration, input.clearRoomScopedArenaState]);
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

/**
 * Leaves the arena on screen as well as on the wire. Room entry stops, so its next start reads the tab's saved arena
 * and enters it, as a page load does; the generation ends a connect still running, whose failure this end explains.
 */
function endArenaConnection(input: ArenaConnectionSessionLifecycleInput, end: ArenaConnectionEnd): void {
    input.bumpNetworkGeneration();
    arenaRoomEntry.stop();
    void arenaRecentRooms.stop();
    input.roomIdRef.current = undefined;
    input.setRoomId(undefined);
    input.clearRoomScopedArenaState();
    input.setDirectorStatus(rallar.director.status(undefined));
    input.setError(undefined);
    input.setConnectionState(end);
}

async function connectArenaSession(
    input: ArenaConnectionSessionLifecycleInput,
    failureState: 'error' | 'lost'
): Promise<void> {
    const destination = arenaRoomEntry.start();
    void arenaRecentRooms.start();
    const generation = input.bumpNetworkGeneration();
    const signal = input.currentNetworkSignal();
    input.setConnectionState('connecting');
    input.setError(undefined);

    try {
        const startup = await rallar.start({
            refreshRooms: destination.status === 'idle',
            dataChannelLanes: ARENA_RALLAR_GAME_DATA_CHANNEL_LANES,
            signal
        });
        if (!input.isCurrentNetworkGeneration(generation) || signal.aborted) {
            return;
        }
        if (!startup.session || !startup.connected) {
            input.setConnectionState('signed-out');
            input.setSession(undefined);
            return;
        }

        const entry = await arenaRoomEntry.resume();
        if (!input.isCurrentNetworkGeneration(generation) || signal.aborted) {
            return;
        }
        const roomState = entry.status === 'entered' ? rallar.rooms.state() : startup.roomState ?? rallar.rooms.state();
        input.setSession(startup.session);
        input.setRooms(roomState.rooms);
        input.setRoomId(roomState.currentRoomId);
        input.setConnectionState('connected');
    }
    catch (err) {
        if (!input.isCurrentNetworkGeneration(generation) || signal.aborted) {
            return;
        }
        input.setConnectionState(failureState);
        input.setError(err instanceof Error ? err.message : String(err));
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
                        input.arenaSnapshotRef.current = next;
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
