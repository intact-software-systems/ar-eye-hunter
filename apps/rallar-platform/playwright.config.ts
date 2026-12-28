import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5385';

export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/platform-playwright',
    use: {
        baseURL,
        javaScriptEnabled: false,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    webServer: {
        command: 'npm run build && vite preview --host 127.0.0.1 --port 5385 --strictPort',
        url: baseURL
    }
});
