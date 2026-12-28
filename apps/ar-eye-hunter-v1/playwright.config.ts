import {
    defineConfig,
    devices,
    type PlaywrightTestConfig
} from '@playwright/test';
import { randomUUID } from 'node:crypto';

const fullStackEnabled = process.env.RALLAR_ARENA_FULL_STACK === '1';
// A measurement run beside another session's AR Eye run takes ports of its own.
const apiPort = process.env.RALLAR_ARENA_API_PORT ?? '8080';
const spaPort = process.env.RALLAR_ARENA_SPA_PORT ?? '5186';
const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
const spaBaseUrl = `http://127.0.0.1:${spaPort}`;
const desktopChromium = {
    ...devices['Desktop Chrome'],
    browserName: 'chromium',
    launchOptions: fullStackEnabled
        ? {
            args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader']
        }
        : undefined
} satisfies NonNullable<PlaywrightTestConfig['use']>;
// Software-rendered pages fall below the game's pose rate from four players on one machine. On macOS,
// RALLAR_DIRECTOR_SEND_RATES_GPU=1 renders the measurement's pages through ANGLE on Metal instead.
const hardwareRenderingArgs = process.env.RALLAR_DIRECTOR_SEND_RATES_GPU === '1'
    ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : undefined;
const webServer: NonNullable<PlaywrightTestConfig['webServer']> = [
    ...(fullStackEnabled
        ? [{
            command: 'cd ../ar-eye-hunter-server-v1 && bun run src/main.ts',
            env: {
                PORT: apiPort,
                RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
                CORS_ORIGINS: `${spaBaseUrl},http://localhost:${spaPort}`,
                RALLAR_API_BASE_URL: apiBaseUrl,
                RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify([{
                    applicationId: 'ar-eye-hunter',
                    workspaceId: 'default',
                    namespace: 'app:ar-eye',
                    storeName: 'tournament-arenas'
                }]),
                RALLAR_WS_BASE_URL: `ws://127.0.0.1:${apiPort}`,
                RALLAR_AUTH_CREDENTIAL_SECRET: randomUUID(),
                RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomUUID(),
                RALLAR_LOGIN_USER_RATE_LIMIT: '100',
                RALLAR_TIMING_LOGS: 'false'
            },
            url: `${apiBaseUrl}/api/config`,
            reuseExistingServer: false,
            timeout: 120_000
        }]
        : []),
    {
        command: fullStackEnabled
            ? `npm run build && npm run preview -- --host 127.0.0.1 --port ${spaPort} --strictPort`
            : `npm run dev -- --host 127.0.0.1 --port ${spaPort}`,
        env: { API_BASE_URL: apiBaseUrl, VITE_ARENA_TOURNAMENTS: 'true' },
        url: spaBaseUrl,
        reuseExistingServer: !fullStackEnabled && !process.env.CI,
        timeout: fullStackEnabled ? 120_000 : 60_000
    }
];

export default defineConfig({
    testDir: '../../tests/playwright/ar-eye-hunter',
    // Multi-browser functional journeys include software-rendered arenas on hosted runners.
    timeout: fullStackEnabled ? 120_000 : 45_000,
    expect: {
        timeout: fullStackEnabled ? 15_000 : 8_000
    },
    fullyParallel: false,
    workers: fullStackEnabled ? 1 : undefined,
    reporter: [
        ['list'],
        ...(fullStackEnabled
            ? [
                ['../../packages/shared-test/room-journey-reporter.ts', {
                    application: 'ar-eye-hunter',
                    environment: 'local-api-memory-built-spa-chromium',
                    sourceRevision: process.env.RALLAR_ROOM_JOURNEY_REVISION ?? null
                }] as const
            ]
            : [])
    ],
    use: {
        baseURL: spaBaseUrl,
        trace: fullStackEnabled
            ? {
                mode: process.env.RALLAR_BROWSER_TIMING === '1' ? 'on' : 'retain-on-failure',
                screenshots: false,
                snapshots: true
            }
            : 'on-first-retry',
        screenshot: 'only-on-failure'
    },
    webServer,
    projects: [
        {
            name: 'desktop-delivery',
            testMatch: [
                '**/director-capability-delivery.spec.ts',
                '**/device-clock.spec.ts',
                '**/director-shot-delivery.spec.ts',
                '**/open-arena-directory.spec.ts',
                '**/private-room-entry.spec.ts',
                '**/room-entry-recovery.spec.ts',
                '**/quick-join.spec.ts',
                '**/pickup-claim.spec.ts',
                '**/move-together.spec.ts',
                '**/room-moderation.spec.ts',
                '**/scheduled-sessions.spec.ts',
                '**/friends.spec.ts',
                '**/matchmaking.spec.ts',
                '**/tournaments.spec.ts',
                '**/disconnected-tab.spec.ts'
            ],
            use: desktopChromium
        },
        {
            // Opt-in measurement (RALLAR_AR_EYE_DIRECTOR_SEND_RATES=1); no release lane selects this project.
            name: 'director-send-rates',
            testMatch: '**/director-send-rates.spec.ts',
            use: hardwareRenderingArgs === undefined
                ? desktopChromium
                : { ...desktopChromium, launchOptions: { args: hardwareRenderingArgs } },
            metadata: { isolatedRoomBrowserArgs: hardwareRenderingArgs }
        },
        {
            name: 'iphone-landscape',
            testMatch: '**/mobile-controls.spec.ts',
            use: {
                ...devices['iPhone 14 Pro landscape'],
                browserName: 'chromium'
            }
        },
        {
            name: 'ipad-landscape',
            testMatch: '**/mobile-controls.spec.ts',
            use: {
                ...devices['iPad Pro 11 landscape'],
                browserName: 'chromium'
            }
        },
        {
            name: 'iphone-portrait',
            testMatch: '**/mobile-controls.spec.ts',
            use: {
                ...devices['iPhone 14 Pro'],
                browserName: 'chromium'
            }
        }
    ]
});
