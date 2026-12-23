import {
    ArenaSimulationState,
    type ArenaMatchAwaitedBaseline,
    type ArenaMatchDurationMs,
    type ArenaMatchPlayerBaseline,
    type ArenaMatchStanding,
    type ArenaMatchState,
    type ArenaRecentTotals,
    type ArenaSnapshot,
    type MatchStartedAccepted,
    type MatchStartIntent,
    type PlayerArenaState
} from './arena-contracts.ts';
import { createSystemEvent } from './arena-events.ts';
import { round2 } from './arena-math.ts';

export type ArenaMatchStartResolution =
    | Readonly<{ accepted: false; state: ArenaSimulationState; reason: string; }>
    | Readonly<{ accepted: true; state: ArenaSimulationState; acceptedMatch: MatchStartedAccepted; }>;

export function startArenaMatch(
    state: ArenaSimulationState,
    intent: MatchStartIntent,
    nowEpochMs: number
): ArenaMatchStartResolution {
    if (!isArenaMatchDuration(intent.durationMs)) {
        return { accepted: false, state, reason: 'invalid-duration' };
    }
    if (state.match?.status === 'active' && state.match.endsAtEpochMs > nowEpochMs) {
        return { accepted: false, state, reason: 'match-active' };
    }
    if (Math.abs(nowEpochMs - intent.sentAtEpochMs) > 5_000) {
        return { accepted: false, state, reason: 'stale-match-intent' };
    }

    const baseline = createArenaMatchBaseline(state.players);
    const revision = state.revision + 1;
    const match: ArenaMatchState = {
        matchId: intent.matchId,
        status: 'active',
        enrollment: 'open',
        durationMs: intent.durationMs,
        directorSessionId: intent.directorSessionId,
        startedAtEpochMs: nowEpochMs,
        endsAtEpochMs: nowEpochMs + intent.durationMs,
        baseline
    };
    const event = createSystemEvent({
        kind: 'match-started',
        revision,
        nowEpochMs,
        position: [0, 1.2, 0],
        headline: `Arena match armed for ${Math.round(intent.durationMs / 60_000)} minute${
            intent.durationMs === 60_000 ? '' : 's'
        }`
    });
    const nextState: ArenaSimulationState = {
        ...state,
        revision,
        match,
        events: [...state.events.slice(-23), event],
        activeEvent: event
    };
    return {
        accepted: true,
        state: nextState,
        acceptedMatch: {
            intent,
            match,
            revision,
            acceptedAtEpochMs: nowEpochMs
        }
    };
}

export function finishArenaMatchIfDue(
    state: ArenaSimulationState,
    nowEpochMs: number
): ArenaSimulationState {
    const match = state.match;
    if (!match || match.status !== 'active' || nowEpochMs < match.endsAtEpochMs) {
        return state;
    }

    const results = rankArenaMatchPlayers(match, state.players);
    const revision = state.revision + 1;
    const winner = results[0];
    const completed: ArenaMatchState = {
        ...match,
        status: 'complete',
        completedAtEpochMs: nowEpochMs,
        results
    };
    const event = createSystemEvent({
        kind: 'match-ended',
        revision,
        nowEpochMs,
        position: winner
            ? state.players.find((player) => player.sessionId === winner.sessionId)?.position
            : [0, 1.2, 0],
        headline: 'Arena match complete — final scores are ready'
    });
    return {
        ...state,
        revision,
        match: completed,
        events: [...state.events.slice(-23), event],
        activeEvent: event
    };
}

/** A player as the page last saw the arena hold them. */
export interface ArenaSeenPlayer {
    readonly player: PlayerArenaState;
    readonly lastSeenAtEpochMs: number;
}

/** Longer than a page took to reload and return to the arena: 14.2 s at most in the rounds of D1245. */
const DEPARTED_SCORE_KEPT_MS = 20_000;

/**
 * Finishes the match with the scores of the players who left shortly before its end, as a player whose page is
 * reloading did (D1245). They stay out of the arena. The arena cannot tell a reload from a player who left on purpose.
 */
export function finishArenaMatchWithDeparted(
    state: ArenaSimulationState,
    seen: readonly ArenaSeenPlayer[],
    nowEpochMs: number
): ArenaSimulationState {
    const keptSinceEpochMs = (state.match?.endsAtEpochMs ?? 0) - DEPARTED_SCORE_KEPT_MS;
    const departed = seen
        .filter(({ player, lastSeenAtEpochMs }) =>
            lastSeenAtEpochMs >= keptSinceEpochMs &&
            !state.players.some((present) => present.sessionId === player.sessionId)
        )
        .map(({ player }) => player);
    const finished = finishArenaMatchIfDue({ ...state, players: [...state.players, ...departed] }, nowEpochMs);
    return { ...finished, players: state.players };
}

/**
 * Whether a director's snapshot would take a completed match from a page that holds it: it carries no match, or an
 * older revision of the room's arena. A director that holds the match moves the arena on, never back, and starts the
 * rematch as a new match at the arena's next revision (`startPreparedArenaMatch`), so only a director without the
 * room's state sends one, such as a reloaded page whose scene starts a new arena (D1116 Q9).
 */
export function isArenaSnapshotBehindCompletedMatch(
    held: ArenaSnapshot | undefined,
    incoming: ArenaSnapshot
): boolean {
    return held?.match?.status === 'complete' && (incoming.match === undefined || isArenaSnapshotAhead(held, incoming));
}

