import { defineConfig } from '@playwright/test';

const remote = process.env.DROPWORKS_TEST_ORIGIN;
const frontendPort = Number(process.env.DROPWORKS_TEST_PORT || 4276);
const origin = 'http://127.0.0.1:' + frontendPort;
const apiPort = process.env.DROPWORKS_TEST_API_PORT || '18186';
const upstream = 'http://127.0.0.1:' + apiPort;
const browserBuild = '../../tmp/harbor-master-browser-' + frontendPort;

export default defineConfig({
    testDir: './tests',
    testMatch: '**/*.spec.js',
    outputDir: '../../tmp/harbor-master-playwright',
    use: {
        baseURL: remote || origin,
        viewport: { width: 1200, height: 900 },
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
    },
    webServer: remote ? undefined : [{
        command: 'npm run start:rallar',
        env: { DROPWORKS_PUBLIC_ORIGIN: origin, DROPWORKS_API_PORT: apiPort },
        url: upstream + '/api/config'
    }, {
        command: 'vite build --emptyOutDir --outDir ' + browserBuild +
            ' && vite preview --outDir ' + browserBuild + ' --host 127.0.0.1 --port ' + frontendPort + ' --strictPort',
        env: { DROPWORKS_API_TARGET: upstream },
        url: origin
    }]
});
