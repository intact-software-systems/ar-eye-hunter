import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import { GAME_PROTOCOL, type ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaHandOverOffer } from '../../arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaDirectorHandOverHolders } from './arena-director-hand-over-holders.ts';

/**
 * `released`: the page may reload, the room keeping what it holds; `kept`: the page stays the room's director;
 * `superseded`: another session directs the room without having shown that it caught up, and this page could not
 * appoint itself again, so it is one of the room's players and stays on its build.
 */
export type ArenaDirectorRelease = 'released' | 'kept' | 'superseded';

export interface HandOverArenaDirectorInput {
    readonly match: ArenaRallarGameMatchHandle;
    readonly roomRef: GroupRef;
    readonly readSnapshot: () => ArenaSnapshot | undefined;
    readonly holders: ArenaDirectorHandOverHolders;
    readonly succession: RoomDirectorSuccessionRuntime;
    readonly timers: Timers;
    /** Its abort ends the hand-over with the abort's reason. */
    readonly signal: AbortSignal;
}

/**
 * Two heartbeat TTLs of AR Eye's director (`DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS`, 10 s, which heartbeats each half
 * TTL) for the whole hand-over: the players' answers to the offer, the successor's first heartbeat and the snapshot it
 * answers the sync with each arrive within one.
 */
const HAND_OVER_BOUND_MS = 20_000;
const HAND_OVER_READ_INTERVAL_MS = 250;

/**
 * The room's director hands the room to a player that shows it holds the room's match before its page reloads (D1116
 * Q9, Q10): it offers the match it holds, appoints the best-elected player that answered holding it at that revision
 * or a newer one, then releases once that player's heartbeat and a snapshot of the same match at least as new as its
 * own have reached it. A director alone in the room releases at once. A series occurrence refuses succession, and only
 * an owner or admin appoints another session, so those directors keep the room; so does one no player answers within
 * the bound, and one whose successor does not catch up within it, which appoints itself again.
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
    const others = readArenaOtherPlayers(input, room, session.sessionId);
    if (others.length === 0) {
        return 'released';
    }
    const role = room.members.find((member) => member.principalId === session.clientId)?.role;
    const held = input.readSnapshot();
    if (
        readGroupSessionSchedule(room.group.metadata)?.seriesId || (role !== 'owner' && role !== 'admin') ||
        !held?.match
    ) {
        return 'kept';
    }
    const deadlineAtMs = input.timers.nowMs() + HAND_OVER_BOUND_MS;
    const offer: ArenaHandOverOffer = {
        offerId: crypto.randomUUID(),
        matchId: held.match.matchId,
        revision: held.revision
    };
    const successor = await waitForArenaHolder({ input, offer, others, deadlineAtMs });
    if (!successor) {
        return 'kept';
    }
    const own = { principalId: session.clientId, sessionId: session.sessionId };
    const appointed = await input.succession.appoint(successor, input.signal);
    if (appointed.left !== undefined) {
        return toArenaDirectorRelease(appointed.left.view, own.sessionId);
    }
    const handed = input.readSnapshot();
    const lastSnapshotAtEpochMs = input.match.status().recovery.lastSnapshotAtEpochMs;
    const wait = { input, successorId: successor.sessionId, held: handed, lastSnapshotAtEpochMs, deadlineAtMs };
    if (await waitForArenaSuccessor(wait)) {
        return 'released';
    }
    const reappointed = await input.succession.appoint(own, input.signal);
    return reappointed.left === undefined ? 'kept' : toArenaDirectorRelease(reappointed.left.view, own.sessionId);
}

/** The room's other player sessions in its presence. */
function readArenaOtherPlayers(
    input: HandOverArenaDirectorInput,
    room: GroupSnapshot,
    directorSessionId: string
): readonly string[] {
    return readRallarGameParticipants(room, input.timers.nowMs())
        .map((participant) => participant.sessionId)
        .filter((sessionId) => sessionId !== directorSessionId);
}

function toArenaDirectorRelease(view: RoomDirectorOperations.View, ownSessionId: string): ArenaDirectorRelease {
    return view.appointment?.sessionId === ownSessionId ? 'kept' : 'superseded';
}

