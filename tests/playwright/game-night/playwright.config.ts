import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

if (
    process.env.VITE_GAME_NIGHT_HEARTS !== 'true' ||
    !existsSync(new URL('../../../apps/rallar-cards/server/threshold-game.ts', import.meta.url))
) {
    throw new Error('Run with VITE_GAME_NIGHT_HEARTS=true in a checkout containing both Game Night and Cards.');
}

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const baseURL = 'http://127.0.0.1:5481';
const target = 'http://127.0.0.1:18381';
export default defineConfig({
    testDir: '.',
    outputDir: '../../../tmp/mixed-game-night',
    workers: 1,
    timeout: 900000,
    expect: { timeout: 45000 },
    use: { baseURL, actionTimeout: 45000, trace: 'off', screenshot: 'off', video: 'off' },
    webServer: [
        {
            command: 'bun run --no-env-file mixed-api.ts',
            stderr: 'ignore',
            url: target + '/api/config',
            timeout: 120000
        },
        {
            cwd: '../../../apps/rallar-table',
            command: 'npm run dev -- --host 127.0.0.1 --port 5281',
            stderr: 'ignore',
            env: { TABLE_API_TARGET: target },
            url: 'http://127.0.0.1:5281'
        },
        {
            cwd: '../../../apps/rallar-cards',
            command: 'npm run dev -- --host 127.0.0.1 --port 5381',
            stderr: 'ignore',
            url: 'http://127.0.0.1:5381'
        },
        {
            cwd: '../../../apps/rallar-game-night',
            command: 'npm run dev -- --host 127.0.0.1 --port 5481',
            stderr: 'ignore',
            env: { GAME_NIGHT_API_TARGET: target },
            url: baseURL
        }
    ]
});
