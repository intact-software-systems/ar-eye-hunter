import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5383';

export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-hub-playwright',
    use: {
        baseURL,
        javaScriptEnabled: false,
        launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
    },
    projects: [
        { name: 'keyboard' },
        { name: 'touch without artwork', use: { hasTouch: true, viewport: { width: 320, height: 640 } } }
    ],
    webServer: {
        command: 'npm run build && vite preview --host 127.0.0.1 --port 5383 --strictPort',
        url: baseURL
    }
});
