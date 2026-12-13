import { defineConfig } from '@playwright/test';
import browser from './playwright.config.ts';
export default defineConfig({
    ...browser,
    testMatch: '**/island-performance.ts',
    outputDir: '../../tmp/perf/fjordfall',
    timeout: 120000,
    workers: 1,
    use: { ...browser.use, trace: 'off' }
});