interface ArenaHolderWait {
    readonly input: HandOverArenaDirectorInput;
    readonly offer: ArenaHandOverOffer;
    readonly others: readonly string[];
    readonly deadlineAtMs: number;
}

/** Offers the held match and answers the first holder the room's election ranks highest, once one has answered. */
async function waitForArenaHolder(wait: ArenaHolderWait): Promise<RoomDirectorSuccessionRuntime.Seat | undefined> {
    const { input, offer } = wait;
    input.holders.open(offer);
    try {
        // The players' answers are what the reads look for; the send's delivery is not awaited.
        void input.match.publishEvent({ protocol: GAME_PROTOCOL, kind: 'director-hand-over-offer', offer })
            .catch(() => {});
        const outcome = await readUntil({
            timers: input.timers,
            intervalMs: HAND_OVER_READ_INTERVAL_MS,
            deadlineAtMs: wait.deadlineAtMs,
            read: async () => resolveArenaHolder(wait),
            accept: (seat) => seat !== undefined || input.signal.aborted
        });
        input.signal.throwIfAborted();
        return outcome.kind === 'accepted' ? outcome.value : undefined;
    }
    finally {
        input.holders.close(offer.offerId);
    }
}

function resolveArenaHolder({ input, others }: ArenaHolderWait): RoomDirectorSuccessionRuntime.Seat | undefined {
    const holders = input.holders.getSessionIds().filter((sessionId) => others.includes(sessionId));
    const ranked = input.match.election().candidates.map((candidate) => candidate.peerId);
    const sessionId = ranked.find((peerId) => holders.includes(peerId)) ?? holders[0];
    const principalId = rallar.rooms.state().currentRoom?.activeSessions
        .find((entry) => entry.sessionId === sessionId)?.principalId;
    return sessionId === undefined || principalId === undefined ? undefined : { principalId, sessionId };
}

interface ArenaSuccessorWait {
    readonly input: HandOverArenaDirectorInput;
    readonly successorId: string;
    /** The snapshot the page held when it appointed the successor; the successor's replaces it. */
    readonly held: ArenaSnapshot | undefined;
    /** The last snapshot this page received before the appointment; the successor's comes after it. */
    readonly lastSnapshotAtEpochMs: number | undefined;
    readonly deadlineAtMs: number;
}

/** Asks the successor for its snapshot once its heartbeat arrives, and answers whether it caught up in time. */
async function waitForArenaSuccessor(wait: ArenaSuccessorWait): Promise<boolean> {
    const { input } = wait;
    let syncRequested = false;
    const outcome = await readUntil({
        timers: input.timers,
        intervalMs: HAND_OVER_READ_INTERVAL_MS,
        deadlineAtMs: wait.deadlineAtMs,
        read: async () => {
            const heard = hasArenaSuccessorHeartbeat(wait);
            if (heard && !syncRequested) {
                syncRequested = true;
                // The answer is the successor's snapshot, which the reads look for; a request not sent is made again.
                void input.match.requestSync({ reason: 'director-hand-over' }).catch(() => {
                    syncRequested = false;
                });
            }
            return !input.signal.aborted && heard && hasArenaSuccessorSnapshot(wait);
        },
        accept: (caughtUp) => caughtUp || input.signal.aborted
    });
    input.signal.throwIfAborted();
    return outcome.kind === 'accepted';
}

function hasArenaSuccessorHeartbeat({ input, successorId }: ArenaSuccessorWait): boolean {
    const director = rallar.director.status(input.roomRef);
    return director.appointment?.sessionId === successorId && director.isFresh &&
        director.lastHeartbeatAtEpochMs !== undefined;
}

/** The page took a snapshot of the held match, at least as new, from the successor after the appointment. */
function hasArenaSuccessorSnapshot({ input, successorId, held, lastSnapshotAtEpochMs }: ArenaSuccessorWait): boolean {
    const status = input.match.status();
    const snapshot = input.readSnapshot();
    const received = status.recovery.lastSnapshotAtEpochMs;
    return status.directorPeerId === successorId && received !== undefined && received !== lastSnapshotAtEpochMs &&
        snapshot !== undefined && snapshot !== held && snapshot.revision >= (held?.revision ?? 0) &&
        snapshot.match?.matchId === held?.match?.matchId;
}
