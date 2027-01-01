export const publicBoardFinishes = [
    {
        game: 'nine-mens-morris',
        label: 'd7 Ivory',
        actions: [
            { from: null, to: 0, remove: null },
            { from: null, to: 16, remove: null },
            { from: null, to: 1, remove: null },
            { from: null, to: 18, remove: null },
            { from: null, to: 2, remove: 16 },
            { from: null, to: 20, remove: null },
            { from: null, to: 3, remove: null },
            { from: null, to: 22, remove: null },
            { from: null, to: 4, remove: 18 },
            { from: null, to: 16, remove: null },
            { from: null, to: 5, remove: null },
            { from: null, to: 18, remove: null },
            { from: null, to: 6, remove: 16 },
            { from: null, to: 16, remove: null },
            { from: null, to: 8, remove: null },
            { from: null, to: 12, remove: null },
            { from: null, to: 10, remove: null },
            { from: null, to: 11, remove: null },
            { from: 1, to: 9, remove: 18 },
            { from: 11, to: 19, remove: null },
            { from: 9, to: 1, remove: 12 },
            { from: 19, to: 11, remove: null },
            { from: 1, to: 9, remove: 16 },
            { from: 11, to: 19, remove: null },
            { from: 9, to: 1, remove: 20 }
        ],
        reason: 'Fewer than three pieces left.',
        position: { board: { 1: 0, 19: 1, 20: null, 22: 1 }, reserves: [0, 0] }
    },
    {
        game: 'mancala',
        label: 'Teal store',
        actions: [0, 10, 2, 7, 4, 10, 0, 8, 0, 7, 1, 8, 4, 10, 3, 7, 5, 8, 0, 7, 2],
        reason: 'Teal 31 · Amber 17',
        position: { board: [0, 0, 0, 0, 0, 0, 31, 0, 0, 0, 0, 0, 0, 17] }
    },
    {
        game: 'hnefatafl',
        label: 'c7 king',
        actions: [
            { from: 56, to: 45 },
            { from: 58, to: 91 },
            { from: 33, to: 35 },
            { from: 70, to: 68 },
            { from: 3, to: 36 },
            { from: 59, to: 92 },
            { from: 77, to: 79 },
            { from: 60, to: 57 },
            { from: 55, to: 56 },
            { from: 57, to: 46 },
            { from: 56, to: 57 },
            { from: 38, to: 39 },
            { from: 36, to: 47 }
        ],
        reason: 'King captured',
        position: { board: { 45: 'attacker', 46: 'king', 47: 'attacker', 68: null } }
    }
] as const;
