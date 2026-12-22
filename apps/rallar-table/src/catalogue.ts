import { lazy } from 'react';

export const catalogue = [{
    id: 'checkers',
    name: 'Checkers',
    image: '/checkers.webp',
    category: 'Strategy',
    help: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersHelp })),
    load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame })),
    friend: lazy(async () => ({ default: (await import('./checkers/friend-match.tsx')).FriendMatch }))
}];
