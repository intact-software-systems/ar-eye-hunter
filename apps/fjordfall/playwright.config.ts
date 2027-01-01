import { defineConfig, devices } from '@playwright/test';
import { chromiumLaunch } from './chromium-launch.ts';

const origin = 'http://127.0.0.1:4281';
// Software rendering can stall clicks, screenshots and visual assertions during world switches.
const softwareRendering = {
    timeout: 90000,
    expect: { timeout: 15000 }
};
const chromium = {
    ...devices['Desktop Chrome'],
    launchOptions: chromiumLaunch
};

export default defineConfig({
    testDir: '../../tests/playwright/fjordfall',
    outputDir: '../../tmp/fjordfall-playwright',
    timeout: 60000,
    use: { baseURL: origin, actionTimeout: 15000, trace: 'retain-on-failure' },
    projects: [
        {
            name: 'desktop',
            ...softwareRendering,
            testIgnore: ['touch.spec.ts', 'multiplayer.spec.ts', 'page-headers.spec.ts'],
            use: {
                ...chromium,
                viewport: { width: 1366, height: 768 }
            }
        },
        {
            name: 'tablet',
            ...softwareRendering,
            testIgnore: ['desktop.spec.ts', 'multiplayer.spec.ts', 'page-headers.spec.ts'],
            use: {
                ...chromium,
                viewport: { width: 820, height: 1180 },
                hasTouch: true
            }
        },
        {
            name: 'phone',
            grepInvert: /@chromium-touch/,
            testIgnore: ['desktop.spec.ts', 'multiplayer.spec.ts', 'page-headers.spec.ts'],
            use: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }
        }
    ],
    webServer: { command: 'vite build && vite preview --host 127.0.0.1 --port 4281 --strictPort', url: origin }
});
