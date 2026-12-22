import { lazy } from 'react';

export const games = [{
    id: 'checkers',
    name: 'Checkers',
    image: '/checkers.webp',
    category: 'Strategy',
    load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame })),
    friend: lazy(async () => ({ default: (await import('./checkers/friend-match.tsx')).FriendMatch }))
}];
