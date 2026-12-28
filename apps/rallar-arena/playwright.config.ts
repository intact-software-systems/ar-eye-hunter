import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5384';

export default defineConfig({
    testDir: './browser',
    use: {
        baseURL,
        launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
    },
    webServer: [{
        command: 'npm run build && vite preview --host 127.0.0.1 --port 5384 --strictPort',
        url: baseURL,
        env: { ARENA_UNAVAILABLE_APPS: '' }
    }, {
        command:
            'vite build --outDir .artifacts/unavailable && vite preview --outDir .artifacts/unavailable --host 127.0.0.1 --port 5484 --strictPort',
        url: 'http://127.0.0.1:5484',
        env: { ARENA_UNAVAILABLE_APPS: 'rallar-table' }
    }],
    projects: [
        { name: 'keyboard', use: { viewport: { width: 1366, height: 800 } } },
        { name: 'touch', use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } }
    ]
});
