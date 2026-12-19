import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';

/** `released`: the page may reload, the room keeping what it holds; `kept`: the page stays the room's director. */
export type ArenaDirectorRelease = 'released' | 'kept';

export interface HandOverArenaDirectorInput {
    readonly match: ArenaRallarGameMatchHandle;
    readonly roomRef: GroupRef;
    readonly readSnapshot: () => ArenaSnapshot | undefined;
    readonly succession: RoomDirectorSuccessionRuntime;
    readonly timers: Timers;
    readonly signal: AbortSignal;
}

/**
 * Two heartbeat TTLs of AR Eye's director (`DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS`, 10 s, which heartbeats each half
 * TTL): the successor's first heartbeat and the snapshot it answers the sync with each arrive within one.
 */
const HAND_OVER_BOUND_MS = 20_000;
const HAND_OVER_READ_INTERVAL_MS = 250;

/**
 * The room's director hands the room to a player that holds its state before its page reloads (D1116 Q9, Q10): it
 * appoints the elected peer, then releases once that peer's heartbeat and a snapshot of the same match at least as new
 * as its own have reached it. A director alone in the room releases at once. A series occurrence refuses succession,
 * and only an owner or admin appoints another session, so those directors keep the room; so does one whose successor
 * does not catch up within the bound, which appoints itself again.
 */
export async function handOverArenaDirector(input: HandOverArenaDirectorInput): Promise<ArenaDirectorRelease> {
    const room = rallar.rooms.state().currentRoom;
    const session = rallar.session();
    if (!session || !rallar.director.status(input.roomRef).isDirector) {
        return 'released';
    }
    if (!room || !isSameGroupRef(room.group, input.roomRef)) {
        return 'kept';
    }
    const successor = resolveArenaSuccessor(input, room, session.sessionId);
    if (!successor) {
        return 'released';
    }
    const role = room.members.find((member) => member.principalId === session.clientId)?.role;
    if (readGroupSessionSchedule(room.group.metadata)?.seriesId || (role !== 'owner' && role !== 'admin')) {
        return 'kept';
    }
    const held = input.readSnapshot();
    const lastSnapshotAtEpochMs = input.match.status().recovery.lastSnapshotAtEpochMs;
    try {
        await input.succession.appoint(successor, input.signal);
        if (await waitForArenaSuccessor({ input, successorId: successor.sessionId, held, lastSnapshotAtEpochMs })) {
            return 'released';
        }
        await input.succession.appoint({ principalId: session.clientId, sessionId: session.sessionId }, input.signal);
    }
    catch {
        // A refused appointment leaves the director the room has; the page stays on its build either way.
    }
    return 'kept';
}

/** The elected player session other than the director's, else the first other player in the room; none when alone. */
function resolveArenaSuccessor(
    input: HandOverArenaDirectorInput,
    room: GroupSnapshot,
    directorSessionId: string
): RoomDirectorSuccessionRuntime.Seat | undefined {
    const others = new Set(
        readRallarGameParticipants(room, input.timers.nowMs())
            .map((participant) => participant.sessionId)
            .filter((sessionId) => sessionId !== directorSessionId)
    );
    const elected = input.match.election().candidates.find((candidate) =>
        candidate.eligible && others.has(candidate.peerId)
    );
    const sessionId = elected?.peerId ?? [...others][0];
    const principalId = room.activeSessions.find((entry) => entry.sessionId === sessionId)?.principalId;
    return sessionId === undefined || principalId === undefined ? undefined : { principalId, sessionId };
}

interface ArenaSuccessorWait {
    readonly input: HandOverArenaDirectorInput;
    readonly successorId: string;
    readonly held: ArenaSnapshot | undefined;
    /** The last snapshot this page accepted before the hand-over; the successor's comes after it. */
    readonly lastSnapshotAtEpochMs: number | undefined;
}

/** Asks the successor for its snapshot once its heartbeat arrives, and answers whether it caught up in time. */
async function waitForArenaSuccessor(wait: ArenaSuccessorWait): Promise<boolean> {
    const { input } = wait;
    let syncRequested = false;
    const outcome = await readUntil({
        timers: input.timers,
        intervalMs: HAND_OVER_READ_INTERVAL_MS,
        deadlineAtMs: input.timers.nowMs() + HAND_OVER_BOUND_MS,
        read: async () => {
            const heard = hasArenaSuccessorHeartbeat(wait);
            if (heard && !syncRequested) {
                syncRequested = true;
                // The answer is the successor's snapshot, which the reads look for; the send's delivery is not awaited.
                void input.match.requestSync({ reason: 'director-hand-over' }).catch(() => {});
            }
            return !input.signal.aborted && heard && hasArenaSuccessorSnapshot(wait);
        },
        accept: (caughtUp) => caughtUp || input.signal.aborted
    });
    return outcome.kind === 'accepted' && !input.signal.aborted;
}

function hasArenaSuccessorHeartbeat({ input, successorId }: ArenaSuccessorWait): boolean {
    const director = rallar.director.status(input.roomRef);
    return director.appointment?.sessionId === successorId && director.isFresh &&
        director.lastHeartbeatAtEpochMs !== undefined;
}

function hasArenaSuccessorSnapshot({ input, successorId, held, lastSnapshotAtEpochMs }: ArenaSuccessorWait): boolean {
    const status = input.match.status();
    const snapshot = input.readSnapshot();
    const received = status.recovery.lastSnapshotAtEpochMs;
    return status.directorPeerId === successorId && received !== undefined && received !== lastSnapshotAtEpochMs &&
        snapshot !== undefined && snapshot.revision >= (held?.revision ?? 0) &&
        snapshot.match?.matchId === held?.match?.matchId;
}
