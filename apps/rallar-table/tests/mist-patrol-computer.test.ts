import { expect, it } from 'vitest';

import { catalogue, playerCounts } from '../src/catalogue.ts';
import { levelsFor } from '../src/library/difficulty.ts';
import { isPrivateGame } from '../src/local/private-turn.ts';
import { chooseTurn } from '../src/mist-patrol/choose-turn.ts';
import { mistPatrol } from '../src/mist-patrol/mist-patrol.ts';

it('offers a private two-seat table', () => {
    const game = catalogue.find((game) => game.id === 'mist-patrol');
    expect(game).toMatchObject({ name: 'Mist Patrol', version: 1 });
    expect(playerCounts(game!)).toEqual([2]);
    expect(isPrivateGame('mist-patrol')).toBe(true);
});

it('qualifies five computer levels with legal moves from the acting projection on both sides', () => {
    expect(levelsFor('mist-patrol')).toEqual(['Beginner', 'Easy', 'Medium', 'Hard', 'Expert']);
    const rules = mistPatrol.rules(2);
    for (const side of [0, 1]) {
        for (const [level, opponent] of [['Beginner', 'Easy'], ['Medium', 'Medium'], ['Expert', 'Hard']] as const) {
            let wins = 0;
            let losses = 0;
            for (let seed = 1; seed <= 60; seed++) {
                let state = seed * 21383;
                let position = rules.initial();
                while (!position.result) {
                    state = state * 16807 % 2147483647;
                    const view = mistPatrol.view(position, position.side);
                    if ('orders' in view || view.board.some((unit) => unit && !unit.revealed && unit.seat !== view.side && unit.role !== null)) {
                        throw new Error('Search received a private order or rival identity');
                    }
                    const action = chooseTurn(view, position.side === side ? level : opponent, state / 2147483647);
                    position = rules.apply(position, action!).right!;
                }
                if (position.result.winner === side) {
                    wins++;
                }
                else if (position.result.winner !== 'draw') {
                    losses++;
                }
            }
            if (level === 'Beginner') {
                expect.soft(losses).toBeGreaterThan(wins);
            }
            if (level === 'Expert') {
                expect.soft(wins).toBeGreaterThan(30);
            }
        }
    }
}, 30000);
