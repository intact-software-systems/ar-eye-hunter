/** The browser lanes of the games: the matrix entries of `e2e-game-rooms` in `games-release-gate.yml`. */
export const GAME_ROOM_LANES = [
    'dropworks',
    'ar-eye',
    'relic',
    'relic-continuity',
    'move-together',
    'matchmaking',
    'ar-eye-tournaments',
    'relic-tournaments',
    'grumpy-town'
] as const;

export const FJORDFALL_LANES = ['fjordfall-smoke', 'fjordfall-multiplayer'] as const;

/** Every lane of `games-release-gate.yml`. */
export const GAME_LANES = [
    'checks-games',
    'bun-games',
    ...FJORDFALL_LANES,
    'e2e-rallar-table',
    ...GAME_ROOM_LANES
] as const;

/** Every lane of a ready pull request: the jobs of `release-gate.yml`, then the lanes of the games. */
export const LANES = [
    'checks',
    'unit',
    'unit-tooling',
    'docs',
    'bun',
    'e2e-app',
    'alm-smoke',
    'alm-full',
    'e2e-recipe-console',
    'black-box',
    'e2e-live-recipes',
    'postgres-integration',
    'postgres-proofs',
    ...GAME_LANES
] as const;

export type Lane = (typeof LANES)[number];

/** Lanes that read the text of the whole repository, so no changed path leaves them out and no row names them. */
export const ALWAYS_RUN_LANES = ['checks', 'unit-tooling', 'docs'] as const satisfies readonly Lane[];

export interface LaneRow {
    readonly paths: readonly RegExp[];
    /** The lanes these paths can change, beside those that always run. */
    readonly lanes: readonly Lane[];
}

const AR_EYE_ROOMS = ['ar-eye', 'move-together', 'matchmaking', 'ar-eye-tournaments'] as const;
/** The game lanes a change of API-v1 leaves out. Fjordfall's stay: its rooms are tested on the real API-v1 (TOOL5). */
const LANES_OF_OTHER_GAMES = GAME_LANES.filter((lane) => !FJORDFALL_LANES.some((fjordfall) => fjordfall === lane));
const RELIC_ROOMS = ['relic', 'relic-continuity', 'matchmaking', 'relic-tournaments'] as const;

