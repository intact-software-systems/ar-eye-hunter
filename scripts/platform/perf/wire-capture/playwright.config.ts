import { defineConfig } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../../..');
const api = 'http://localhost:18084';

/** The capture runs by hand, never in CI: `npx playwright test --config scripts/platform/perf/wire-capture/playwright.config.ts`. */
export default defineConfig({
    testDir: import.meta.dirname,
    testMatch: 'capture-*.ts',
    outputDir: path.join(root, 'tmp/perf/wire/playwright'),
    timeout: 240_000,
    fullyParallel: true,
    retries: 0,
    use: {
        browserName: 'chromium',
        launchOptions: {
            // Unset, Playwright starts the browser it installed.
            executablePath: process.env.WIRE_CAPTURE_CHROMIUM,
            args: [
                '--disable-backgrounding-occluded-windows',
                '--disable-renderer-backgrounding',
                '--enable-unsafe-swiftshader'
            ]
        }
    },
    webServer: [{
        command: 'npm --workspace grumpy-town run start:rallar',
        cwd: root,
        url: `${api}/api/config`,
        env: {
            GRUMPY_TOWN_RALLAR_PORT: '18084',
            GRUMPY_TOWN_RALLAR_PUBLIC_URL: api,
            RALLAR_LOGIN_USER_RATE_LIMIT: '1000'
        },
        timeout: 60_000
    }, {
        command: 'npm run build -- --mode coarse-picture --outDir dist-coarse-picture && ' +
            'npm exec -- vite preview --outDir dist-coarse-picture --host 127.0.0.1 --port 5182 --strictPort',
        cwd: path.join(root, 'apps/grumpy-town'),
        url: 'http://127.0.0.1:5182',
        env: { VITE_RALLAR_API_BASE_URL: api },
        timeout: 120_000
    }, {
        command: 'npx vite build --config room-page/vite.config.ts && ' +
            'npx vite preview --config room-page/vite.config.ts --host 127.0.0.1 --port 5183 --strictPort',
        cwd: import.meta.dirname,
        url: 'http://127.0.0.1:5183',
        timeout: 120_000
    }]
});
