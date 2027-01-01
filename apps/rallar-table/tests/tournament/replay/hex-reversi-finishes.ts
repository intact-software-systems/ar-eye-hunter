export const hexReversiFinishes = [
    {
        game: 'hex',
        actions: [58, 'swap', 0, 10, 11, 21, 22, 32, 33, 43, 44, 54, 55, 65, 66, 76, 77, 87, 88, 98, 99, 109, 110],
        label: 'Winning chain · A1 → A2',
        reason: 'Red connected top to bottom',
        position: { last: 110 }
    },
    {
        game: 'reversi',
        actions: ['f5', 'f6', 'd3', 'e3', 'f3', 'g5', 'h5', 'f4', 'f7'],
        label: 'Black 13 · White 0',
        reason: 'Black 13 – 0 White',
        position: { board: { f7: 0, f6: 0 } }
    }
] as const;
