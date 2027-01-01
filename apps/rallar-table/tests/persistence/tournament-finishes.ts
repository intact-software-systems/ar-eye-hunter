import { expect } from 'vitest';

import { wonBattleshipGame } from '../battleship/won-battleship-game.ts';
import { wonCheckersGame } from '../checkers/won-checkers-game.ts';
import { chessFinishes } from '../tournament/replay/chess-finishes.ts';
import { blockedDominoes } from '../tournament/replay/dominoes-round.ts';
import { goFinishes } from '../tournament/replay/go-finishes.ts';
import { hexReversiFinishes } from '../tournament/replay/hex-reversi-finishes.ts';
import { publicBoardFinishes } from '../tournament/replay/public-board-finishes.ts';
import { raceFinishes } from '../tournament/replay/race-finishes.ts';

const checkmates = {
    chess: { fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3' },
    shogi: { sfen: 'lnsg1k+Bnl/1r2gB3/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL w S 1', checked: true },
    xiangqi: { fen: 'rnbakabnr/9/1c7/2p1C1p2/p3C3p/9/P1P1P1P1P/9/9/RNBAKABcR b - - 1 4', checked: true }
};

export const goScoreReview = {
    go: scoreReview(9),
    'go-13': scoreReview(13),
    'go-19': scoreReview(19)
};

function scoreReview(size: number) {
    return {
        board: [0, 1, ...Array<null>(size * size - 2).fill(null)],
        history: { length: 3 },
        passes: 2,
        agreed: true,
        dead: [],
        side: 1,
        last: 1
    };
}

const alternatingFinishes = [
    ...chessFinishes.map((finish) => ({ ...finish, position: checkmates[finish.game] })),
    ...goFinishes.map((finish) => ({ ...finish, position: goScoreReview[finish.game] })),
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
        winner: 'winner' in finish ? finish.winner : 0
    }))
];
