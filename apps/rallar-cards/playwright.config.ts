import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5381';
export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-cards-playwright',
    use: {
        baseURL,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    webServer: {
        command: 'npm run dev -- --host 127.0.0.1 --port 5381',
        url: baseURL
    }
});
