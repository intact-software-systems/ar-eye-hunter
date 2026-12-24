import type { ArenaTournamentSnapshot } from '@ar-eye-hunter/arena-tournament-snapshot.ts';
import { createTournamentArena, type TournamentArena } from '@ar-eye-hunter/tournament-arena.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { arenaRoomRef, session } from './arena-runtime-test-harness.ts';

/** The harness's page and `peer-1` in a tournament match of a minute that starts now. */
export function createPlayingTournament(
    nowEpochMs: number,
    roomRef: GroupRef = arenaRoomRef
): ArenaTournamentSnapshot & { readonly state: TournamentArena; } {
    const principalIds = [session.sessionId, 'peer-1'] as const;
    return {
        binding: {
            tournamentRef: { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId, tournamentId: 'cup' },
            roomRef,
            slot: 'semifinal-1',
            attemptId: 'attempt',
            gameId: 'game',
            rulesId: 'ar-eye-native-60s-v1',
            principalIds
        },
        status: 'playing',
        state: createTournamentArena({ gameId: 'game', principalIds, seed: 44, startedAtEpochMs: nowEpochMs, durationMs: 60_000 }),
        attemptRevision: 1,
        observedAtEpochMs: nowEpochMs
    };
}
