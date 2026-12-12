import { defineConfig, devices } from '@playwright/test';

const origin = 'http://127.0.0.1:4281';
export default defineConfig({
    testDir: '../../tests/playwright/fjordfall',
    outputDir: '../../tmp/fjordfall-playwright',
    timeout: 60000,
    use: { baseURL: origin, actionTimeout: 7500, trace: 'retain-on-failure' },
    projects: [
        {
            name: 'desktop',
            testIgnore: ['touch.spec.ts', 'multiplayer.spec.ts'],
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1366, height: 768 },
                launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
            }
        },
        {
            name: 'tablet',
            testIgnore: ['desktop.spec.ts', 'multiplayer.spec.ts'],
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 820, height: 1180 },
                hasTouch: true,
                launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
            }
        },
        {
            name: 'phone',
            grepInvert: /@chromium-touch/,
            testIgnore: ['desktop.spec.ts', 'multiplayer.spec.ts'],
            use: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }
        }
    ],
    webServer: { command: 'vite build && vite preview --host 127.0.0.1 --port 4281 --strictPort', url: origin }
});
