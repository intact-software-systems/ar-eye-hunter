import { expect, type Page } from '@playwright/test';

import { wonReversiGame } from '../../tests/reversi/won-reversi-game.ts';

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
    }
] as const;

export const wonRounds = [
    {
        game: 'hex',
        title: 'Hex',
        cells: 121,
        opening: 'Red',
        winner: 'Red',
        winnerSeat: 1,
        moves: alternatingMoves('A1 K1 A2 K2 A3 K3 A4 K4 A5 K5 A6 K6 A7 K7 A8 K8 A9 K9 A10 K10 A11'.split(' '))
    },
    {
        game: 'reversi',
        title: 'Reversi',
        cells: 64,
        opening: 'Black',
        winner: 'Black',
        winnerSeat: 1,
        moves: wonReversiGame.map(({ square, seat }) => ({ move: square, seat }))
    },
    {
        game: 'four-in-a-row',
        title: 'Four in a Row',
        cells: 7,
        opening: 'Red',
        winner: 'Red',
        winnerSeat: 1,
        moves: alternatingMoves('1 5 2 5 3 5 4'.split(' '))
    },
    ...publicBoardRounds
] as const;

export function toMoveButtons(game: typeof wonRounds[number]['game'], move: string) {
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

export async function expectPublicFinish(page: Page, game: typeof publicBoardRounds[number]['game']) {
    if (game === 'mancala') {
        await expect(page.getByRole('group', { name: 'Teal store' })).toHaveText('13');
        await expect(page.getByRole('group', { name: 'Amber store' })).toHaveText('35');
    }
    else if (game === 'hnefatafl') {
        await expect(page.getByRole('button', { name: 'a1 king', exact: true })).toBeDisabled();
    }
    else {
        await expect(page.getByRole('button', { name: 'a1 empty', exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: 'f6 Onyx', exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: / Ivory$/ })).toHaveCount(2);
    }
}
