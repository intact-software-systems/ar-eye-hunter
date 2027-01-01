import { defineConfig, devices } from '@playwright/test';
import { chromiumLaunch } from './chromium-launch.ts';

const running = process.env.FJORDFALL_TEST_ORIGIN;
const origin = running || 'http://127.0.0.1:4282';
const api = 'http://127.0.0.1:18190';

export default defineConfig({
    testDir: '../../tests/playwright/fjordfall',
    testMatch: ['**/multiplayer.spec.ts', '**/library.spec.ts', '**/page-headers.spec.ts'],
    outputDir: '../../tmp/fjordfall-multiplayer',
    preserveOutput: 'never',
    timeout: 120_000,
    expect: { timeout: 15_000 },
    workers: 1,
    use: {
        ...devices['Desktop Chrome'],
        baseURL: origin,
        viewport: { width: 1366, height: 768 },
        launchOptions: chromiumLaunch,
        actionTimeout: 15_000,
        trace: 'off',
        screenshot: 'off',
        video: 'off'
    },
    webServer: running ? undefined : [
        {
            command: 'npm run start:rallar',
            url: api + '/api/config',
            env: { FJORDFALL_API_PORT: '18190', FJORDFALL_ORIGIN: origin }
        },
        {
            command: 'vite build && vite preview --host 127.0.0.1 --port 4282 --strictPort',
            url: origin,
            env: { FJORDFALL_API_TARGET: api }
        }
    ]
});
