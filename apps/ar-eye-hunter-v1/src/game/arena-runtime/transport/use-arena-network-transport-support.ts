import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';
import { useCallback } from 'react';

import type { LatestValueTimer } from '@shared/resilience/timing/latest-value-timer.ts';

import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaTransportDiagnostics } from '../arena-connection-contracts.ts';
import type { ArenaDirectorStateRecovery } from '../match/arena-director-state-recovery.ts';

const ARENA_RELIABLE_SNAPSHOT_MIN_INTERVAL_MS = 1_000;

interface ArenaNetworkTransportSupportInput {
    readonly nowMonotonicMs: () => number;
    readonly arenaMatchRef: RefObject<ArenaRallarGameMatchHandle | undefined>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly directorStatusRef: RefObject<RallarDirectorStatus>;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly networkGenerationRef: RefObject<number>;
    readonly reliableSnapshotLastSentAtRef: RefObject<number | undefined>;
    readonly reliableSnapshotLastSentRevisionRef: RefObject<number | undefined>;
    readonly reliableSnapshotTimer: LatestValueTimer<ArenaSnapshot>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly stateRecovery: Pick<ArenaDirectorStateRecovery, 'holds'>;
    readonly setTransportDiagnostics: Dispatch<SetStateAction<ArenaTransportDiagnostics>>;
}

export interface ArenaNetworkTransportSupport {
    readonly runBestEffortNetworkTask: <T>(
        task: () => Promise<T> | undefined,
        generation?: number
    ) => void;
    readonly scheduleReliableArenaSnapshot: (
        snapshot: ArenaSnapshot,
        generation: number
    ) => void;
}

export function useArenaNetworkTransportSupport(
    input: ArenaNetworkTransportSupportInput
): ArenaNetworkTransportSupport {
    const recordNetworkSendFailure = useRecordNetworkSendFailure(input);
    const runBestEffortNetworkTask = useRunBestEffortNetworkTask(
        input,
        recordNetworkSendFailure
    );
    const sendReliableArenaSnapshot = useSendReliableArenaSnapshot(
        input,
        runBestEffortNetworkTask
    );
    const scheduleReliableArenaSnapshot = useScheduleReliableArenaSnapshot(
        input,
        sendReliableArenaSnapshot
    );

    return { runBestEffortNetworkTask, scheduleReliableArenaSnapshot };
}

function useRecordNetworkSendFailure(
    input: ArenaNetworkTransportSupportInput
): (generation: number, error: Error) => void {
    return useCallback(
        (generation: number, error: Error) => {
            if (!input.isCurrentNetworkGeneration(generation)) {
                return;
            }
            input.setTransportDiagnostics((previous) => ({
                ...previous,
                error: error.message
            }));
        },
        [input.isCurrentNetworkGeneration]
    );
}

function useRunBestEffortNetworkTask(
    input: ArenaNetworkTransportSupportInput,
    recordNetworkSendFailure: (generation: number, error: Error) => void
): ArenaNetworkTransportSupport['runBestEffortNetworkTask'] {
    return useCallback(
        <T>(
            task: () => Promise<T> | undefined,
            generation = input.networkGenerationRef.current
        ) => {
            if (!input.isCurrentNetworkGeneration(generation)) {
                return;
            }
            try {
                const promise = task();
                if (!promise) {
                    return;
                }
                void promise.catch((error) =>
                    recordNetworkSendFailure(
                        generation,
                        error instanceof Error ? error : new Error(String(error))
                    )
                );
            }
            catch (error) {
                recordNetworkSendFailure(
                    generation,
                    error instanceof Error ? error : new Error(String(error))
                );
            }
        },
        [input.isCurrentNetworkGeneration, recordNetworkSendFailure]
    );
}

/** Sends the arena held when the turn comes: a pose or a hit can have changed it since the snapshot was scheduled. */
function useSendReliableArenaSnapshot(
    input: ArenaNetworkTransportSupportInput,
    runBestEffortNetworkTask: ArenaNetworkTransportSupport['runBestEffortNetworkTask']
): (generation: number) => void {
    return useCallback(
        (generation: number) => {
            const snapshot = input.arenaSnapshotRef.current;
            if (!snapshot || !input.isCurrentNetworkGeneration(generation) || input.stateRecovery.holds()) {
                return;
            }
            const currentRoomId = input.roomIdRef.current;
            const currentDirector = input.directorStatusRef.current;
            const match = input.arenaMatchRef.current;
            if (
                !currentRoomId ||
                snapshot.roomId !== currentRoomId ||
                !currentDirector.isDirector ||
                !currentDirector.isFresh ||
                !match
            ) {
                return;
            }
            const lastSentRevision = input.reliableSnapshotLastSentRevisionRef.current;
            if (
                lastSentRevision !== undefined &&
                snapshot.revision <= lastSentRevision
            ) {
                return;
            }
            input.reliableSnapshotLastSentRevisionRef.current = snapshot.revision;
            input.reliableSnapshotLastSentAtRef.current = input.nowMonotonicMs();
            runBestEffortNetworkTask(
                () =>
                    match.publishSnapshot(snapshot, {
                        reliable: true
                    }),
                generation
            );
        },
        [input.isCurrentNetworkGeneration, input.stateRecovery, runBestEffortNetworkTask]
    );
}

function useScheduleReliableArenaSnapshot(
    input: ArenaNetworkTransportSupportInput,
    sendReliableArenaSnapshot: (generation: number) => void
): ArenaNetworkTransportSupport['scheduleReliableArenaSnapshot'] {
    return useCallback(
        (snapshot: ArenaSnapshot, generation: number) => {
            const lastSentRevision = input.reliableSnapshotLastSentRevisionRef.current;
            if (
                lastSentRevision !== undefined &&
                snapshot.revision <= lastSentRevision
            ) {
                return;
            }
            const pendingSnapshot = input.reliableSnapshotTimer.getPending();
            if (pendingSnapshot && snapshot.revision <= pendingSnapshot.revision) {
                return;
            }

            const now = input.nowMonotonicMs();
            const lastSentAt = input.reliableSnapshotLastSentAtRef.current;
            if (
                lastSentAt === undefined ||
                now - lastSentAt >= ARENA_RELIABLE_SNAPSHOT_MIN_INTERVAL_MS
            ) {
                input.reliableSnapshotTimer.cancel();
                sendReliableArenaSnapshot(generation);
                return;
            }

            input.reliableSnapshotTimer.schedule(
                snapshot,
                Math.max(0, ARENA_RELIABLE_SNAPSHOT_MIN_INTERVAL_MS - (now - lastSentAt)),
                () => sendReliableArenaSnapshot(generation)
            );
        },
        [input.reliableSnapshotTimer, sendReliableArenaSnapshot]
    );
}
