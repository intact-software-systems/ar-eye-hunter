import { defineConfig } from '@playwright/test';
import eye from '../ar-eye-hunter-v1/playwright.config.ts';
import relic from '../relic-hunters-v1/playwright.full-stack.config.ts';

const live = process.env.RELIC_HUNTERS_FULL_STACK === '1';
const offers = live && process.env.RALLAR_TEST_PARTY_OFFERS === 'true';
const servers = live && Array.isArray(relic.webServer)
    ? relic.webServer.map((server) => ({
        ...server,
        env: offers
            ? { ...server.env, VITE_TEST_PARTY_OFFERS: 'true', RALLAR_STATE_STRICT_READ_AUTH: 'true' }
            : server.env,
        command: server.command.replace('CORS_ORIGINS=', 'CORS_ORIGINS=http://127.0.0.1:5384,'),
        cwd: '../relic-hunters-v1'
    }))
    : [];
const baseURL = 'http://127.0.0.1:5384';
const dual = live && process.env.RALLAR_ARENA_FULL_STACK === '1';
const eyeApi = dual && Array.isArray(eye.webServer) ? eye.webServer[0] : undefined;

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
        ...(eyeApi ? [{ ...eyeApi, cwd: '../ar-eye-hunter-v1', env: { ...eyeApi.env, CORS_ORIGINS: baseURL } }] : []),
        {
            command: 'npm run build && vite preview --host 127.0.0.1 --port 5384 --strictPort',
            url: baseURL,
            timeout: 120000,
            env: {
                VITE_TEST_PARTY_OFFERS: String(offers),
                ARENA_UNAVAILABLE_APPS: '',
                ARENA_LOCAL_RELIC: String(live),
                ARENA_LOCAL_EYE: String(dual)
            }
        },
        ...(live ? [] : [{
            command:
                'vite build --outDir .artifacts/unavailable && vite preview --outDir .artifacts/unavailable --host 127.0.0.1 --port 5484 --strictPort',
            url: 'http://127.0.0.1:5484',
            env: { ARENA_UNAVAILABLE_APPS: 'rallar-table,ar-eye-hunter-v1', ARENA_EYE_TOURNAMENTS: 'true' }
        }])
    ],
    workers: 1,
    expect: { timeout: live ? 45000 : 15000 },
    projects: live
        ? [{
            name: dual ? 'independent sources' : 'relic',
            testMatch: dual ? /sources.spec.ts/ : offers ? /offers.spec.ts/ : /tournaments.spec.ts/,
            use: { baseURL: 'http://127.0.0.1:5175' }
        }]
        : [
            {
                name: 'keyboard',
                testIgnore: /(tournaments|sources|offers).spec.ts/,
                use: { viewport: { width: 1366, height: 800 } }
            },
            {
                name: 'touch',
                testIgnore: /(tournaments|sources|offers).spec.ts/,
                use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }
            }
        ]
});
