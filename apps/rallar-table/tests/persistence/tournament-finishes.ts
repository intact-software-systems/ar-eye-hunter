import { expect } from 'vitest';

import { wonBattleshipGame } from '../battleship/won-battleship-game.ts';
import { wonCheckersGame } from '../checkers/won-checkers-game.ts';
import { blockedDominoes } from '../tournament/replay/dominoes-round.ts';
import { hexReversiFinishes } from '../tournament/replay/hex-reversi-finishes.ts';
import { publicBoardFinishes } from '../tournament/replay/public-board-finishes.ts';
import { raceFinishes } from '../tournament/replay/race-finishes.ts';

const alternatingFinishes = [
    ...hexReversiFinishes,
    ...publicBoardFinishes,
    {
        game: 'battleship',
        actions: wonBattleshipGame,
        reason: 'Navy sank all five ships.',
        position: { shots: expect.arrayContaining([{ cell: 91, mark: 'Sunk' }]) }
    },
    {
        game: 'four-in-a-row',
        actions: [0, 4, 1, 4, 2, 4, 3],
        reason: 'Four in a row',
        position: { columns: [[0], [0], [0], [0], [1, 1, 1], [], []] }
    },
    {
        game: 'black-hole',
        actions: [0, 1, 2, 3, 10, 4, 5, 6, 7, 8, 9, 17, 12, 11, 15, 13, 14, 18, 19, 20],
        reason: 'F2 · Red 11 · Blue 13. Lower sum wins.',
        position: { last: 20 }
    },
    {
        game: 'checkers',
        actions: wonCheckersGame,
        reason: 'Ivory has no legal moves.',
        position: { board: { h8: 'redKing' } }
    }
] as const;

export const pendingDominoesDraw = {
    seat: 0,
    match: {
        revision: 11,
        position: { side: 0, stockCount: 11, opponentCount: 5, hand: [[2, 4], [2, 3], [0, 4], [6, 6]] }
    }
};

export const tournamentFinishes = [
    ...raceFinishes,
    {
        game: 'dominoes',
        actions: blockedDominoes.turns.map(({ action }) => action),
        seats: blockedDominoes.turns.map(({ seat }) => seat),
        dice: [],
        winner: 1,
        reason: 'Blocked · Ivory earns 18 points',
        position: { counts: [8, 4], stockCount: 0, chain: { length: 16 } }
    } as const,
    ...alternatingFinishes.map((finish) => ({
        ...finish,
        seats: finish.actions.map((_, revision) => revision % 2),
        dice: [],
        winner: 0
    }))
];
