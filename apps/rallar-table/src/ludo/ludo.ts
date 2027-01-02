import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { rollDie } from '../roll-die.ts';
import type {
    TableRules,
    TurnState
} from '../table-match.ts';

interface Capture {
    readonly seat: number;
    readonly pawn: number;
}

export interface Position<S extends number = number> extends TurnState<S> {
    readonly pawns: readonly (readonly number[])[];
    readonly die: number;
}

export const finish = 56;
export const lane = 51;
export const pass = -1;
export const colours = ['Ruby', 'Jade', 'Gold', 'Ocean'] as const;
export const ludo: PartyGame<Position, number, Position> = {
    ...serverGames.ludo,
    colours(count) {
        return Array.from({ length: count }, (_, seat) => colours[corner(count, seat)]);
    },
    rules(count) {
        return createLudo(Array.from({ length: count }, (_, seat) => seat), rollDie);
    },
    view(position) {
        return position;
    },
    isAction(value): value is number {
        return typeof value === 'number' && Number.isInteger(value) && value >= pass && value < 4;
    }
};

export function createLudo<S extends number>(
    seats: readonly S[],
    roll: () => number
): TableRules<Position<S>, number> {
    const count = seats.length;
    const names = ludo.colours(count);
    return {
        ...serverGames.ludo,
        initial() {
            return { side: seats[0], die: roll(), pawns: seats.map(() => [-1, -1, -1, -1]) };
        },
        apply(position, pawn) {
            if (!legalTurns(position).includes(pawn)) {
                return Either.ofLeft('Choose a highlighted pawn.');
            }
            const { side, die } = position;
            const pawns = pawn === pass ? position.pawns : movePawn(position, pawn);
            if (pawns[side].every((step) => step === finish)) {
                return Either.ofRight({
                    side,
                    pawns,
                    die,
                    result: { winner: side, reason: names[side] + ' brought all four pawns home.' }
                });
            }
            return Either.ofRight({ side: die === 6 ? side : seats[(side + 1) % count], pawns, die: roll() });
        },
        describe(pawn, position) {
            const { side, die, pawns } = position;
            const prefix = names[side] + ' ' + die + ' · ';
            if (pawn === pass) {
                return prefix + 'Pass';
            }
            const step = pawns[side][pawn];
            const label = prefix + 'Pawn ' + (pawn + 1);
            if (step < 0) {
                return label + ' enters';
            }
            if (step + die === finish) {
                return label + ' home';
            }
            return label + ' → ' + (step + die) + (capture(position, step + die) ? ' ×' : '');
        }
    };
}

export function legalTurns({ side, die, pawns, result }: Position): number[] {
    if (result) {
        return [];
    }
    const row = pawns[side];
    const choices = row.flatMap((step, pawn) => {
        if (step < 0) {
            return die === 6 ? [pawn] : [];
        }
        const next = step + die;
        if (next > finish || (next !== finish && !safe(next) && row.includes(next))) {
            return [];
        }
        return [pawn];
    });
    return choices.length ? choices : [pass];
}

export function corner(count: number, seat: number) {
    return count === 2 ? seat * 2 : seat;
}

export function safe(step: number) {
    return step >= 0 && step < lane && (step % 13 === 0 || step % 13 === 8);
}

export function track(count: number, seat: number, step: number) {
    return (corner(count, seat) * 13 + step) % 52;
}

export function capture({ side, pawns }: Position, next: number): Capture | undefined {
    if (next >= lane || safe(next)) {
        return;
    }
    const target = track(pawns.length, side, next);
    for (const [seat, row] of pawns.entries()) {
        if (seat === side) {
            continue;
        }
        const pawn = row.findIndex((step) => step >= 0 && step < lane && track(pawns.length, seat, step) === target);
        if (pawn >= 0) {
            return { seat, pawn };
        }
    }
}

function movePawn(position: Position, pawn: number) {
    const { pawns, die, side } = position;
    const step = pawns[side][pawn];
    const next = step < 0 ? 0 : step + die;
    const moved = pawns.with(side, pawns[side].with(pawn, next));
    const taken = capture(position, next);
    return taken ? moved.with(taken.seat, pawns[taken.seat].with(taken.pawn, -1)) : moved;
}
