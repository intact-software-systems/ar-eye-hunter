import {
    defineConfig,
    devices,
    type PlaywrightTestConfig
} from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FULL_STACK_SPA_START_TIMEOUT_MS } from '../../packages/shared-test/rallar-bb-test/browser-test-budgets/full-stack-web-server-start-timeouts.ts';
import { FULL_STACK_EXPECT_TIMEOUT_MS } from '../../packages/shared-test/rallar-bb-test/browser-test-budgets/playwright-expect-timeouts.ts';
import { loadLiveRtcPerformanceAttempt } from '../../tests/playwright/rallar-black-box/live-rtc-performance-evidence.ts';
import { readGovernedLiveRtcControlServer } from '../../tests/playwright/rallar-black-box/read-governed-live-rtc-control-server.ts';

import {
    createDefaultFullStackApiV1WebServer,
    portFromBaseUrl,
    readFullStackApiBaseUrl,
    readFullStackApiServerMode,
    readFullStackSpaBaseUrl
} from './playwright-full-stack-api-server.ts';
import {
    createFullStackControlWebServer,
    readFullStackControlBaseUrl
} from './playwright-full-stack-control-server.ts';
import {
    createDefaultFullStackRtcProductionDependencies,
    createFullStackRtcPreviewServer,
    prepareFullStackRtcProduction,
    readFullStackRtcProductionSeal
} from './playwright-full-stack-spa-server.ts';

const fullStackEnabled = process.env.RALLAR_BLACK_BOX_FULL_STACK === '1' ||
    process.env.RALLAR_BLACK_BOX_FULL_STACK === 'true';
const fullStackApiBaseUrl = readFullStackApiBaseUrl();
const fullStackSpaBaseUrl = readFullStackSpaBaseUrl();
const headlessSpaEnabled = process.env.RALLAR_BLACK_BOX_FULL_STACK_HEADLESS === '1';
const fullStackControlBaseUrl = readFullStackControlBaseUrl();
const fullStackApiServerMode = fullStackEnabled
    ? readFullStackApiServerMode()
    : 'postgres';
const localMixedRtc = process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC === '1';
const signalingSchedule = process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE;
const reuseExistingServer = !process.env.CI && !localMixedRtc && !signalingSchedule;
if (localMixedRtc) {
    // Playwright probes each configured server before entering the test body.
    const { RALLAR_SQL_BACKEND } = process.env;
    const origins = [fullStackApiBaseUrl, fullStackSpaBaseUrl, fullStackControlBaseUrl];
    if (
        fullStackApiServerMode !== 'memory' || process.env.RALLAR_ICE_MODE !== 'local' ||
        (RALLAR_SQL_BACKEND !== undefined && RALLAR_SQL_BACKEND !== 'pglite-memory') ||
        origins.some((origin) => !/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin))
    ) {
        throw new Error('Local mixed RTC requires the memory stack, local ICE and loopback origins.');
    }
}
const requireFreshPostgresApi = [
    '1',
    'true'
].includes(
    process.env.RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API?.trim().toLowerCase() ?? ''
);
const captureSetupTiming = process.env.RALLAR_BLACK_BOX_CAPTURE_SETUP_TIMING === 'true';
const captureWsObservations = process.env.RALLAR_BLACK_BOX_CAPTURE_WS_OBSERVATIONS === 'true';
const captureApiObservations = captureSetupTiming || captureWsObservations;
if (
    captureApiObservations && (!fullStackEnabled || !headlessSpaEnabled || fullStackApiServerMode !== 'memory' ||
        !process.env.RALLAR_BLACK_BOX_STORAGE_DIR)
) {
    throw new Error('Setup timing capture requires the all-local memory/headless lifecycle and recorder directory.');
}
const timingCaptureDirectory = captureApiObservations ? process.env.RALLAR_BLACK_BOX_STORAGE_DIR : undefined;
const liveRtcClusterEnabled = process.env.RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER === '1';
const clusterApiBaseUrls = [
    process.env.VITE_RALLAR_API_BASE_URL_B,
    process.env.VITE_RALLAR_API_BASE_URL_C
].filter((url): url is string => Boolean(url));
if (liveRtcClusterEnabled && (fullStackApiServerMode !== 'postgres' || clusterApiBaseUrls.length !== 2)) {
    throw new Error('Live RTC cluster proof requires Postgres and distinct B/C API base URLs.');
}

const storage = process.env.RALLAR_BLACK_BOX_STORAGE_DIR;
const apiOrigins = [fullStackApiBaseUrl, ...clusterApiBaseUrls];
if (
    signalingSchedule && (
        !['synchronized', 'concurrent', 'waves', 'aged-waves', 'shifted-waves'].includes(signalingSchedule) ||
        !fullStackEnabled ||
        !headlessSpaEnabled ||
        !liveRtcClusterEnabled || !requireFreshPostgresApi || !storage ||
        new Set(apiOrigins.map(portFromBaseUrl)).size !== 3 ||
        [...apiOrigins, fullStackSpaBaseUrl, fullStackControlBaseUrl].some((url) =>
            new URL(url).hostname !== '127.0.0.1'
        )
    )
) {
    throw new Error(
        'Signaling measurements require a fresh three-replica loopback PostgreSQL stack and isolated storage.'
    );
}

