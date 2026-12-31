import { existsSync } from 'node:fs';

if (
    process.env.VITE_GAME_NIGHT_HEARTS !== 'true' ||
    !existsSync(new URL('../../rallar-cards/server/threshold-game.ts', import.meta.url))
) {
    throw new Error('Run with VITE_GAME_NIGHT_HEARTS=true in a checkout containing both Game Night and Cards.');
}

export const triviaEnabled = process.env.VITE_GAME_NIGHT_TRIVIA === 'true';
if (triviaEnabled && !existsSync(new URL('../../rallar-party/server/trivia-game.ts', import.meta.url))) {
    throw new Error('VITE_GAME_NIGHT_TRIVIA=true also requires Party in this checkout.');
}
