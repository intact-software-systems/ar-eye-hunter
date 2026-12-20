import { describe, expect, it } from 'vitest';

import {
    computeAlmUpgradeRehearsalChecks,
    type AlmUpgradeRehearsalRecord,
    type RehearsalSignal,
    type RehearsalStorageEvent
} from '../../../../tests/playwright/alm-upgrade-rehearsal/compute-alm-upgrade-rehearsal-checks.ts';

const PREVIOUS = { id: 'a'.repeat(40), committedAtEpochMs: 1_000 };
const NEXT = { id: 'b'.repeat(40), committedAtEpochMs: 2_000 };
const SERVING_AT = 10_000;

function toLog(input: {
    build: typeof PREVIOUS;
    signals?: readonly RehearsalSignal[];
    storage?: readonly RehearsalStorageEvent[];
}) {
    return {
        pageBuild: input.build,
        sessionId: 's',
        signals: input.signals ?? [],
        storage: input.storage ?? [],
        stale: null,
        unhandledRejections: [],
        socket: { isOpen: true, reconnectAttempts: 0 }
    };
}

const NEWER: RehearsalSignal = {
    atEpochMs: SERVING_AT + 11_000,
    reason: 'server-build-newer',
    pageBuild: PREVIOUS,
    serverBuild: NEXT
};
const RECLAIMED: RehearsalSignal = { atEpochMs: SERVING_AT + 16_000, reason: 'storage-reclaimed', pageBuild: PREVIOUS };
const ACKNOWLEDGED = { kind: 'settled', state: 'acknowledged', admittedDurable: true, failure: null, elapsedMs: 50 } as const;
const SUPERSEDED_FAILURE = { kind: 'storage-unavailable', cause: 'superseded' } as const;
const RESET = {
    atEpochMs: SERVING_AT + 15_000,
    kind: 'reset',
    storeId: 'db',
    event: {
        dbName: 'db',
        schemaId: 'next-schema',
        reason: 'schema-mismatch',
        foundSchemaId: 'previous-schema',
        deletedRecords: 17
    }
} as const satisfies RehearsalStorageEvent;
const SUPERSEDED_HEALTH: RehearsalStorageEvent = {
    atEpochMs: SERVING_AT + 16_000,
    kind: 'health',
    storeId: 'store',
    status: 'failing',
    lastFailure: { cause: 'superseded', detail: 'schema identity differs' },
    lastRecoveryPointAtMs: undefined,
    oldestUnsavedAgeMs: undefined
};

function createPassingRecord(): AlmUpgradeRehearsalRecord {
    const tab = { browser: 'chromium', variant: 'other-login' } as const;
    const sameLogin = { browser: 'chromium', variant: 'same-login' } as const;
    return {
        previous: PREVIOUS,
        next: NEXT,
        previousSchemaId: 'previous-schema',
        nextSchemaId: 'next-schema',
        previousServerBuild: PREVIOUS,
        newServerBuild: NEXT,
        deploy: { stopStartedAtMs: SERVING_AT - 800, newBuildServingAtMs: SERVING_AT, downMs: 800 },
        beforeDeploy: [
            { ...tab, send: ACKNOWLEDGED, log: toLog({ build: PREVIOUS }) },
            { ...sameLogin, send: ACKNOWLEDGED, log: toLog({ build: PREVIOUS }) }
        ],
        afterDeploy: [
            { ...tab, send: ACKNOWLEDGED, log: toLog({ build: PREVIOUS, signals: [NEWER] }) },
            { ...sameLogin, send: ACKNOWLEDGED, log: toLog({ build: PREVIOUS, signals: [NEWER] }) }
        ],
        newTabs: [
            { ...tab, send: ACKNOWLEDGED, log: toLog({ build: NEXT, storage: [RESET] }) },
            { ...sameLogin, send: ACKNOWLEDGED, log: toLog({ build: NEXT, storage: [RESET] }) }
        ],
        oldTabsAfterReclaim: [
            {
                ...tab,
                send: { kind: 'settled', state: 'failed', failure: SUPERSEDED_FAILURE, elapsedMs: 50 },
                log: toLog({ build: PREVIOUS, signals: [NEWER, RECLAIMED], storage: [SUPERSEDED_HEALTH] }),
                navigationsAfterDeploy: 0
            },
            {
                ...sameLogin,
                send: { kind: 'refused-at-call', elapsedMs: 0, message: 'Error: Rallar is not connected.' },
                log: toLog({ build: PREVIOUS, signals: [NEWER] }),
                navigationsAfterDeploy: 0
            }
        ]
    };
}

