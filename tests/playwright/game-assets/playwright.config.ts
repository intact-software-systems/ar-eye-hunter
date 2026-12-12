import { defineConfig } from '@playwright/test';

const arena = 'http://127.0.0.1:5717/arena/';
const preview = 'http://127.0.0.1:5718/';

export default defineConfig({
    testDir: '.',
    workers: 1,
    timeout: 45_000,
    expect: { timeout: 12_000 },
    use: {
        baseURL: arena,
        launchOptions: { args: ['--enable-unsafe-swiftshader'] }
    },
    webServer: [
        {
            cwd: '../../../apps/ar-eye-hunter-v1',
            command:
                'npm run build -- --base /arena/ && npm run preview -- --base /arena/ --host 127.0.0.1 --port 5717 --strictPort',
            env: { API_BASE_URL: 'http://127.0.0.1:18683', VITE_ARENA_PILLARS: '1' },
            url: arena
        },
        {
            cwd: '../../game-asset-preview',
            command: 'npx tsc -p tsconfig.json && npx vite --host 127.0.0.1 --port 5718 --strictPort',
            url: preview
        }
    ]
});
