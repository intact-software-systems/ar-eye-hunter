import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    coordinate,
    legalFleet,
    shipCells,
    ships
} from './fleet.ts';

export type Action = number | readonly number[];

interface Shot {
    readonly cell: number;
    readonly mark: 'Miss' | 'Hit' | 'Sunk';
}

interface Position extends TurnState {
    readonly fleets: readonly (readonly number[])[];
    readonly attacks: readonly (readonly Shot[])[];
}

export interface View extends TurnState {
    readonly settingUp: boolean;
    readonly fleet: readonly number[];
    readonly shots: readonly Shot[];
    readonly incoming: readonly Shot[];
}

const sides = ['Navy', 'Gold'];

const rules: TableRules<Position, Action> = {
    ...serverGames.battleship,
    initial() {
        return { side: 0, fleets: [], attacks: [[], []] };
    },
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('This battle has ended.');
        }
        const { side, fleets, attacks } = position;
        const next = side === 0 ? 1 : 0;
        if (fleets.length < 2) {
            if (typeof action === 'number' || !legalFleet(action)) {
                return Either.ofLeft('Place all five ships within the grid without overlapping.');
            }
            return Either.ofRight({ ...position, side: next, fleets: [...fleets, [...action]] });
        }
        if (typeof action !== 'number' || !isCell(action) || attacks[side].some((shot) => shot.cell === action)) {
            return Either.ofLeft('Choose an untried square.');
        }
        const shots = [...attacks[side], { cell: action, mark: shotMark(position, action) }];
        const won = shots.filter((shot) => shot.mark === 'Sunk').length === ships.length;
        return Either.ofRight({
            fleets,
            side: next,
            attacks: attacks.with(side, shots),
            result: won ? { winner: side, reason: sides[side] + ' sank all five ships.' } : undefined
        });
    },
    describe(action, position) {
        const name = sides[position.side];
        return typeof action === 'number'
            ? name + ' ' + coordinate(action) + ' · ' + shotMark(position, action)
            : name + ' deployed';
    }
};

export const battleship: PartyGame<Position, Action, View> = {
    ...serverGames.battleship,
    colours: () => sides,
    rules: () => rules,
    view({ fleets, side, attacks, result }, seat) {
        return {
            side,
            result,
            settingUp: fleets.length < 2,
            fleet: fleets[seat] ?? [],
            shots: attacks[seat],
            incoming: attacks[1 - seat]
        };
    },
    isAction(value): value is Action {
        if (typeof value === 'number') {
            return isCell(value);
        }
        return Array.isArray(value) && value.length === ships.length &&
            ships.every((_, index) => Number.isInteger(value[index]));
    }
};

function isCell(cell: number) {
    return Number.isInteger(cell) && cell >= 0 && cell < 100;
}

function shotMark({ fleets, side, attacks }: Position, cell: number): Shot['mark'] {
    for (const [ship, bow] of fleets[1 - side].entries()) {
        const cells = shipCells(bow, ship);
        if (cells.includes(cell)) {
            const sunk = cells.every((point) => point === cell || attacks[side].some((shot) => shot.cell === point));
            return sunk ? 'Sunk' : 'Hit';
        }
    }
    return 'Miss';
}
