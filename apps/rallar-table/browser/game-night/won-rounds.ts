import { expect, type Page } from '@playwright/test';

import { chessGames } from '../../tests/game-night/event-games.ts';
import { wonReversiGame } from '../../tests/reversi/won-reversi-game.ts';
import { chessFinishes } from '../../tests/tournament/replay/chess-finishes.ts';
import { clickSquare, play } from '../players.ts';

export const onyxWin = [
    'b2',
    'd7',
    'a7',
    'd5',
    'a1',
    'd6×a7',
    'g1',
    'a4',
    'd1×a4',
    'f6',
    'd2',
    'b6×b2',
    'd3×d7',
    'd7×a1',
    'a1×d6',
    'd6×a1',
    'a1×d6',
    'd6×d3',
    'd2–d3',
    'd7–g7',
    'd3–d2',
    'g7–d7×d2',
    'g1–f4',
    'd7–a7',
    'f4–g1×a7',
    'f6–f4',
    'g1–b4',
    'f4–f6×a1'
];

export const amberWin = [3, 2, 12, 3, 8, 2, 9, 4, 12, 7, 5, 12, 9, 6];

export const defendersWin = 'b6–b8 d6–d3 a4–c4 e5–c5 c4–a4 e6–e3 a4–c4 f6–b6 c4–a4 b6–b1 a4–c4 b1–a1'.split(' ');

const chessBoards = {
    chess: { cells: 64, opening: 'White', winner: 'Black', reloadAfter: 3 },
    shogi: { cells: 81, opening: 'Sente', winner: 'Sente', reloadAfter: 3 },
    xiangqi: { cells: 90, opening: 'Red', winner: 'Red', reloadAfter: 2 }
};

export const chessRounds = chessGames.map(([game, title]) => {
    const finish = chessFinishes.find((entry) => entry.game === game);
    if (!finish) {
        throw new Error('Missing checkmate for ' + title);
    }
    return {
        game,
        title,
        ...chessBoards[game],
        winnerSeat: finish.winner + 1,
        finalSquare: finish.label,
        moves: alternatingMoves(finish.actions)
    };
});

export const publicBoardRounds = [
    {
        game: 'nine-mens-morris',
        title: 'Nine Men’s Morris',
        cells: 24,
        opening: 'Ivory',
        reloadAfter: 18,
        winner: 'Onyx',
        winnerSeat: 2,
        moves: alternatingMoves(onyxWin)
    },
    {
        game: 'mancala',
        title: 'Mancala',
        cells: 12,
        opening: 'Teal',
        reloadAfter: 1,
        winner: 'Amber',
        winnerSeat: 2,
        moves: amberWin.map((pit) => ({ move: 'Pit ' + pit, seat: pit <= 6 ? 1 : 2 }))
    },
    {
        game: 'hnefatafl',
        title: 'Hnefatafl',
        cells: 121,
        opening: 'Attackers',
        reloadAfter: 8,
        winner: 'Defenders',
        winnerSeat: 2,
        moves: alternatingMoves(defendersWin)
    },
    ...chessRounds
] as const;

export const wonRounds = [
    {
        game: 'hex',
        timed: false,
        title: 'Hex',
        cells: 121,
        opening: 'Red',
        winner: 'Red',
        winnerSeat: 1,
        moves: alternatingMoves('A1 K1 A2 K2 A3 K3 A4 K4 A5 K5 A6 K6 A7 K7 A8 K8 A9 K9 A10 K10 A11'.split(' '))
    },
    {
        game: 'reversi',
        timed: false,
        title: 'Reversi',
        cells: 64,
        opening: 'Black',
        winner: 'Black',
        winnerSeat: 1,
        moves: wonReversiGame.map(({ square, seat }) => ({ move: square, seat }))
    },
    {
        game: 'four-in-a-row',
        timed: false,
        title: 'Four in a Row',
        cells: 7,
        opening: 'Red',
        winner: 'Red',
        winnerSeat: 1,
        moves: alternatingMoves('1 5 2 5 3 5 4'.split(' '))
    },
    ...publicBoardRounds.map((round) => ({ ...round, timed: true } as const))
] as const;

interface RoundMove {
    readonly game: typeof wonRounds[number]['game'];
    readonly move: string;
}

const chessPaths: Record<string, string[]> = {
    f3: ['f2', 'f3'],
    e5: ['e7', 'e5'],
    g4: ['g2', 'g4'],
    'Qh4#': ['d8', 'h4']
};

export async function playRoundMove(page: Page, { game, move }: RoundMove, stationSeat: number | 'online') {
    if (stationSeat !== 'online') {
        await expect(page.getByText('to move · Seat ' + stationSeat)).toBeVisible();
    }
    if (game === 'shogi' && move.startsWith('B*')) {
        await page.getByRole('group', { name: 'Sente hand' }).getByRole('button', { name: 'Drop bishop' }).click();
        await clickSquare(page, move.slice(2));
        return;
    }
    const squares = toMoveButtons(game, move);
    if (stationSeat === 'online') {
        await play(page, squares);
    }
    else {
        for (const square of squares) {
            await clickSquare(page, square);
        }
    }
    if (game === 'shogi' && move.endsWith('+')) {
        await page.getByRole('button', { name: 'Promote', exact: true }).click();
    }
}

function toMoveButtons(game: RoundMove['game'], move: string) {
    if (game === 'chess') {
        return chessPaths[move];
    }
    if (game === 'shogi' || game === 'xiangqi') {
        return [move.slice(0, 2), move.slice(2, 4)];
    }
    if (game === 'four-in-a-row') {
        return ['Column ' + move];
    }
    if (game === 'mancala') {
        return [move + ','];
    }
    return move.split(/[–×]/);
}

function alternatingMoves(history: readonly string[]) {
    return history.map((move, index) => ({ move, seat: index % 2 + 1 }));
}

export function movesList(page: Page) {
    return page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
}

export async function expectPublicFinish(page: Page, round: typeof publicBoardRounds[number]) {
    const { game } = round;
    if (game === 'mancala') {
        await expect(page.getByRole('group', { name: 'Teal store' })).toHaveText('13');
        await expect(page.getByRole('group', { name: 'Amber store' })).toHaveText('35');
    }
    else if (game === 'hnefatafl') {
        await expect(page.getByRole('button', { name: 'a1 king', exact: true })).toBeDisabled();
    }
    else if (game === 'nine-mens-morris') {
        await expect(page.getByRole('button', { name: 'a1 empty', exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: 'f6 Onyx', exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: / Ivory$/ })).toHaveCount(2);
    }
    else {
        await expect(page.getByRole('button', { name: round.finalSquare, exact: true })).toBeDisabled();
    }
}
