import { defineConfig } from '@playwright/test';
import { generateVAPIDKeys } from 'web-push';

// Failed invitation flows can leave private links in browser snapshots.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

const baseURL = 'http://127.0.0.1:5281';
const upstream = 'http://127.0.0.1:18281';
export default defineConfig({
    expect: { timeout: 10000 },
    testDir: './browser',
    outputDir: '../../tmp/rallar-table-playwright',
    workers: 1,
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
        command: 'npm run dev:api',
        url: upstream + '/api/config',
        env: {
            TABLE_ORIGIN: baseURL,
            TABLE_API_PORT: '18281',
            RALLAR_WEB_PUSH_VAPID_JSON: JSON.stringify({
                ...generateVAPIDKeys(),
                subject: 'mailto:table-tests@example.com'
            })
        }
    }, {
        command: 'npm run dev -- --host 127.0.0.1 --port 5281',
        url: baseURL,
        env: { TABLE_API_TARGET: upstream, VITE_GAME_NIGHT: 'true' }
    }]
});
