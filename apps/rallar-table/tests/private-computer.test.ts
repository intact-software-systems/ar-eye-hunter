import { expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { battleship } from '../src/battleship/battleship.ts';
import * as Battleship from '../src/battleship/choose-turn.ts';
import type { Difficulty } from '../src/computer-match.tsx';
import * as Dominoes from '../src/dominoes/choose-turn.ts';
import {
    createDominoes,
    dominoes,
    type Position,
    type Tile
} from '../src/dominoes/dominoes.ts';
import type { PartyGame } from '../src/party/party-game.ts';
import type {
    TableRules,
    TurnState
} from '../src/table-match.ts';
import { compareSeats } from './compare-seats.ts';

interface Contest<P extends TurnState, A, V extends TurnState> {
    readonly opening: P;
    readonly game: PartyGame<P, A, V>;
    readonly rules: TableRules<P, A>;
    readonly chooseTurn: (view: V, level: Difficulty, random: () => number) => A | undefined;
}

const matchups = [['Easy', 'Beginner'], ['Expert', 'Hard']] as const;

it.each([0, 1] as const)('targets corners or central shipping lanes independently of the hidden fleet for seat %i', (seat) => {
    const rules = battleship.rules(2);
    const own = [0, 10, 20, 30, 40];
    const targets = [];
    for (const hidden of [[90, 80, 70, 60, 50], [100, 101, 102, 103, 104]]) {
        const first = rules.apply(rules.initial(), seat === 0 ? own : hidden).right!;
        const deployed = rules.apply(first, seat === 0 ? hidden : own).right!;
        const position = seat === 0 ? deployed : rules.apply(deployed, 99).right!;
        const view = battleship.view(position, seat);
        expect(view).toStrictEqual({
            side: seat,
            result: undefined,
            settingUp: false,
            fleet: own,
            incoming: seat === 0 ? [] : [{ cell: 99, mark: 'Miss' }],
            shots: []
        });

        const beginner = Battleship.chooseTurn(view, 'Beginner', () => 0.25);
        const expert = Battleship.chooseTurn(view, 'Expert', () => 0.25);
        expect([0, 9, 90, 99]).toContain(beginner);
        expect([44, 45, 54, 55]).toContain(expert);
        expect(beginner).not.toEqual(Battleship.chooseTurn(view, 'Easy', () => 0.25));
        expect(expert).not.toEqual(Battleship.chooseTurn(view, 'Hard', () => 0.25));
        expect(rules.apply(position, beginner!).right).toBeDefined();
        expect(rules.apply(position, expert!).right).toBeDefined();
        targets.push({ beginner, expert });
    }
    expect(targets[0]).toEqual(targets[1]);
});

it.each([0, 1] as const)('chooses distinct placements without knowing the rival hand or stock for seat %i', (seat) => {
    const rules = createDominoes(createSeededRandom(seat === 0 ? 5 : 23));
    const start = rules.initial();
    const deal = [...start.hands.flat(), ...start.stock];
    const toOpening = (tiles: readonly Tile[]): Position => ({
        ...start,
        hands: [tiles.slice(0, 7), tiles.slice(7, 14)],
        stock: tiles.slice(14)
    });
    const rival = seat === 0 ? 7 : 1;
    const swapped = deal.with(rival, deal[14]).with(14, deal[rival]);
    const choices = [];
    for (const opening of [toOpening(deal), toOpening(swapped)]) {
        const position = seat === 0 ? opening : rules.apply(opening, [0, 'right']).right!;
        const view = dominoes.view(position, seat);
        expect(view).toStrictEqual({
            side: seat,
            result: undefined,
            chain: seat === 0 ? [] : [deal[0]],
            hand: deal.slice(7 * seat, 7 * seat + 7),
            opponentCount: 7 - seat,
            stockCount: 14
        });

        const beginner = Dominoes.chooseTurn(view, 'Beginner', 0);
        const expert = Dominoes.chooseTurn(view, 'Expert', 0);
        expect(beginner).not.toEqual(Dominoes.chooseTurn(view, 'Easy', 0));
        expect(expert).not.toEqual(Dominoes.chooseTurn(view, 'Hard', 0));
        expect(beginner).not.toEqual(expert);
        expect(rules.apply(position, beginner!).right).toBeDefined();
        expect(rules.apply(position, expert!).right).toBeDefined();
        choices.push({ beginner, expert });
    }
    expect(choices[0]).toEqual(choices[1]);
});

it.each(matchups)('Battleship %s beats %s more often over paired fleets', (stronger, weaker) => {
    const rules = battleship.rules(2);
    compareSeats(stronger, weaker, {
        pairs: 32,
        play(seed, levels) {
            return playGame({ game: battleship, rules, opening: rules.initial(), chooseTurn: Battleship.chooseTurn }, levels, seed);
        }
    });
});

it.each(matchups)('Dominoes %s beats %s more often over paired deals', (stronger, weaker) => {
    const rules = createDominoes(createSeededRandom(73));
    const openings = Array.from({ length: 32 }, () => rules.initial());
    compareSeats(stronger, weaker, {
        pairs: openings.length,
        play(seed, levels) {
            return playGame(
                {
                    game: dominoes,
                    rules,
                    opening: openings[seed - 1],
                    chooseTurn: (view, level, random) => Dominoes.chooseTurn(view, level, random())
                },
                levels,
                seed
            );
        }
    });
});

function playGame<P extends TurnState, A, V extends TurnState>(
    contest: Contest<P, A, V>,
    levels: readonly [Difficulty, Difficulty],
    seed: number
) {
    const random = createSeededRandom(seed);
    let position = contest.opening;
    for (let turn = 0; !position.result && turn < 202; turn++) {
        const view = contest.game.view(position, position.side);
        const level = levels[position.side];
        const action = contest.chooseTurn(view, level, random);
        const next = action === undefined ? undefined : contest.rules.apply(position, action).right;
        if (!next) {
            throw new Error(contest.game.id + ' illegal ' + level + ' turn ' + turn + ' seed ' + seed);
        }
        position = next;
    }
    if (!position.result) {
        throw new Error(contest.game.id + ' unfinished game for seed ' + seed);
    }
    const finalView = contest.game.view(position, position.side);
    for (const level of levels) {
        expect(contest.chooseTurn(finalView, level, random)).toBeUndefined();
    }
    return position.result.winner;
}
