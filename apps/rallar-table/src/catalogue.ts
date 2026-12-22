import { lazy } from 'react';

export const catalogue = [{
    id: 'checkers',
    name: 'Checkers',
    image: '/checkers.webp',
    category: 'Strategy',
    duration: '15–30 min',
    objective: 'Jump your rival’s pieces and crown your kings.',
    help: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersHelp })),
    load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame })),
    friend: lazy(async () => ({ default: (await import('./checkers/friend-match.tsx')).FriendMatch }))
}, {
    id: 'nine-mens-morris',
    name: 'Nine Men’s Morris',
    image: '/morris.webp',
    category: 'Strategy',
    duration: '15–30 min',
    objective: 'Line up three stones to capture one of your rival’s.',
    help: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisHelp })),
    load: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisGame })),
    friend: lazy(async () => ({ default: (await import('./morris/friend-match.tsx')).FriendMatch }))
}];
