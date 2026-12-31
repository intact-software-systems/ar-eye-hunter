import { defineConfig } from '@playwright/test';

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const baseURL = 'http://127.0.0.1:5481';
const target = 'http://127.0.0.1:18481';
export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/game-night-playwright',
    workers: 1,
    timeout: 180000,
    expect: { timeout: 30000 },
    use: { baseURL, actionTimeout: 30000, trace: 'off', screenshot: 'off', video: 'off' },
    webServer: [
        {
            cwd: '../rallar-table',
            command: 'bun run --no-env-file server/local-checkers-api.ts',
            url: target + '/api/config'
        },
        {
            cwd: '../rallar-table',
            command: 'npm run dev -- --host 127.0.0.1 --port 5281',
            env: { TABLE_API_TARGET: target },
            url: 'http://127.0.0.1:5281'
        },
        { command: 'npm run dev -- --host 127.0.0.1 --port 5481', url: baseURL }
    ]
});
