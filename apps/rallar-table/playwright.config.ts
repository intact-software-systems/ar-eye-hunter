import { defineConfig } from '@playwright/test';

// Failed invitation flows can leave private links in browser snapshots.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

const baseURL = 'http://127.0.0.1:5281';
const upstream = 'http://127.0.0.1:18281';
export default defineConfig({
    expect: { timeout: 10000 },
    testDir: './browser',
    outputDir: '../../tmp/rallar-table-playwright',
    workers: 1,
    // The game night tests take more than half of the suite's time, so the release gate divides them by themselves.
    projects: [
        { name: 'game-night', testMatch: '**/game-night/**/*.spec.ts' },
        { name: 'everything-else', testIgnore: '**/game-night/**' }
    ],
    use: {
        baseURL,
        actionTimeout: 12000,
        viewport: { width: 1440, height: 900 },
        launchOptions: {
            args: [
                '--enable-unsafe-swiftshader',
                '--disable-background-timer-throttling',
                '--disable-renderer-backgrounding'
            ]
        }
    },
    webServer: [{
        command:
            'bun run --no-env-file --preload ./browser/game-night/alerts/test-push-provider.ts ../api-v1/src/main.ts',
        url: upstream + '/api/config',
        env: {
            TABLE_ORIGIN: baseURL,
            TABLE_MATCHMAKING: process.env.TABLE_MATCHMAKING ?? 'true',
            TABLE_API_PORT: '18281',
            TABLE_NEARBY: process.env.TABLE_NEARBY ?? 'true',
            TABLE_PARTIES: process.env.TABLE_PARTIES ?? 'true'
        }
    }, {
        command: 'npm run dev -- --host 127.0.0.1 --port 5281',
        url: baseURL,
        env: {
            TABLE_API_TARGET: upstream,
            VITE_TABLE_COURT_GAMES: 'true',
            VITE_GAME_NIGHT: 'true',
            VITE_TABLE_MATCHMAKING: process.env.TABLE_MATCHMAKING ?? 'true',
            VITE_TABLE_NEARBY: process.env.TABLE_NEARBY ?? 'true',
            VITE_TABLE_PARTIES: process.env.TABLE_PARTIES ?? 'true'
        }
    }]
});