/** Documents, plans and hosted-fleet tooling. */
const DOCUMENT_ROWS: readonly LaneRow[] = [
    {
        paths: [
            /^docs\//u,
            /^(?:apps\/(?:api-v1|rallar-black-box(?:-control-server|-headless)?)|scripts|\.github)\/.*\.md$/u,
            /^scripts\/hosted-rallar\//u,
            /^\.github\/workflows\/hetzner-/u
        ],
        lanes: toLanesWithout('alm-full', ...GAME_LANES)
    },
    { paths: [/\.md$/u, /^plans\//u, /^playground\//u], lanes: toLanesWithout('alm-full', ...FJORDFALL_LANES) }
];

/**
 * Tests, game apps and tooling. A row here is safe only while no lane beside the named ones reads its files, so
 * `lane-reach.test.ts` follows every reference from every lane and fails when a row leaves one out.
 */
export const PROVED_ROWS: readonly LaneRow[] = [
    // Test helpers that several kinds of lane load
    {
        paths: [
            /^packages\/tests\/shared\/api\/ws-topic-policy\//u,
            /^packages\/tests\/shared-web\/(?:authoritative-group-fixtures|compare-test-deadline)\.ts$/u
        ],
        lanes: ['unit', 'bun', 'e2e-app', 'e2e-recipe-console', 'postgres-integration', 'ar-eye', 'relic']
    },
    {
        paths: [/^packages\/tests\/fjordfall\/multiplayer\/shared-room\/large-world\.ts$/u],
        lanes: ['unit', 'fjordfall-multiplayer']
    },
    { paths: [/^tests\/playwright\/dropworks\/live-rtc-trial\.ts$/u], lanes: ['dropworks', 'ar-eye'] },
    {
        paths: [/^tests\/playwright\/(?:assert-idle-view-reads|room-player-journey)\.ts$/u],
        lanes: ['e2e-app', 'postgres-proofs', ...AR_EYE_ROOMS, ...RELIC_ROOMS]
    },
    {
        paths: [/^tests\/playwright\/page-visibility\.ts$/u],
        lanes: ['unit', ...AR_EYE_ROOMS, ...RELIC_ROOMS, 'dropworks', 'e2e-rallar-table']
    },
    {
        paths: [/^tests\/playwright\/room-socket-interruption\.ts$/u],
        lanes: ['unit', ...AR_EYE_ROOMS, ...RELIC_ROOMS, 'e2e-rallar-table']
    },
    {
        paths: [/^tests\/playwright\/slow-server-messages\.ts$/u],
        lanes: ['unit', 'dropworks', 'grumpy-town', 'fjordfall-multiplayer']
    },
    {
        paths: [/^tests\/playwright\/withhold-direct-messages\.ts$/u],
        lanes: ['unit', 'dropworks', 'fjordfall-multiplayer']
    },
    {
        paths: [/^tests\/playwright\/(?:observe-rtc-channels|page-frame)\.ts$/u],
        lanes: ['unit', ...AR_EYE_ROOMS, ...RELIC_ROOMS, 'dropworks', 'fjordfall-multiplayer']
    },
    // Only the manual suites of Cards and Game Night load it.
    { paths: [/^tests\/playwright\/public-viewing\.ts$/u], lanes: [] },
    { paths: [/^tests\/playwright\/[^/]+$/u], lanes: ['unit', ...AR_EYE_ROOMS, ...RELIC_ROOMS] },

    // Vitest and Bun tests
    { paths: [/^packages\/tests\/(?:repo|shared-server\/performance)\//u], lanes: [] },
    { paths: [/^packages\/tests\/shared-server\/integration\/.*\.test\.ts$/u], lanes: ['postgres-integration'] },
    { paths: [/^packages\/tests\/shared-server\/.*\.test\.ts$/u], lanes: ['unit', 'postgres-integration'] },
    {
        paths: [/^packages\/tests\/shared-server\//u, /^apps\/api-v1\/test\/(?!.*\.test\.ts$)/u],
        lanes: ['unit', 'bun', 'postgres-integration', 'bun-games']
    },
    {
        paths: [
            /^packages\/tests\/(?:dropworks|fjordfall|game-assets|grumpy-town|helpers|hetzner|playwright|shared-graph|shared-react)\//u,
            /^packages\/tests\/(?:rallar-black-box|rallar-black-box-headless|rallar-stage)\//u,
            /^packages\/tests\/(?:shared|shared-web)\/.*\.test\.tsx?$/u,
            /^packages\/shared-rtc-bench\/tests\//u,
            /^apps\/(?:rallar-table|relic-hunters-v1)\/tests\//u,
            /^tests\/playwright\/(?:alm|alm-upgrade-rehearsal|fifty-players|game-assets|wire-meter)\//u
        ],
        lanes: ['unit']
    },
    {
        paths: [/^packages\/tests\/(?:shared|shared-web)\//u, /^apps\/api-v1\/test\/.*\.test\.ts$/u],
        lanes: ['unit', 'bun', 'postgres-integration']
    },
    {
        paths: [/^(?:packages\/tests\/shared-test|apps\/rallar-black-box-control-server\/test)\//u],
        lanes: ['unit', 'bun']
    },
    { paths: [/^packages\/tests\/ar-eye-hunter-v1\//u], lanes: ['unit', 'ar-eye'] },
    {
        paths: [/^packages\/tests\/(?:api-v1|ar-eye-hunter|relic-hunters)\//u],
        lanes: ['unit', 'postgres-integration', 'bun-games']
    },
    { paths: [/^apps\/ar-eye-hunter-server-v1\/test\//u], lanes: ['postgres-integration', 'bun-games'] },
    { paths: [/^apps\/relic-hunter-server-v1\/test\//u], lanes: ['postgres-integration', 'bun-games', 'relic'] },

    // Browser tests
    // Unit tests load these files
    {
        paths: [/^tests\/playwright\/dropworks\/(?:board-browser|join-workshop|workshop-wire)\.ts$/u],
        lanes: ['unit', 'dropworks']
    },
    {
        paths: [/^tests\/playwright\/fjordfall\/(?:room-session|studio-controls)\.ts$/u],
        lanes: ['unit', ...FJORDFALL_LANES]
    },
    { paths: [/^tests\/playwright\/grumpy-town\/(?:guest-town|match-browser)\.ts$/u], lanes: ['unit', 'grumpy-town'] },
    { paths: [/^tests\/playwright\/dropworks\//u], lanes: ['dropworks'] },
    { paths: [/^tests\/playwright\/fjordfall\//u], lanes: FJORDFALL_LANES },
    { paths: [/^tests\/playwright\/grumpy-town\//u], lanes: ['grumpy-town'] },
    {
        paths: [/^apps\/rallar-table\/browser\/.*\.spec\.ts$/u, /^tests\/playwright\/rallar-table\//u],
        lanes: ['e2e-rallar-table']
    },
    {
        paths: [/^tests\/playwright\/page-headers\//u],
        lanes: ['checks-games', 'dropworks', 'grumpy-town', 'e2e-rallar-table', ...FJORDFALL_LANES]
    },
    { paths: [/^tests\/playwright\/ar-eye-hunter\/[^/]+\.mts$/u], lanes: ['postgres-proofs'] },
    { paths: [/^tests\/playwright\/ar-eye-hunter\//u], lanes: ['unit', ...AR_EYE_ROOMS] },
    { paths: [/^tests\/playwright\/relic-hunters\//u], lanes: RELIC_ROOMS },
    {
        paths: [
            /^apps\/rallar-black-box\/test\//u,
            /^tests\/playwright\/rallar-black-box\/recipe-console-[^/]+\.spec\.ts(?:$|-snapshots\/)/u
        ],
        lanes: ['e2e-recipe-console']
    },
    {
        paths: [/^tests\/playwright\/rallar-black-box\/full-stack-alm-conformance\.spec\.ts$/u],
        lanes: ['e2e-app', 'postgres-proofs', 'alm-smoke', 'alm-full']
    },
    {
        paths: [/^tests\/playwright\/rallar-black-box\/full-stack-recipe-console-monitor\.spec\.ts$/u],
        lanes: ['unit', 'e2e-recipe-console', 'e2e-live-recipes']
    },
    {
        paths: [/^tests\/playwright\/rallar-black-box\/.*\.spec\.ts$/u],
        lanes: ['unit', 'e2e-app', 'e2e-live-recipes', 'postgres-proofs']
    },
    {
        paths: [/^tests\/playwright\/rallar-black-box\//u],
        lanes: toLanesWithout('bun', 'black-box', 'postgres-integration', ...GAME_LANES)
    },

    // Game apps
    // API-v1 reads Checkers' public description for the settings of Game Night.
    {
        paths: [/^apps\/rallar-table\/(?:public-description|src\/games)\.ts$/u],
        lanes: toLanesWithout('bun-games', ...AR_EYE_ROOMS, ...RELIC_ROOMS)
    },
    { paths: [/^apps\/dropworks\//u], lanes: ['unit', 'dropworks'] },
    { paths: [/^apps\/fjordfall\//u], lanes: ['unit', ...FJORDFALL_LANES] },
    { paths: [/^apps\/grumpy-town\//u], lanes: ['unit', 'grumpy-town'] },
    // Its browser tests are a manual suite.
    { paths: [/^apps\/rallar-stage\//u], lanes: ['unit'] },
    { paths: [/^apps\/ar-eye-hunter-v1\//u], lanes: ['unit', 'postgres-proofs', 'checks-games', ...AR_EYE_ROOMS] },
    {
        paths: [/^apps\/ar-eye-hunter-server-v1\//u],
        lanes: ['bun', 'postgres-integration', 'checks-games', 'bun-games', ...AR_EYE_ROOMS]
    },
    { paths: [/^apps\/relic-hunters-v1\//u], lanes: ['unit', 'postgres-integration', 'checks-games', ...RELIC_ROOMS] },
    {
        paths: [/^apps\/relic-hunter-server-v1\//u],
        lanes: ['unit', 'bun', 'postgres-integration', 'checks-games', 'bun-games', ...RELIC_ROOMS]
    },
    {
        paths: [
            /^apps\/rallar-table\//u,
            /^scripts\/game-worker\/(?:edge-socket|serve-game-page)\.ts$/u,
            /^scripts\/proxy-page-settings\.ts$/u
        ],
        lanes: ['unit', 'checks-games', 'e2e-rallar-table']
    },

    // Tooling
    {
        paths: [/^scripts\/page-headers\//u],
        lanes: ['unit', 'checks-games', 'dropworks', 'grumpy-town', 'e2e-rallar-table', ...FJORDFALL_LANES]
    },
    // The Worker configuration of every web app reads its address here.
    { paths: [/^scripts\/public-apps\/public-root\.ts$/u], lanes: toLanesWithout('bun-games') },
    {
        paths: [
            /^scripts\/(?:prepare-game-assets\/|github-actions\/sample-runner-processes\.sh$)/u,
            /^\.github\/(?:actions\/release-gate-setup\/|workflows\/games-release-gate\.yml$)/u
        ],
        lanes: toLanesWithout()
    },
    { paths: [/^\.github\/workflows\/branch-release-gate\.yml$/u], lanes: toLanesWithout(...LANES_OF_OTHER_GAMES) },
    { paths: [/^scripts\//u, /^\.github\//u], lanes: toLanesWithout(...GAME_LANES) }
];

/**
 * Paths whose left-out lanes were decided and not proved: the other games also run on API-v1 and are left out
 * for it, as before this table. The deployment's own run is no backstop either, because it runs no game lane.
 */
const DECIDED_ROWS: readonly LaneRow[] = [
    {
        paths: [/^packages\/(?:ar-eye-hunter|relic-hunters)\//u, /^packages\/tests\/[^/]+\//u],
        lanes: toLanesWithout('alm-full', ...FJORDFALL_LANES)
    },
    // The only part of the package that Fjordfall uses.
    { paths: [/^packages\/shared-react\/app-install\//u], lanes: toLanesWithout() },
    {
        paths: [/^packages\/shared-(?:react|rtc-bench|test)\//u, /^(?:examples|performance-observations|\.agents)\//u],
        lanes: toLanesWithout(...FJORDFALL_LANES)
    },
    { paths: [/^apps\/api-v1\//u], lanes: toLanesWithout(...LANES_OF_OTHER_GAMES) },
    { paths: [/^apps\/rallar-black-box(?:-control-server|-headless)?\//u], lanes: toLanesWithout(...GAME_LANES) }
];

/** Which lanes a changed path can change. The first row that matches decides, and a path no row matches runs every lane. */
export const LANES_BY_CHANGED_PATH: readonly LaneRow[] = [
    ...DOCUMENT_ROWS,
    ...PROVED_ROWS,
    ...DECIDED_ROWS
];

function toLanesWithout(...excluded: readonly Lane[]): readonly Lane[] {
    return LANES.filter((lane) => ![...ALWAYS_RUN_LANES, ...excluded].includes(lane));
}
