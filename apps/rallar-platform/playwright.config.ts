import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5385';

export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/platform-playwright',
    use: {
        baseURL,
        javaScriptEnabled: false,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    webServer: [
        ...(process.env.PLATFORM_DEMO === 'local'
            ? [{
                command: 'bun run --no-env-file --preload ./local-api.ts ../api-v1/src/main.ts',
                url: 'http://127.0.0.1:18385/api/config'
            }]
            : []),
        {
            command: 'npm run build && vite preview --host 127.0.0.1 --port 5385 --strictPort',
            url: baseURL
        }
    ]
});
