import { requirePositiveInteger, requireRecord } from '../../../../packages/shared/api/exact-object-decoding.ts';
import { jsonEquals } from '../../../../packages/shared/repository/state-utils.ts';
import { isComplete, type Draw } from '../../src/tournament/draw.ts';
import { computeDraw } from './draw.ts';

export function decodeDraw(value: unknown, initial: Draw, revision: number): Draw {
    const { matches, recentResults } = requireRecord(value, 'Draw');
    if (!Array.isArray(matches) || matches.length !== initial.matches.length) {
        throw new TypeError('Invalid draw size');
    }
    let draw = initial;
    for (const [index, row] of matches.entries()) {
        const { attempt, winner, players, drawn, evidence } = requireRecord(row, 'Draw match');
        requirePositiveInteger(attempt, 'Match attempt');
        const current = draw.matches[index];
        if (attempt > revision) {
            throw new TypeError('Invalid attempt');
        }
        if (attempt > 1) {
            // A replay preserves seats, while a knockout or challenge draw swaps them. Only the net order matters.
            const outcome = jsonEquals(current.players, players) ? 'replay' : 'draw';
            const retry = computeDraw(draw, { slot: current.slot, attempt: 1, outcome }).right;
            if (!retry) {
                throw new TypeError('Unplayable retry');
            }
            draw = { ...retry, matches: retry.matches.with(index, { ...retry.matches[index], attempt }) };
        }
        if (winner !== null || drawn === true) {
            if (winner !== null) {
                requirePositiveInteger(winner, 'Winner');
            }
            if (evidence !== 'physical' && evidence !== 'digital') {
                throw new TypeError('Invalid evidence');
            }
            const advanced =
                computeDraw(draw, { slot: current.slot, attempt, outcome: winner ?? 'draw' }, evidence).right;
            if (!advanced) {
                throw new TypeError('Impossible tournament result');
            }
            draw = advanced;
        }
    }
    if (draw.format !== 'round-robin') {
        return draw;
    }
    if (
        !Array.isArray(recentResults) || recentResults.length !== draw.recentResults.length ||
        new Set(recentResults).size !== recentResults.length
    ) {
        throw new TypeError('Invalid league result count');
    }
    for (const slot of recentResults) {
        requirePositiveInteger(slot, 'Recent league result');
        const match = draw.matches[slot - 1];
        if (!match || !isComplete(match)) {
            throw new TypeError('Missing league result');
        }
    }
    return { ...draw, recentResults };
}
