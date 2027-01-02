const turns =
    'c3-d4 f6-e5 d4-f6 e7-g5 g3-h4 d8-e7 h4-f6-d8 g7-f6 b2-c3 d6-e5 a3-b4 e5-f4 e3-g5-e7 f8-d6 b4-a5 d6-e5 c1-b2 b6-c5 d8-b6-d4-f6 h6-g5 f6-h4 h8-g7 c3-d4 a7-b6 a5-c7 b8-d6 d2-c3 d6-e5 d4-f6-h8';

/** Every turn of a game of checkers that Red, who opens it, wins by capture: the squares each turn passes. */
export const wonCheckersGame: readonly string[][] = turns.split(' ').map((turn) => turn.split('-'));
