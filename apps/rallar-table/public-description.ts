import { checkersGame } from './src/games.ts';

export const publicDescription = {
    ...checkersGame,
    image: '/checkers.webp',
    objective: 'Jump your rival’s pieces and crown your kings.'
};

/**
 * Names the rules of a court's match, in its move list and in the event's policy. The game's own version also counts how
 * two friends reach each other, which no court knows.
 */
export const checkersRulesId = `${checkersGame.id}.v1`;