/**
 * Whether `snapshot` holds a later state of the room's arena than `other`: the arena's revision is one counter across
 * its matches (`startArenaMatch`), so the higher revision wins whichever match each holds. An arena that started a
 * match never holds none again (`createInitialArenaState` is the only state without one), so a snapshot without a
 * match is ahead only of an arena that holds none either.
 */
export function isArenaSnapshotAhead(snapshot: ArenaSnapshot, other: ArenaSnapshot | undefined): boolean {
    if (other === undefined) {
        return true;
    }
    if (snapshot.match === undefined && other.match !== undefined) {
        return false;
    }
    return snapshot.revision > other.revision;
}

/**
 * The session whose answer is the newest arena among a new director's or a hand-over's answers, when it is ahead of
 * the director's own (`isArenaSnapshotAhead`); answers at the same revision resolve to the first session in order, so
 * the order in which the answers arrived decides nothing.
 */
export function resolveNewestArenaAnswer(
    own: ArenaSnapshot | undefined,
    answers: ReadonlyMap<string, ArenaSnapshot>
): string | undefined {
    let newest: { readonly sessionId: string; readonly snapshot: ArenaSnapshot; } | undefined;
    const bySession = [...answers].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    for (const [sessionId, snapshot] of bySession) {
        if (isArenaSnapshotAhead(snapshot, newest?.snapshot ?? own)) {
            newest = { sessionId, snapshot };
        }
    }
    return newest?.sessionId;
}

function isArenaMatchDuration(value: number): value is ArenaMatchDurationMs {
    return value === 60_000 || value === 180_000 || value === 300_000;
}

/**
 * Measures an awaited player from what their page counted when the match started. The start values move the arena to a
 * new revision, so a later director prefers the arena that holds them.
 */
export function setAwaitedMatchBaseline(
    state: ArenaSimulationState,
    player: PlayerArenaState,
    recentTotals: readonly ArenaRecentTotals[]
): ArenaSimulationState {
    const match = state.match;
    const awaited = match?.baseline[player.sessionId];
    if (match?.status !== 'active' || !awaited || !isAwaitedBaseline(awaited) || recentTotals.length === 0) {
        return state;
    }
    const matchAgeMs = player.updatedAtEpochMs - match.startedAtEpochMs;
    const atStart = recentTotals.findLast((totals) => totals.agoMs >= matchAgeMs) ?? recentTotals[0];
    const baseline = {
        ...match.baseline,
        [player.sessionId]: {
            sessionId: player.sessionId,
            username: player.username,
            score: round2(atStart.score),
            kills: atStart.kills,
            deaths: atStart.deaths,
            joinedOrder: awaited.joinedOrder
        }
    };
    return { ...state, revision: state.revision + 1, match: { ...match, baseline } };
}

function createArenaMatchBaseline(
    players: readonly PlayerArenaState[]
): Readonly<Record<string, ArenaMatchPlayerBaseline>> {
    return Object.fromEntries(players.map((player, index) => [player.sessionId, toMatchPlayerBaseline(player, index)]));
}

function toMatchPlayerBaseline(player: PlayerArenaState, joinedOrder: number): ArenaMatchPlayerBaseline {
    return {
        sessionId: player.sessionId,
        username: player.username,
        score: round2(player.score),
        kills: player.vitals.kills,
        deaths: player.vitals.deaths,
        joinedOrder
    };
}

export function isAwaitedBaseline(
    baseline: ArenaMatchPlayerBaseline | ArenaMatchAwaitedBaseline
): baseline is ArenaMatchAwaitedBaseline {
    return 'startValues' in baseline;
}

function rankArenaMatchPlayers(
    match: ArenaMatchState,
    players: readonly PlayerArenaState[]
): readonly ArenaMatchStanding[] {
    const active = players.filter((player) =>
        Object.hasOwn(match.baseline, player.sessionId)
            ? !isAwaitedBaseline(match.baseline[player.sessionId])
            : match.enrollment === 'open'
    ).map((player, index) => {
        const baseline = match.baseline[player.sessionId] ?? {
            sessionId: player.sessionId,
            username: player.username,
            score: 0,
            kills: 0,
            deaths: 0,
            joinedOrder: index
        };
        return {
            sessionId: player.sessionId,
            username: player.username,
            scoreDelta: round2(player.score - baseline.score),
            killsDelta: player.vitals.kills - baseline.kills,
            deathsDelta: player.vitals.deaths - baseline.deaths,
            joinedOrder: baseline.joinedOrder
        };
    });
    const historical = Object.values(match.baseline)
        .filter((baseline) =>
            isAwaitedBaseline(baseline) || !players.some((player) => player.sessionId === baseline.sessionId)
        )
        .map((baseline) => ({
            sessionId: baseline.sessionId,
            username: baseline.username,
            scoreDelta: 0,
            killsDelta: 0,
            deathsDelta: 0,
            joinedOrder: baseline.joinedOrder
        }));
    return [...active, ...historical]
        .sort((a, b) =>
            b.scoreDelta - a.scoreDelta ||
            b.killsDelta - a.killsDelta ||
            a.deathsDelta - b.deathsDelta ||
            a.joinedOrder - b.joinedOrder ||
            a.username.localeCompare(b.username)
        )
        .map(({ joinedOrder: _joinedOrder, ...standing }, index) => ({
            ...standing,
            rank: index + 1
        }));
}
