import { existsSync } from 'node:fs';

if (
    process.env.VITE_GAME_NIGHT_HEARTS !== 'true' ||
    !existsSync(new URL('../../rallar-cards/server/threshold-game.ts', import.meta.url))
) {
    throw new Error('Run with VITE_GAME_NIGHT_HEARTS=true in a checkout containing both Game Night and Cards.');
}
