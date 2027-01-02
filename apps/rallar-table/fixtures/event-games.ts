export const raceGames = [
    ['ludo', 'Ludo'],
    ['chinese-checkers', 'Chinese Checkers'],
    ['backgammon', 'Backgammon']
] as const;

export const chessGames = [
    ['chess', 'Chess'],
    ['shogi', 'Shogi'],
    ['xiangqi', 'Xiangqi']
] as const;

export const goGames = [
    ['go', '9×9 Go'],
    ['go-13', '13×13 Go'],
    ['go-19', '19×19 Go']
] as const;

export const eventGames = [
    ['checkers', 'Checkers'],
    ['battleship', 'Battleship'],
    ['dominoes', 'Dominoes'],
    ['black-hole', 'Black Hole'],
    ['stigespill', 'Stigespill Classic'],
    ['mist-patrol', 'Mist Patrol'],
    ['signal-runs', 'Signal Runs'],
    ['harbor-tiles', 'Harbor Tiles'],
    ['sugoroku', 'Sugoroku'],
    ['stigespill-tactical', 'Stigespill Tactical'],
    ['festival-faces', 'Festival Faces'],
    ['ridge-lines', 'Ridge Lines'],
    ['night-market', 'Night Market'],
    ['waypoints', 'Waypoints'],
    ['lantern-case', 'Lantern Case'],
    ['word-ferries', 'Word Ferries'],
    ['hex', 'Hex'],
    ['reversi', 'Reversi'],
    ['four-in-a-row', 'Four in a Row'],
    ['nine-mens-morris', 'Nine Men’s Morris'],
    ['mancala', 'Mancala'],
    ['hnefatafl', 'Hnefatafl'],
    ...raceGames,
    ...chessGames,
    ...goGames
] as const;

/** What the standalone Game Night offers: the games without dice, shuffles and hidden values. */
export const replayedGames = [
    ['checkers', 'Checkers'],
    ['black-hole', 'Black Hole'],
    ['harbor-tiles', 'Harbor Tiles'],
    ['ridge-lines', 'Ridge Lines'],
    ['night-market', 'Night Market'],
    ['hex', 'Hex'],
    ['reversi', 'Reversi'],
    ['four-in-a-row', 'Four in a Row'],
    ['nine-mens-morris', 'Nine Men’s Morris'],
    ['mancala', 'Mancala'],
    ['hnefatafl', 'Hnefatafl'],
    ['chinese-checkers', 'Chinese Checkers'],
    ...chessGames,
    ...goGames
] as const;
