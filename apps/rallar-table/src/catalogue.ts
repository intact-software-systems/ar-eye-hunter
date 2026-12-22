import { lazy } from 'react';
import { checkersGame, morrisGame, reversiGame } from './games.ts';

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
}];