function timingDirectory(url: string): string | undefined {
    return signalingSchedule && storage ? join(storage, 'api-' + portFromBaseUrl(url)) : timingCaptureDirectory;
}

// The test composition root admits the complete predeclared selection before
// constructing any API, SPA or control server configuration.
const admittedRtcAttempt = fullStackEnabled
    ? await loadLiveRtcPerformanceAttempt({
        repoRoot: fileURLToPath(new URL('../../', import.meta.url)),
        environment: process.env
    })
    : null;

const controlWebServer = admittedRtcAttempt !== null
    ? await readGovernedLiveRtcControlServer({
        attempt: admittedRtcAttempt,
        baseUrl: fullStackControlBaseUrl,
        storageDirectory: process.env.RALLAR_BLACK_BOX_STORAGE_DIR
    })
    : createFullStackControlWebServer({ baseUrl: fullStackControlBaseUrl, reuseExistingServer });

const productionConfiguration = {
    buildRoot: process.env.RALLAR_BLACK_BOX_RTC_BUILD_ROOT ?? '',
    apiBaseUrl: fullStackApiBaseUrl,
    spaBaseUrl: fullStackSpaBaseUrl,
    environment: process.env
};
const preparedProduction = admittedRtcAttempt !== null
    ? process.env.RALLAR_BLACK_BOX_RTC_BUILD_SEALED === '1'
        ? await readFullStackRtcProductionSeal(admittedRtcAttempt, productionConfiguration)
        : await prepareFullStackRtcProduction(
            admittedRtcAttempt,
            productionConfiguration,
            createDefaultFullStackRtcProductionDependencies(admittedRtcAttempt.repoRoot)
        )
    : null;
if (preparedProduction?.left) {
    throw new Error(preparedProduction.left.message);
}
if (preparedProduction?.right) {
    process.env.RALLAR_BLACK_BOX_RTC_BUILD_SEALED = '1';
}
const spaWebServer = preparedProduction?.right
    ? createFullStackRtcPreviewServer(preparedProduction.right)
    : {
        command: signalingSchedule
            ? `cd ../.. && npm --workspace rallar-black-box-headless run build && npm --workspace rallar-black-box-headless run preview -- --host 127.0.0.1 --strictPort --port ${
                portFromBaseUrl(fullStackSpaBaseUrl)
            }`
            : `cd ../.. && npm --workspace ${
                headlessSpaEnabled ? 'rallar-black-box-headless' : 'rallar-black-box'
            } run dev -- --port ${portFromBaseUrl(fullStackSpaBaseUrl)} --force`,
        env: { VITE_RALLAR_API_BASE_URL: fullStackApiBaseUrl },
        url: headlessSpaEnabled ? `${fullStackSpaBaseUrl}/headless/` : fullStackSpaBaseUrl,
        reuseExistingServer,
        timeout: FULL_STACK_SPA_START_TIMEOUT_MS
    };

const webServer: NonNullable<PlaywrightTestConfig['webServer']> = [
    ...(fullStackEnabled
        ? [
            createDefaultFullStackApiV1WebServer({
                mode: fullStackApiServerMode,
                apiBaseUrl: fullStackApiBaseUrl,
                spaBaseUrl: fullStackSpaBaseUrl,
                reuseExistingServer,
                requireFreshPostgres: requireFreshPostgresApi || admittedRtcAttempt?.locator.environmentId === 'E4-pg',
                timingCaptureDirectory: timingDirectory(fullStackApiBaseUrl),
                appInboxPhaseTiming: captureSetupTiming || Boolean(signalingSchedule),
                admittedRtcCaseId: admittedRtcAttempt?.locator.caseId ?? null,
                environment: process.env
            }),
            ...(liveRtcClusterEnabled
                ? clusterApiBaseUrls.map((apiBaseUrl) =>
                    createDefaultFullStackApiV1WebServer({
                        mode: 'postgres',
                        apiBaseUrl,
                        spaBaseUrl: fullStackSpaBaseUrl,
                        reuseExistingServer,
                        requireFreshPostgres: requireFreshPostgresApi,
                        timingCaptureDirectory: timingDirectory(apiBaseUrl),
                        admittedRtcCaseId: admittedRtcAttempt?.locator.caseId ?? null,
                        environment: process.env
                    })
                )
                : [])
        ]
        : []),
    spaWebServer,
    controlWebServer
];

/** A full-stack test's limit when it sets none of its own. */
const FULL_STACK_TEST_TIMEOUT_MS = 90_000;

export default defineConfig({
    testDir: '../../tests/playwright/rallar-black-box',
    testMatch: /full-stack-.*\.spec\.ts/,
    timeout: FULL_STACK_TEST_TIMEOUT_MS,
    expect: {
        timeout: FULL_STACK_EXPECT_TIMEOUT_MS
    },
    reporter: [['list', { printSteps: true }]],
    use: {
        baseURL: fullStackSpaBaseUrl,
        trace: 'on-first-retry',
        screenshot: 'only-on-failure'
    },
    webServer,
    projects: [
        {
            name: 'chromium',
            metadata: { localMixedRtc },
            use: {
                ...devices['Desktop Chrome'],
                launchOptions: {
                    args: [
                        '--enable-unsafe-swiftshader',
                        '--use-gl=angle',
                        '--use-angle=swiftshader'
                    ]
                }
            }
        }
    ]
});
