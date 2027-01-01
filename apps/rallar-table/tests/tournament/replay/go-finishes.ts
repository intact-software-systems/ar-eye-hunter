import { goGames } from '../../game-night/event-games.ts';

export const goFinishes = goGames.map(([game, title]) => ({
    game,
    title,
    actions: [0, 1, 'pass', 'pass', 'agree', 'agree'] as const,
    label: 'Black 1 · White 8.5',
    reason: 'Black 1 · White 8.5 · White by 7.5',
    winner: 1 as const
}));
