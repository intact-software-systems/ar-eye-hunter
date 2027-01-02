export const chessFinishes = [
    {
        game: 'chess',
        actions: ['f3', 'e5', 'g4', 'Qh4#'],
        winner: 1,
        reason: 'Checkmate',
        label: 'h4 Black queen'
    },
    {
        game: 'shogi',
        actions: ['7g7f', '3c3d', '8h2b+', '4a5b', 'B*4b', '5a4a', '2b3a'],
        winner: 0,
        reason: 'Checkmate',
        label: '3a Sente horse'
    },
    {
        game: 'xiangqi',
        actions: ['b2e2', 'h7h0', 'e2e6', 'a6a5', 'h2h5', 'i6i5', 'h5e5'],
        winner: 0,
        reason: 'Checkmate',
        label: 'e5 Red cannon'
    }
] as const;
