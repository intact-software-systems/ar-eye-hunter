import { defineConfig } from '@playwright/test';

const remote = process.env.DROPWORKS_TEST_ORIGIN;
const reuseExistingServer = !process.env.CI;

export default defineConfig({
    testDir: './tests',
    testMatch: '**/*.spec.js',
    outputDir: '../../tmp/harbor-master-playwright',
    use: {
        baseURL: remote || 'http://127.0.0.1:4176',
        viewport: { width: 1200, height: 900 },
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
    },
    webServer: remote ? undefined : [{
        command: 'npm run start:rallar',
        url: 'http://127.0.0.1:18086/api/config',
        reuseExistingServer
    }, {
        command: 'npm run build && vite preview --host 127.0.0.1 --port 4176 --strictPort',
        url: 'http://127.0.0.1:4176',
        reuseExistingServer
    }]
});
