import { defineConfig } from '@playwright/test';
import { chromiumLaunch } from '../chromium-launch.ts';

const layouts = [
    ['desktop', 1366, 768],
    ['phone', 390, 844],
    ['wide', 844, 390],
    ['tablet', 820, 1180],
    ['landscape', 1180, 820],
    ['small', 320, 568]
] as const;

export default defineConfig({
    testDir: '../../../tests/playwright/fjordfall',
    outputDir: '../../../tmp/living-clay-playwright',
    testMatch: 'living-clay.spec.ts',
    timeout: 160000,
    expect: { timeout: 24000 },
    workers: 2,
    projects: layouts.map(([name, width, height]) => ({
        name,
        use: {
            viewport: { width, height },
            hasTouch: name !== 'desktop',
            actionTimeout: 30000,
            launchOptions: chromiumLaunch
        }
    }))
});
