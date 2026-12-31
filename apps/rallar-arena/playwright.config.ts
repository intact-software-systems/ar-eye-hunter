import { defineConfig } from '@playwright/test';

import eye from '../ar-eye-hunter-v1/playwright.config.ts';
import relic from '../relic-hunters-v1/playwright.full-stack.config.ts';

const publicGames = process.env.RALLAR_ARENA_PUBLIC_GAMES === '1';
const live = !publicGames && process.env.RELIC_HUNTERS_FULL_STACK === '1';
const servers = live && Array.isArray(relic.webServer)
    ? relic.webServer.map((server) => ({
        ...server,
        env: { ...server.env, RALLAR_STATE_STRICT_READ_AUTH: 'true' },
        command: server.command.replace('CORS_ORIGINS=', 'CORS_ORIGINS=http://127.0.0.1:5384,'),
        cwd: '../relic-hunters-v1'
    }))
    : [];
const baseURL = 'http://127.0.0.1:5384';
const dual = live && process.env.RALLAR_ARENA_FULL_STACK === '1';
const privateGames = live && !dual;
const eyeApi = dual && Array.isArray(eye.webServer) ? eye.webServer[0] : undefined;
const preview = publicGames ? 'matches' : dual ? 'sources' : live ? 'relic' : 'production';

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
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
        ...(privateGames || publicGames
            ? [
                {
                    stderr: 'ignore' as const,
                    cwd: publicGames ? '../rallar-cards' : '../rallar-game-night/mixed',
                    command: publicGames ? 'npm run dev:api' : 'bun run --no-env-file serve-mixed-api.ts',
                    url: 'http://127.0.0.1:18381/api/config',
                    timeout: 120000
                },
                {
                    cwd: '../rallar-cards',
                    command: 'vite build && vite preview --host 127.0.0.1 --port 5381 --strictPort',
                    url: 'http://127.0.0.1:5381'
                },
                {
                    cwd: '../rallar-party',
                    stderr: 'ignore' as const,
                    command: 'npm run dev:api',
                    url: 'http://127.0.0.1:18282/api/config',
                    timeout: 90000
                },
                {
                    cwd: '../rallar-party',
                    command: 'vite build && vite preview --host 127.0.0.1 --port 5282 --strictPort',
                    url: 'http://127.0.0.1:5282'
                }
            ]
            : []),
        ...(eyeApi ? [{ ...eyeApi, cwd: '../ar-eye-hunter-v1', env: { ...eyeApi.env, CORS_ORIGINS: baseURL } }] : []),
        {
            command:
                `npm run build -- --mode ${preview} && vite preview --mode ${preview} --host 127.0.0.1 --port 5384 --strictPort`,
            url: baseURL,
            timeout: 120000
        }
    ],
    workers: 1,
    expect: { timeout: live ? 45000 : 15000 },
    projects: publicGames ? [{ name: 'public games', testMatch: /public-matches.spec.ts/ }] : live
        ? [{
            name: dual ? 'independent sources' : 'relic',
            testMatch: dual ? /sources.spec.ts/ : /(offers|tournaments).spec.ts/,
            use: { baseURL: 'http://127.0.0.1:5175' }
        }]
        : [
            {
                name: 'keyboard',
                testIgnore: /(tournaments|sources|offers|public-matches).spec.ts/,
                use: { viewport: { width: 1366, height: 800 } }
            },
            {
                name: 'touch',
                testIgnore: /(tournaments|sources|offers|public-matches).spec.ts/,
                use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }
            }
        ]
});
