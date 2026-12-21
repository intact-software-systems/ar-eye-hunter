import { describe, expect, it } from 'vitest';

import {
    computeAlmUpgradeRehearsalChecks,
    type AlmUpgradeRehearsalRecord,
    type RehearsalSend,
    type RehearsalSignal,
    type RehearsalStorageEvent
} from '../../../../tests/playwright/alm-upgrade-rehearsal/compute-alm-upgrade-rehearsal-checks.ts';
import { RALLAR_NOT_CONNECTED_MESSAGE } from '../../../shared-web/browser/connection/browser-transport-runtime.ts';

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
const ACKNOWLEDGED: RehearsalSend = {
    kind: 'settled',
    state: 'acknowledged',
    admittedDurable: true,
    failure: null,
    elapsedMs: 50
};
const SUPERSEDED_SEND: RehearsalSend = {
    kind: 'settled',
    state: 'failed',
    admittedDurable: false,
    failure: { kind: 'storage-unavailable', cause: 'superseded' },
    elapsedMs: 50
};
const NOT_CONNECTED: RehearsalSend = {
    kind: 'refused-at-call',
    errorName: 'Error',
    message: RALLAR_NOT_CONNECTED_MESSAGE,
    elapsedMs: 0
};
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
        browsers: ['chromium'],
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
                send: SUPERSEDED_SEND,
                log: toLog({ build: PREVIOUS, signals: [NEWER, RECLAIMED], storage: [SUPERSEDED_HEALTH] }),
                loadsAfterDeploy: 0
            },
            {
                ...sameLogin,
                send: NOT_CONNECTED,
                log: toLog({ build: PREVIOUS, signals: [NEWER] }),
                loadsAfterDeploy: 0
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
            'tabs-present',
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

    it('fails the tabs check when the record holds no tabs at all', () => {
        const record = createPassingRecord();

        expect(findFailed({ ...record, beforeDeploy: [], afterDeploy: [], newTabs: [], oldTabsAfterReclaim: [] }))
            .toEqual(['tabs-present']);
    });

    it('fails the tabs check when a step misses a variant or a named browser', () => {
        const record = createPassingRecord();
        const [first] = record.newTabs;

        expect(findFailed({ ...record, newTabs: [first!] })).toEqual(['tabs-present']);
        expect(computeAlmUpgradeRehearsalChecks({ ...record, browsers: ['chromium', 'webkit'] })[0]!.failures)
            .toEqual([
                'beforeDeploy webkit other-login',
                'beforeDeploy webkit same-login',
                'afterDeploy webkit other-login',
                'afterDeploy webkit same-login',
                'newTabs webkit other-login',
                'newTabs webkit same-login',
                'oldTabsAfterReclaim webkit other-login',
                'oldTabsAfterReclaim webkit same-login'
            ]);
    });

    it('fails the tabs check when the run names no browser', () => {
        const record = createPassingRecord();
        const steps = { beforeDeploy: [], afterDeploy: [], newTabs: [], oldTabsAfterReclaim: [] };
        const empty = { ...record, ...steps, browsers: [] };

        expect(computeAlmUpgradeRehearsalChecks(empty)[0]).toMatchObject({
            id: 'tabs-present',
            passed: false,
            failures: ['no browsers']
        });
    });

    it('fails the tabs check when a step holds a tab twice', () => {
        const record = createPassingRecord();
        const [first, second] = record.newTabs;

        expect(findFailed({ ...record, newTabs: [first!, second!, first!] })).toEqual(['tabs-present']);
    });

    it('fails the signal check when an open tab hears no newer server build', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const log = toLog({ build: PREVIOUS, signals: [RECLAIMED], storage: [SUPERSEDED_HEALTH] });

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, log }, second!] }))
            .toEqual(['open-tab-told-to-reload']);
    });

    it('fails the signal check when the signal names another server build', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const wrong = { ...NEWER, serverBuild: PREVIOUS };

        expect(findFailed({
            ...record,
            oldTabsAfterReclaim: [first!, { ...second!, log: toLog({ build: PREVIOUS, signals: [wrong] }) }]
        })).toEqual(['open-tab-told-to-reload']);
    });

    it('fails the signal check when the tab\'s full history holds the signal twice', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const twice = { ...NEWER, atEpochMs: NEWER.atEpochMs + 30_000 };

        expect(findFailed({
            ...record,
            oldTabsAfterReclaim: [first!, { ...second!, log: toLog({ build: PREVIOUS, signals: [NEWER, twice] }) }]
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

    it('fails the builds check when the previous API states another build', () => {
        const record = createPassingRecord();

        expect(computeAlmUpgradeRehearsalChecks({ ...record, previousServerBuild: NEXT })[1]).toMatchObject({
            id: 'builds-stated',
            passed: false,
            failures: ['previous API']
        });
    });

    it('fails the builds check when an old tab states another build before the deploy', () => {
        const record = createPassingRecord();
        const [first, second] = record.beforeDeploy;

        expect(findFailed({ ...record, beforeDeploy: [first!, { ...second!, log: toLog({ build: NEXT }) }] }))
            .toEqual(['builds-stated']);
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

    it('fails the superseded check when the old tab hears storage-reclaimed twice', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const again = { ...RECLAIMED, atEpochMs: RECLAIMED.atEpochMs + 500 };
        const log = toLog({ build: PREVIOUS, signals: [NEWER, RECLAIMED, again], storage: [SUPERSEDED_HEALTH] });

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, log }, second!] }))
            .toEqual(['old-tab-superseded']);
    });

    it('fails the superseded check when the send fails for another cause', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const closed: RehearsalSend = {
            ...SUPERSEDED_SEND,
            kind: 'settled',
            failure: { kind: 'storage-unavailable', cause: 'closed' }
        };

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, send: closed }, second!] }))
            .toEqual(['old-tab-superseded']);
    });

    it('fails the superseded check when the old tab\'s store reports no failing health', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const log = toLog({ build: PREVIOUS, signals: [NEWER, RECLAIMED] });

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, log }, second!] }))
            .toEqual(['old-tab-superseded']);
    });

    it('fails the replacement check when the same session\'s old tab is refused for another reason', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const other: RehearsalSend = { ...NOT_CONNECTED, kind: 'refused-at-call', message: 'Room is closed.' };

        expect(findFailed({ ...record, oldTabsAfterReclaim: [first!, { ...second!, send: other }] }))
            .toEqual(['same-session-tab-replaced']);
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
        const failed: RehearsalSend = { ...SUPERSEDED_SEND, kind: 'settled', failure: null };

        expect(findFailed({ ...record, afterDeploy: [{ ...first!, send: failed }, second!] }))
            .toEqual(['old-tab-sends-across-deploy']);
    });

    it('fails the reload check when an old tab loaded again after the deploy started', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;

        expect(findFailed({ ...record, oldTabsAfterReclaim: [{ ...first!, loadsAfterDeploy: 1 }, second!] }))
            .toEqual(['no-tab-reloaded-by-itself']);
    });

    it('fails the reload check when an old tab lost its probe, as a reload would', () => {
        const record = createPassingRecord();
        const [first, second] = record.oldTabsAfterReclaim;
        const gone = { ...second!, send: { kind: 'probe-gone' } as const, log: null };

        expect(findFailed({ ...record, oldTabsAfterReclaim: [first!, gone] })).toEqual([
            'open-tab-told-to-reload',
            'same-session-tab-replaced',
            'no-tab-reloaded-by-itself'
        ]);
    });
});
