import { wonReversiGame } from '../../tests/reversi/won-reversi-game.ts';

export const wonRounds = [
    {
        game: 'hex',
        title: 'Hex',
        cells: 121,
        colour: 'Red',
        moves: alternatingMoves('A1 K1 A2 K2 A3 K3 A4 K4 A5 K5 A6 K6 A7 K7 A8 K8 A9 K9 A10 K10 A11')
    },
    {
        game: 'reversi',
        title: 'Reversi',
        cells: 64,
        colour: 'Black',
        moves: wonReversiGame
    },
    { game: 'four-in-a-row', title: 'Four in a Row', cells: 7, colour: 'Red', moves: alternatingMoves('1 5 2 5 3 5 4') }
] as const;

function alternatingMoves(history: string) {
    return history.split(' ').map((square, index) => ({ square, seat: index % 2 + 1 }));
}

export function toMoveButton(game: typeof wonRounds[number]['game'], square: string) {
    return game === 'four-in-a-row' ? 'Column ' + square : square;
}
