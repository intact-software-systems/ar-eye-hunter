export const ludoGame = { id: 'ludo', name: 'Ludo', version: 1, counts: [2, 3, 4] } as const;
export const chineseCheckersGame = {
    id: 'chinese-checkers',
    name: 'Chinese Checkers',
    version: 1,
    counts: [2, 3, 4, 6]
} as const;
export const battleshipGame = { id: 'battleship', name: 'Battleship', version: 1, counts: [2] } as const;
export const dominoesGame = { id: 'dominoes', name: 'Dominoes', version: 1, counts: [2] } as const;
export const goGame = { id: 'go', name: '9×9 Go', version: 1, counts: [2], size: 9 } as const;
export const go13Game = { id: 'go-13', name: '13×13 Go', version: 1, counts: [2], size: 13 } as const;
export const go19Game = { id: 'go-19', name: '19×19 Go', version: 1, counts: [2], size: 19 } as const;
export const goGames = [goGame, go13Game, go19Game] as const;
export const blackHoleGame = { id: 'black-hole', name: 'Black Hole', version: 1, counts: [2] } as const;
const stigespillGame = {
    id: 'stigespill',
    version: 1,
    counts: [2, 3, 4],
    name: 'Stigespill Classic',
    pawns: 1
} as const;
const stigespillTacticalGame = {
    id: 'stigespill-tactical',
    version: 1,
    counts: [2, 3, 4],
    name: 'Stigespill Tactical',
    pawns: 2
} as const;
export const stigespillGames = [stigespillGame, stigespillTacticalGame] as const;
export const sugorokuGame = { id: 'sugoroku', name: 'Sugoroku', version: 1, counts: [2, 3, 4] } as const;
