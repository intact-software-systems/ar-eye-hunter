import {
    SQUARES,
    type Chess,
    type Move,
    type Square
} from '@weshell/xiangqi.js';

import type { Outcome, Seat } from '../table-match.ts';
import { computeThreats, crossedRiver } from './threats.ts';

export const maximumPlies = 600;

export interface Adjudication {
    readonly origins: Readonly<Partial<Record<Square, Square>>>;
    readonly streaks: readonly [readonly Streak[], readonly Streak[]];
    readonly forcing: boolean;
    readonly effective: readonly [number, number];
    readonly quietPlies: number;
    readonly plies: number;
}

interface Streak {
    readonly target: Square;
    readonly attackers: readonly Square[];
    readonly count: number;
    readonly check: boolean;
}

export function createAdjudication(game: Chess): Adjudication {
    const origins = Object.fromEntries(SQUARES.filter((square) => game.get(square)).map((square) => [square, square]));
    return { origins, streaks: [[], []], forcing: false, effective: [0, 0], quietPlies: 0, plies: 0 };
}

export function computeAdjudication(previous: Adjudication, game: Chess, move: Move): Adjudication {
    // Original squares identify individual pieces even when like pieces exchange places.
    const origins = { ...previous.origins, [move.to]: previous.origins[move.from] };
    delete origins[move.from];
    const { forcing, attacks } = computeThreats(game, move);
    const seat = move.color === 'w' ? 0 : 1;
    const current: Streak[] = [];
    for (const [square, sources] of attacks) {
        const target = origins[square]!;
        const attackers = sources.map((source) => origins[source]!);
        const threat = { target, attackers, count: 1, check: move.isCheck };
        current.push(...computeStreaks(previous.streaks[seat], threat));
    }

    const effective: [number, number] = [...previous.effective];
    if (!forcing && !previous.forcing) {
        effective[seat]++;
    }
    const advance = move.piece === 'p' && crossedRiver(move.color, move.from) && move.from[1] !== move.to[1];
    return {
        origins,
        forcing,
        effective,
        streaks: seat === 0 ? [current, previous.streaks[1]] : [previous.streaks[0], current],
        quietPlies: move.captured || advance ? 0 : previous.quietPlies + 1,
        plies: previous.plies + 1
    };
}

function computeStreaks(previous: readonly Streak[], threat: Streak): readonly Streak[] {
    // Runs ending on this turn have nested attacker sets. For each limit the longest
    // run dominates, but a shorter run with fewer attackers can lose sooner.
    const longest = new Map([[limit(threat), threat]]);
    for (const streak of previous) {
        if (streak.target !== threat.target) {
            continue;
        }
        const attackers = [...new Set([...streak.attackers, ...threat.attackers])];
        const next = { ...threat, attackers, count: streak.count + 1 };
        const maximum = limit(next);
        const existing = longest.get(maximum);
        if (!existing || next.count > existing.count) {
            longest.set(maximum, next);
        }
    }
    return [...longest.values()];
}

// CXQ permits 6, 12 or 18 consecutive threats. Only an opponent already
// at the limit can incur a simultaneous violation on the immediate reply.
export function resolveOutcome(state: Adjudication, side: Seat): Outcome | undefined {
    const mover = side === 0 ? 1 : 0;
    const offence = state.streaks[mover].find((entry) => entry.count > limit(entry));
    const pending = state.streaks[side].find((entry) => entry.count > limit(entry));
    if (pending && offence) {
        if (pending.check !== offence.check) {
            return { winner: pending.check ? mover : side, reason: 'Perpetual check' };
        }
        return { winner: 'draw', reason: pending.check ? 'Mutual perpetual check' : 'Mutual perpetual chase' };
    }
    if (pending) {
        return { winner: mover, reason: pending.check ? 'Perpetual check' : 'Perpetual chase' };
    }
    if (offence && !state.streaks[side].some((entry) => entry.count === limit(entry))) {
        return { winner: side, reason: offence.check ? 'Perpetual check' : 'Perpetual chase' };
    }

    if (state.quietPlies >= 60) {
        return { winner: 'draw', reason: 'No progress' };
    }
    if (Math.min(...state.effective) >= 120) {
        return { winner: 'draw', reason: 'Effective move limit' };
    }
    if (state.plies >= maximumPlies) {
        return { winner: 'draw', reason: 'Move limit' };
    }
    return undefined;
}

function limit(entry: Streak): number {
    return Math.min(3, entry.attackers.length) * 6;
}