function findFailed(record: AlmUpgradeRehearsalRecord): readonly string[] {
    return computeAlmUpgradeRehearsalChecks(record).filter((check) => !check.passed).map((check) => check.id);
}

describe('computeAlmUpgradeRehearsalChecks', () => {
    it('passes every check of a record that shows what the upgrade rule states', () => {
        const checks = computeAlmUpgradeRehearsalChecks(createPassingRecord());

        expect(checks.map((check) => check.id)).toEqual([
            'builds-stated',
            'open-tab-told-to-reload',
            'old-tab-sends-across-deploy',
            'new-tab-reclaims',
            'old-tab-superseded',
            'same-session-tab-replaced',
            'no-tab-reloaded-by-itself'
        ]);
        expect(checks.filter((check) => !check.passed)).toEqual([]);
    });

    it('fails the signal check when an open tab hears no newer server build', () => {
        const record = createPassingRecord();
        const [first, second] = record.afterDeploy;

        expect(findFailed({
            ...record,
            afterDeploy: [{ ...first!, log: toLog({ build: PREVIOUS }) }, second!]
        })).toEqual(['open-tab-told-to-reload']);
    });

    it('fails the signal check when the signal names another server build', () => {
        const record = createPassingRecord();
        const [first, second] = record.afterDeploy;
        const wrong = { ...NEWER, serverBuild: PREVIOUS };

        expect(findFailed({
            ...record,
            afterDeploy: [{ ...first!, log: toLog({ build: PREVIOUS, signals: [wrong] }) }, second!]
        })).toEqual(['open-tab-told-to-reload']);
    });

    it('fails the builds check when a page or the server states another build', () => {
        const record = createPassingRecord();

        expect(findFailed({ ...record, newServerBuild: PREVIOUS })).toContain('builds-stated');
        const [first, second] = record.newTabs;
        expect(findFailed({
            ...record,
            newTabs: [{ ...first!, log: toLog({ build: PREVIOUS, storage: [RESET] }) }, second!]
        })).toEqual(['builds-stated']);
    });

    it('fails the reclaim check when a new tab reclaims nothing or finds another schema', () => {
        const record = createPassingRecord();
        const [first, second] = record.newTabs;
        const otherSchema = { ...RESET, event: { ...RESET.event, foundSchemaId: 'another-schema' } };

        expect(findFailed({ ...record, newTabs: [{ ...first!, log: toLog({ build: NEXT }) }, second!] }))
            .toEqual(['new-tab-reclaims']);
        expect(findFailed({
            ...record,
            newTabs: [{ ...first!, log: toLog({ build: NEXT, storage: [otherSchema] }) }, second!]
        })).toEqual(['new-tab-reclaims']);
    });

    it('fails the superseded check when the old tab still sends durably after the reclaim', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, send: ACKNOWLEDGED }, second!] }))
            .toEqual(['old-tab-superseded']);
    });

    it('fails the superseded check when the old tab hears no storage-reclaimed signal', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const log = toLog({ build: PREVIOUS, signals: [NEWER], storage: [SUPERSEDED_HEALTH] });

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, log }, second!] }))
            .toEqual(['old-tab-superseded']);
    });

    it('fails the replacement check when the same session\'s old tab still sends', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;

        expect(findFailed({ ...record, oldTabsAfterReclaim: [first!, { ...second!, send: ACKNOWLEDGED }] }))
            .toEqual(['same-session-tab-replaced']);
    });

    it('fails the sends check when an old tab\'s send across the deploy is not acknowledged', () => {
        const record = createPassingRecord();
        const [first, second] = record.afterDeploy;
        const failed = { kind: 'settled', state: 'failed', failure: null, elapsedMs: 50 } as const;

        expect(findFailed({ ...record, afterDeploy: [{ ...first!, send: failed }, second!] }))
            .toEqual(['old-tab-sends-across-deploy']);
    });

    it('fails the reload check when an old tab navigated after the deploy started', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, navigationsAfterDeploy: 1 }, second!] }))
            .toEqual(['no-tab-reloaded-by-itself']);
    });
});
