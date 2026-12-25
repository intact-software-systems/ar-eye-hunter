import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { resolveNewestArenaAnswer } from '@ar-eye-hunter/arena-match.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';
import type { ArenaDirectorStateRecovery } from './arena-director-state-recovery.ts';
import type { ArenaMatchHandle } from './create-arena-match-handle.ts';
import { offerArenaDirectorState, readArenaOtherPlayers } from './offer-arena-director-state.ts';

/**
 * `released`: the page may reload, the room keeping what it holds; `kept`: the page stays the room's director;
 * `superseded`: another session directs the room without having shown that it caught up, and this page could not
 * appoint itself again, so it is one of the room's players and stays on its build.
 */
export type ArenaDirectorRelease = 'released' | 'kept' | 'superseded';

export interface HandOverArenaDirectorInput {
    readonly match: ArenaMatchHandle;
    readonly roomRef: GroupRef;
    readonly readSnapshot: () => ArenaSnapshot | undefined;
    readonly answers: ArenaDirectorOfferAnswers;
    /** The page's own recovery of its players' arena, whose offer is the page's one open offer while it holds. */
    readonly stateRecovery: Pick<ArenaDirectorStateRecovery, 'waitForRelease'>;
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
 * own have reached it. A page that holds its arena back as it starts to direct (`ArenaDirectorStateRecovery`) offers
 * once it took its players' arena, within the same bound. A director alone in the room releases at once. A series
 * occurrence refuses succession, and only an owner or admin appoints another session, so those directors keep the
 * room; so does one no player answers within the bound, and one whose successor does not catch up within it, which
 * appoints itself again.
 */
export async function handOverArenaDirector(input: HandOverArenaDirectorInput): Promise<ArenaDirectorRelease> {
    const deadlineAtMs = input.timers.nowMs() + HAND_OVER_BOUND_MS;
    const session = rallar.session();
    if (!session) {
        return 'released';
    }
    const own = { principalId: session.clientId, sessionId: session.sessionId };
    const refusal = readArenaHandOverRefusal(input, own);
    if (refusal !== undefined) {
        return refusal;
    }
    // A page has one open offer (`ArenaDirectorOfferAnswers`): one opened during the recovery's would end it. The room
    // may change meanwhile, so it is read again.
    await input.stateRecovery.waitForRelease();
    input.signal.throwIfAborted();
    const held = input.readSnapshot();
    const refusalAfterHold = readArenaHandOverRefusal(input, own);
    const others = readArenaOtherPlayers(rallar.rooms.state().currentRoom, own.sessionId);
    if (refusalAfterHold !== undefined || !held?.match || !others) {
        return refusalAfterHold ?? 'kept';
    }
    const holding: ArenaHolding = { input, matchId: held.match.matchId, revision: held.revision, others };
    const successor = await waitForArenaHolder(holding, deadlineAtMs);
    if (!successor) {
        return 'kept';
    }
    // Once the successor is appointed this page sends no more events, so nothing may wait for a tick then.
    const collectAgain = input.match.combatTick.suspend();
    const appointed = await input.succession.appoint(successor, input.signal).finally(collectAgain);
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

/**
 * What a director that cannot hand its room over does: release it when it no longer directs or is alone in it, keep it
 * when its page moved to another room, holds no server time to tell who is present, or the room's succession does not
 * let it appoint another session; none when it can hand over.
 */
function readArenaHandOverRefusal(
    input: HandOverArenaDirectorInput,
    own: RoomDirectorSuccessionRuntime.Seat
): ArenaDirectorRelease | undefined {
    const room = rallar.rooms.state().currentRoom;
    if (!rallar.director.status(input.roomRef).isDirector) {
        return 'released';
    }
    if (!room || !isSameGroupRef(room.group, input.roomRef)) {
        return 'kept';
    }
    const others = readArenaOtherPlayers(room, own.sessionId);
    if (others === undefined) {
        return 'kept';
    }
    if (others.length === 0) {
        return 'released';
    }
    const role = room.members.find((member) => member.principalId === own.principalId)?.role;
    const appointsOthers = !readGroupSessionSchedule(room.group.metadata)?.seriesId &&
        (role === 'owner' || role === 'admin');
    return appointsOthers ? undefined : 'kept';
}

function toArenaDirectorRelease(view: RoomDirectorOperations.View, ownSessionId: string): ArenaDirectorRelease {
    return view.appointment?.sessionId === ownSessionId ? 'kept' : 'superseded';
}

/** The match the director offered, at the revision it held, and the room's other player sessions it asked. */
interface ArenaHolding {
    readonly input: HandOverArenaDirectorInput;
    readonly matchId: string;
    readonly revision: number;
    readonly others: readonly string[];
}

/** Offers the held match and answers the first holder the room's election ranks highest, once one has answered. */
async function waitForArenaHolder(
    holding: ArenaHolding,
    deadlineAtMs: number
): Promise<RoomDirectorSuccessionRuntime.Seat | undefined> {
    const { input } = holding;
    const answers = await offerArenaDirectorState({
        match: input.match,
        answers: input.answers,
        timers: input.timers,
        deadlineAtMs,
        isSettled: (received) => input.signal.aborted || resolveArenaHolder(holding, received) !== undefined
    });
    input.signal.throwIfAborted();
    return resolveArenaHolder(holding, answers);
}

/**
 * The player that answered holding the offered match at its revision or a newer one: the election's highest first, else
 * the one holding the highest revision, then the first session in order (`resolveNewestArenaAnswer`).
 */
function resolveArenaHolder(
    holding: ArenaHolding,
    answers: ReadonlyMap<string, ArenaSnapshot | null>
): RoomDirectorSuccessionRuntime.Seat | undefined {
    const { input, matchId, revision, others } = holding;
    const holders = new Map<string, ArenaSnapshot>();
    for (const [sessionId, snapshot] of answers) {
        if (others.includes(sessionId) && snapshot?.match?.matchId === matchId && snapshot.revision >= revision) {
            holders.set(sessionId, snapshot);
        }
    }
    const ranked = input.match.election().candidates.map((candidate) => candidate.peerId);
    const sessionId = ranked.find((peerId) => holders.has(peerId)) ?? resolveNewestArenaAnswer(undefined, holders);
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
