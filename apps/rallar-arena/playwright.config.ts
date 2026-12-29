import { defineConfig } from '@playwright/test';
import relic from '../relic-hunters-v1/playwright.full-stack.config.ts';

const live = process.env.RELIC_HUNTERS_FULL_STACK === '1';
const servers = live && Array.isArray(relic.webServer)
    ? relic.webServer.map((server) => ({
        ...server,
        command: server.command.replace('CORS_ORIGINS=', 'CORS_ORIGINS=http://127.0.0.1:5384,'),
        cwd: '../relic-hunters-v1'
    }))
    : [];
const baseURL = 'http://127.0.0.1:5384';

export default defineConfig({
    testDir: './browser',
    use: {
        baseURL,
        launchOptions: {
            args: [
                '--enable-unsafe-swiftshader',
                '--use-gl=angle',
                '--use-angle=swiftshader',
                '--disable-background-timer-throttling',
                '--disable-renderer-backgrounding'
            ],
            executablePath: process.env.CHROMIUM_EXECUTABLE_PATH
        }
    },
    webServer: [
        ...servers,
        {
            command: 'npm run build && vite preview --host 127.0.0.1 --port 5384 --strictPort',
            url: baseURL,
            env: { ARENA_UNAVAILABLE_APPS: '', ARENA_LOCAL_RELIC: String(live) }
        },
        ...(live ? [] : [{
            command:
                'vite build --outDir .artifacts/unavailable && vite preview --outDir .artifacts/unavailable --host 127.0.0.1 --port 5484 --strictPort',
            url: 'http://127.0.0.1:5484',
            env: { ARENA_UNAVAILABLE_APPS: 'rallar-table' }
        }])
    ],
    workers: 1,
    expect: { timeout: live ? 45000 : 15000 },
    projects: live
        ? [{ name: 'relic', testMatch: /tournaments.spec.ts/, use: { baseURL: 'http://127.0.0.1:5175' } }]
        : [
            { name: 'keyboard', testIgnore: /tournaments.spec.ts/, use: { viewport: { width: 1366, height: 800 } } },
            {
                name: 'touch',
                testIgnore: /tournaments.spec.ts/,
                use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }
            }
        ]
});
