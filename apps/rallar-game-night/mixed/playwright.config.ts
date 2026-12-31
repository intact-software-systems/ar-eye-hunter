import { defineConfig } from '@playwright/test';

import { triviaEnabled as trivia } from './trivia-enabled.ts';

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
            command: trivia
                ? 'tsc -p tsconfig.trivia.json && bun run --no-env-file trivia/trivia-api.ts'
                : 'bun run --no-env-file serve-mixed-api.ts',
            stderr: 'ignore',
            url: target + '/api/config',
            timeout: 120000
        },
        {
            cwd: '../../rallar-table',
            command: 'npm run dev -- --host 127.0.0.1 --port 5281',
            stderr: 'ignore',
            env: { TABLE_API_TARGET: target },
            url: 'http://127.0.0.1:5281'
        },
        {
            cwd: '../../rallar-cards',
            env: { VITE_CARDS_EIGHTS: 'false' },
            command: 'npm run dev -- --host 127.0.0.1 --port 5381',
            stderr: 'ignore',
            url: 'http://127.0.0.1:5381'
        },
        ...(trivia
            ? [{
                cwd: '../../rallar-party',
                command: 'npm run dev -- --host 127.0.0.1 --port 5581',
                stderr: 'ignore' as const,
                env: { PARTY_API_TARGET: target },
                url: 'http://127.0.0.1:5581'
            }]
            : []),
        {
            cwd: '..',
            command: 'npm run dev -- --host 127.0.0.1 --port 5481',
            stderr: 'ignore',
            env: { GAME_NIGHT_API_TARGET: target },
            url: baseURL
        }
    ]
});
