import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5281';
export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-table-playwright',
    workers: 1,
    use: {
        baseURL,
        viewport: { width: 1440, height: 900 },
        screenshot: 'only-on-failure',
        launchOptions: { args: ['--enable-unsafe-swiftshader'] }
    },
    webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 5281', url: baseURL }
});
