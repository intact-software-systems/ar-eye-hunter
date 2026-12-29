import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5282';
export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-party-playwright',
    use: { baseURL, launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } },
    webServer: [{ command: 'npm run dev:api', url: 'http://127.0.0.1:18282/api/config', timeout: 90000 }, {
        command: 'npm run dev -- --host 127.0.0.1',
        url: baseURL
    }]
});
