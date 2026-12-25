import type { Dispatch, RefObject, SetStateAction } from 'react';

import type { RallarDirectorStatus, RallarRoomSummary } from '@shared-web/browser/rallar.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { RemotePlayer } from '../../arena-contracts.ts';
import type { DirectorAttemptSource, DirectorAttemptState } from '../arena-connection-contracts.ts';
import { isCurrentArenaSpectator, keepsArenaPlayerSession } from '../arena-participation.ts';

export interface ArenaSessionSubscriptionsInput {
    readonly attemptDirectorAppointment: (source: DirectorAttemptSource) => Promise<void>;
    readonly isDirectorAway: (roomId: string) => boolean;
    readonly directorAttemptRef: RefObject<DirectorAttemptState>;
    readonly nowMonotonicMs: () => number;
    readonly clearRoomScopedArenaState: () => void;
    readonly bumpNetworkGeneration: () => number;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setDirectorStatus: Dispatch<SetStateAction<RallarDirectorStatus>>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
    readonly setRemotePlayers: Dispatch<SetStateAction<ReadonlyMap<string, RemotePlayer>>>;
    readonly setRoomId: Dispatch<SetStateAction<string | undefined>>;
    readonly setRooms: Dispatch<SetStateAction<readonly RallarRoomSummary[]>>;
}

export function startArenaSessionSubscriptions(input: ArenaSessionSubscriptionsInput): () => void {
    let spectating = isCurrentArenaSpectator();
    const subscriptions = rallar.subscriptions()
        .add(
            rallar.rooms.onChange((state) => {
                // The end of the session takes its rooms along; what stays on the screen then is the auth change's.
                if (!rallar.session()) {
                    return;
                }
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
                        keepsArenaPlayerSession(state.currentRoom, player.sessionId)
                    );
                    if (players.length !== snapshot.players.length) {
                        const next = { ...snapshot, players };
                        input.setArenaSnapshot(next);
                    }
                }
                input.setRemotePlayers((previous) =>
                    new Map(
                        [...previous].filter(([sessionId]) => keepsArenaPlayerSession(state.currentRoom, sessionId))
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
    input: ArenaSessionSubscriptionsInput,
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
        const cutoff = input.nowMonotonicMs() - 10_000;
        input.setRemotePlayers((previous) => {
            const next = new Map(
                [...previous].filter(([, remote]) => remote.lastSeenMonotonicMs >= cutoff)
            );
            return next.size === previous.size ? previous : next;
        });
    }, 2_000);
    subscriptions.add(() => window.clearInterval(prune));
}
