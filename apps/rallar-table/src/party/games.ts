export const ludoGame = { id: 'ludo', version: 1, counts: [2, 3, 4] } as const;
export const chineseCheckersGame = { id: 'chinese-checkers', version: 1, counts: [2, 3, 4, 6] } as const;
export const battleshipGame = { id: 'battleship', version: 1, counts: [2] } as const;
export const dominoesGame = { id: 'dominoes', version: 1, counts: [2] } as const;
export const goGame = { id: 'go', version: 1, counts: [2], size: 9 } as const;
export const go13Game = { id: 'go-13', version: 1, counts: [2], size: 13 } as const;
export const go19Game = { id: 'go-19', version: 1, counts: [2], size: 19 } as const;
export const goGames = [goGame, go13Game, go19Game] as const;
