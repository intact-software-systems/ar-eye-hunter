import { lazy } from 'react';
import {
    backgammonGame,
    checkersGame,
    chessGame,
    fourInARowGame,
    hnefataflGame,
    mancalaGame,
    morrisGame,
    reversiGame
} from './games.ts';

export const catalogue = [{
    ...checkersGame,
    name: 'Checkers',
    image: '/checkers.webp',
    category: 'Strategy',
    duration: '15–30 min',
    objective: 'Jump your rival’s pieces and crown your kings.',
    help: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersHelp })),
    load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame })),
    friend: lazy(async () => ({ default: (await import('./checkers/friend-match.tsx')).FriendMatch }))
}, {
    ...morrisGame,
    name: 'Nine Men’s Morris',
    image: '/morris.webp',
    category: 'Strategy',
    duration: '15–30 min',
    objective: 'Line up three stones to capture one of your rival’s.',
    help: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisHelp })),
    load: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisGame })),
    friend: lazy(async () => ({ default: (await import('./morris/friend-match.tsx')).FriendMatch }))
}, {
    ...reversiGame,
    name: 'Reversi',
    image: '/reversi.webp',
    category: 'Strategy',
    duration: '10–20 min',
    objective: 'Trap discs between yours to flip them to your colour.',
    help: lazy(async () => ({ default: (await import('./reversi/reversi-game.tsx')).ReversiHelp })),
    load: lazy(async () => ({ default: (await import('./reversi/reversi-game.tsx')).ReversiGame })),
    friend: lazy(async () => ({ default: (await import('./reversi/friend-match.tsx')).FriendMatch }))
}, {
    ...fourInARowGame,
    name: 'Four in a Row',
    image: '/four-in-a-row.webp',
    category: 'Strategy',
    duration: '5–10 min',
    objective: 'Drop your discs and connect four before your rival.',
    help: lazy(async () => ({ default: (await import('./four-in-a-row/four-in-a-row-game.tsx')).FourInARowHelp })),
    load: lazy(async () => ({ default: (await import('./four-in-a-row/four-in-a-row-game.tsx')).FourInARowGame })),
    friend: lazy(async () => ({ default: (await import('./four-in-a-row/friend-match.tsx')).FriendMatch }))
}, {
    ...chessGame,
    name: 'Chess',
    image: '/chess.webp',
    category: 'Strategy',
    duration: '20–45 min',
    objective: 'Outmanoeuvre your opponent and checkmate their king.',
    help: lazy(async () => ({ default: (await import('./chess/chess-game.tsx')).ChessHelp })),
    load: lazy(async () => ({ default: (await import('./chess/chess-game.tsx')).ChessGame })),
    friend: lazy(async () => ({ default: (await import('./chess/friend-match.tsx')).FriendMatch }))
}, {
    ...hnefataflGame,
    name: 'Hnefatafl',
    image: '/hnefatafl.webp',
    category: 'Strategy',
    duration: '20–45 min',
    objective: 'Lead the king to safety or close the siege.',
    help: lazy(async () => ({ default: (await import('./hnefatafl/hnefatafl-game.tsx')).HnefataflHelp })),
    load: lazy(async () => ({ default: (await import('./hnefatafl/hnefatafl-game.tsx')).HnefataflGame })),
    friend: lazy(async () => ({ default: (await import('./hnefatafl/friend-match.tsx')).FriendMatch }))
}, {
    ...backgammonGame,
    name: 'Backgammon',
    image: '/backgammon.webp',
    category: 'Strategy',
    duration: '15–30 min',
    objective: 'Roll the dice, hit exposed checkers and race home.',
    help: lazy(async () => ({ default: (await import('./backgammon/backgammon-game.tsx')).BackgammonHelp })),
    load: lazy(async () => ({ default: (await import('./backgammon/backgammon-game.tsx')).BackgammonGame })),
    friend: lazy(async () => ({ default: (await import('./backgammon/friend-match.tsx')).FriendMatch }))
}, {
    ...mancalaGame,
    name: 'Mancala',
    image: '/mancala.webp',
    category: 'Strategy',
    duration: '10–20 min',
    objective: 'Sow seeds and fill your store.',
    help: lazy(async () => ({ default: (await import('./mancala/mancala-game.tsx')).MancalaHelp })),
    load: lazy(async () => ({ default: (await import('./mancala/mancala-game.tsx')).MancalaGame })),
    friend: lazy(async () => ({ default: (await import('./mancala/friend-match.tsx')).FriendMatch }))
}];
