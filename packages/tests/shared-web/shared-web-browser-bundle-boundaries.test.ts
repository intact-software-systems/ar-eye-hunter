import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
// dprint-ignore
import {
    describe,
    expect,
    it
} from 'vitest';

import { pageBundleAlias } from '@shared-web/page-bundle/page-bundle-alias.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

interface BundleBoundary {
    readonly label: string;
    readonly entry: string;
    readonly output: string;
    readonly brotliBudgetKiB: number;
}

interface EsbuildMetafile {
    readonly inputs: Readonly<Record<string, ApiJsonValue>>;
    readonly outputs: Readonly<Record<string, ApiJsonValue>>;
}

interface SharedWebPackageManifest {
    readonly dependencies?: Readonly<Record<string, string>>;
    readonly devDependencies?: Readonly<Record<string, string>>;
}

interface BrowserBundle {
    readonly label: string;
    readonly minified: Buffer;
    readonly metafile: EsbuildMetafile;
}

// The budget test compresses the bundle of every budgeted entry; on a loaded CI runner that takes longer than Vitest's
// 5 s default.
const BUNDLE_BUDGET_TEST_TIMEOUT_MS = 60_000;

const repoRoot = process.cwd();
const outputDir = path.join(tmpdir(), 'rallar-shared-web-boundary-test');
const esbuildBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'
);

const budgetsKiB: Readonly<Record<string, number>> = JSON.parse(
    readFileSync(path.join(repoRoot, 'packages/shared-web/bundle-budgets.json'), 'utf8')
);

function budgetFor(label: string): number {
    const budget = budgetsKiB[label];
    if (budget === undefined) {
        throw new Error(`packages/shared-web/bundle-budgets.json has no budget for ${label}`);
    }
    return budget;
}

// Every case reads the same bundle of an entry, so each entry is built once per run of this file.
const bundlesByEntry = new Map<string, BrowserBundle>();

const budgetedEntries: readonly BundleBoundary[] = [
    {
        label: 'browser/rallar.ts',
        entry: 'packages/shared-web/browser/rallar.ts',
        output: 'rallar-browser-facade.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar.ts')
    },
    {
        label: 'browser/rallar-core.ts',
        entry: 'packages/shared-web/browser/rallar-core.ts',
        output: 'rallar-browser-core.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-core.ts')
    },
    {
        label: 'browser/rallar-realtime.ts',
        entry: 'packages/shared-web/browser/rallar-realtime.ts',
        output: 'rallar-browser-realtime.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-realtime.ts')
    },
    {
        label: 'browser/rallar-data.ts',
        entry: 'packages/shared-web/browser/rallar-data.ts',
        output: 'rallar-browser-data.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-data.ts')
    },
    {
        label: 'browser/rallar-crdt.ts',
        entry: 'packages/shared-web/browser/rallar-crdt.ts',
        output: 'rallar-browser-crdt.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-crdt.ts')
    },
    {
        label: 'browser/rallar-media-calls.ts',
        entry: 'packages/shared-web/browser/rallar-media-calls.ts',
        output: 'rallar-browser-media-calls.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-media-calls.ts')
    },
    {
        label: 'browser/rooms/events/guest-event-transfer.ts',
        entry: 'packages/shared-web/browser/rooms/events/guest-event-transfer.ts',
        output: 'guest-event-transfer.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/events/guest-event-transfer.ts')
    },
    {
        label: 'browser/rooms/sessions/rallar-session-series.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/rallar-session-series.ts',
        output: 'rallar-session-series.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/sessions/rallar-session-series.ts')
    },
    {
        label: 'browser/rooms/sessions/seat-alert-notification.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/seat-alert-notification.ts',
        output: 'seat-alert-notification.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/sessions/seat-alert-notification.ts')
    },
    {
        label: 'browser/rooms/sessions/guest-session-booking.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/guest-session-booking.ts',
        output: 'guest-session-booking.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/sessions/guest-session-booking.ts')
    },
    {
        label: 'browser/rooms/events/court-ready-notifications.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-ready-notifications.ts',
        output: 'court-ready-notifications.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/events/court-ready-notifications.ts')
    },
    {
        label: 'browser/rooms/events/court-alert-click.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-alert-click.ts',
        output: 'court-alert-click.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/events/court-alert-click.ts')
    },
    {
        label: 'browser/rooms/events/court-alert-notification.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-alert-notification.ts',
        output: 'court-alert-notification.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/events/court-alert-notification.ts')
    },
    {
        label: 'browser/rooms/events/rallar-room-event.ts',
        entry: 'packages/shared-web/browser/rooms/events/rallar-room-event.ts',
        output: 'rallar-room-event.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/events/rallar-room-event.ts')
    },
    {
        label: 'browser/rooms/entry/temporary-room-creation.ts',
        entry: 'packages/shared-web/browser/rooms/entry/temporary-room-creation.ts',
        output: 'temporary-room-creation.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/entry/temporary-room-creation.ts')
    },
    {
        label: 'browser/rooms/lobby/rallar-room-lobby.ts',
        entry: 'packages/shared-web/browser/rooms/lobby/rallar-room-lobby.ts',
        output: 'rallar-room-lobby.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/lobby/rallar-room-lobby.ts')
    },
    {
        label: 'browser/rooms/move/rallar-room-move.ts',
        entry: 'packages/shared-web/browser/rooms/move/rallar-room-move.ts',
        output: 'rallar-room-move.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/move/rallar-room-move.ts')
    },
    {
        label: 'browser/rooms/move-list/rallar-room-move-list.ts',
        entry: 'packages/shared-web/browser/rooms/move-list/rallar-room-move-list.ts',
        output: 'rallar-room-move-list.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/move-list/rallar-room-move-list.ts')
    },
    {
        label: 'browser/rooms/move-list/turn-alerts/room-turn-alerts.ts',
        entry: 'packages/shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts',
        output: 'room-turn-alerts.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/move-list/turn-alerts/room-turn-alerts.ts')
    },
    {
        label: 'browser/rooms/viewing/rallar-room-view-sender.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-view-sender.ts',
        output: 'rallar-room-view-sender.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/viewing/rallar-room-view-sender.ts')
    },
    {
        label: 'browser/rooms/viewing/rallar-room-viewer.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-viewer.ts',
        output: 'rallar-room-viewer.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/viewing/rallar-room-viewer.ts')
    },
    {
        label: 'browser/rooms/viewing/rallar-room-viewing.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-viewing.ts',
        output: 'rallar-room-viewing.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/viewing/rallar-room-viewing.ts')
    },
    {
        label: 'browser/rooms/directory/rallar-room-directory.ts',
        entry: 'packages/shared-web/browser/rooms/directory/rallar-room-directory.ts',
        output: 'rallar-room-directory.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/directory/rallar-room-directory.ts')
    },
    {
        label: 'browser/rooms/entry/rallar-room-entry.ts',
        entry: 'packages/shared-web/browser/rooms/entry/rallar-room-entry.ts',
        output: 'rallar-room-entry.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/entry/rallar-room-entry.ts')
    },
    {
        label: 'browser/rooms/recent-rooms/rallar-recent-rooms.ts',
        entry: 'packages/shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts',
        output: 'rallar-recent-rooms.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rooms/recent-rooms/rallar-recent-rooms.ts')
    },
    {
        // This public entry point contains types only.
        label: 'browser/rallar-messages.ts',
        entry: 'packages/shared-web/browser/rallar-messages.ts',
        output: 'rallar-browser-messages.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/rallar-messages.ts')
    },
    {
        label: 'browser/parties/rallar-party.ts',
        entry: 'packages/shared-web/browser/parties/rallar-party.ts',
        output: 'rallar-party.boundary.min.js',
        brotliBudgetKiB: budgetFor('browser/parties/rallar-party.ts')
    }
];

describe('shared-web browser package boundary', () => {
    it('keeps shared-web from declaring graphology directly', () => {
        const manifest = toSharedWebPackageManifest(
            JSON.parse(
                readFileSync(
                    path.join(repoRoot, 'packages/shared-web/package.json'),
                    'utf8'
                )
            )
        );

        expect(manifest.dependencies ?? {}).not.toHaveProperty('graphology');
        expect(manifest.devDependencies ?? {}).not.toHaveProperty('graphology');
    });

    it('validates JSON envelopes before consuming manifest and metafile properties', () => {
        const manifest = toSharedWebPackageManifest({
            dependencies: { '@js-temporal/polyfill': '^0.5.1' }
        });
        expect(manifest.dependencies).toEqual({ '@js-temporal/polyfill': '^0.5.1' });
        expect(() => toSharedWebPackageManifest([])).toThrow(
            'shared-web package manifest must be an object'
        );
        expect(() => toSharedWebPackageManifest({ dependencies: [] })).toThrow(
            'shared-web package manifest.dependencies must be an object'
        );

        const metafile = toEsbuildMetafile({ inputs: { 'entry.ts': {} }, outputs: { 'entry.js': {} } });
        expect(Object.keys(metafile.inputs)).toEqual(['entry.ts']);
        expect(Object.keys(metafile.outputs)).toEqual(['entry.js']);
        expect(() => toEsbuildMetafile([])).toThrow(
            'esbuild metafile must be an object'
        );
        expect(() => toEsbuildMetafile({ inputs: null })).toThrow(
            'esbuild metafile inputs must be an object'
        );
        expect(() => toEsbuildMetafile({ inputs: {}, outputs: null })).toThrow(
            'esbuild metafile outputs must be an object'
        );
    });
});

describe('shared-web browser bundle boundaries', () => {
    it('keeps narrow core and realtime entry points free of graph, Temporal polyfill, and full facade runtime imports', () => {
        const core = bundleForBoundary(budgetedEntries[1]);
        const realtime = bundleForBoundary(budgetedEntries[2]);

        for (const result of [core, realtime]) {
            const inputs = Object.keys(result.metafile.inputs);
            expect(inputs, `${result.label} should not include graphology`).not
                .toContainEqual(expect.stringContaining('node_modules/graphology'));
            expect(inputs, `${result.label} should not include Temporal polyfill`).not
                .toContainEqual(
                    expect.stringContaining('node_modules/@js-temporal/polyfill')
                );
            expect(inputs, `${result.label} should not include full rallar composer`).not
                .toContain('packages/shared-web/browser/rallar.ts');
        }
    });

    it.each([
        'browser/rooms/events/guest-event-transfer.ts',
        'browser/rooms/events/court-ready-notifications.ts',
        'browser/rooms/events/court-alert-click.ts',
        'browser/rooms/events/court-alert-notification.ts',
        'browser/rooms/events/rallar-room-event.ts',
        'browser/rooms/entry/temporary-room-creation.ts',
        'browser/rooms/lobby/rallar-room-lobby.ts',
        'browser/parties/rallar-party.ts',
        'browser/rooms/move/rallar-room-move.ts',
        'browser/rooms/move-list/rallar-room-move-list.ts',
        'browser/rooms/move-list/turn-alerts/room-turn-alerts.ts',
        'browser/rooms/viewing/rallar-room-viewing.ts',
        'browser/rooms/viewing/rallar-room-view-sender.ts',
        'browser/rooms/viewing/rallar-room-viewer.ts',
        'browser/rooms/entry/rallar-room-entry.ts',
        'browser/rooms/recent-rooms/rallar-recent-rooms.ts',
        'browser/rooms/directory/rallar-room-directory.ts'
    ])(
        'limits %s to its room feature and required browser storage',
        (label) => {
            const entry = budgetedEntries.find((boundary) => boundary.label === label);
            if (!entry) {
                throw new Error('Missing room-entry bundle boundary');
            }
            const inputs = Object.keys(bundleForBoundary(entry).metafile.inputs);
            expect(inputs).not.toContain('packages/shared-web/browser/rallar.ts');
            expect(inputs).not.toContainEqual(expect.stringContaining('packages/shared-server/'));
            expect(inputs).not.toContainEqual(expect.stringContaining('node_modules/react/'));
            expect(inputs).not.toContainEqual(expect.stringContaining('node_modules/@js-temporal/polyfill'));
            const hasPrivateRecovery = label === 'browser/rooms/events/guest-event-transfer.ts' ||
                label === 'browser/rooms/events/rallar-room-event.ts' ||
                label === 'browser/rooms/entry/temporary-room-creation.ts';
            const credentialStore = 'packages/shared-web/browser/auth/browser-credential-store.ts';
            expect(inputs.includes(credentialStore)).toBe(hasPrivateRecovery);
            expect(inputs.filter((path) => path.includes('indexed-db')).sort()).toEqual(
                hasPrivateRecovery
                    ? [
                        'packages/shared/persistence/indexed-db-request.ts',
                        'packages/shared/persistence/open-indexed-db-with-upgrade.ts',
                        'packages/shared/persistence/open-indexed-db.ts'
                    ]
                    : []
            );
        }
    );

    it.each(['rallar-room-move-list.ts', 'rallar-room-match.ts'])(
        'keeps the code of a hosting browser out of %s, so a page whose list runs on the server does not load it',
        (file) => {
            const entry = { label: file, entry: `packages/shared-web/browser/rooms/move-list/${file}`, output: file };
            const inputs = Object.keys(bundleForBoundary(entry).metafile.inputs);
            expect(inputs).not.toContainEqual(expect.stringContaining('host/room-move-list-host.ts'));
            expect(inputs).toContainEqual(expect.stringContaining('server-room-move-list.ts'));
        }
    );

    // The receipt record is server state: no browser entry may bundle it.
    it.each(budgetedEntries)('keeps the receipt record out of $label', (entry) => {
        const inputs = Object.keys(bundleForBoundary(entry).metafile.inputs);
        expect(inputs).not.toContainEqual(expect.stringContaining('packages/shared/alm/receipt-record/'));
    });

    // A page never drains a resource inbox. A class in the bundle keeps all its static methods and what they call.
    it('keeps the server queue reader out of the full facade (D1331)', () => {
        const bundled = toBundledModulePaths(bundleForBoundary(budgetedEntries[0]).metafile);
        expect(bundled).toContain('packages/shared/services/queue-box-utilities.ts');
        expect(bundled).not.toContain('packages/shared/queuebox/dequeue/dequeue-lane-flight.ts');
        expect(bundled).not.toContain('packages/shared/queuebox/resource-inbox/dequeue-resource-inbox.ts');
        expect(bundled).not.toContain('packages/shared/services/queue-message-reader.ts');
    });

    // No page holds an APP_OUTBOX row, so none needs to know what the work in one looks like.
    it('keeps the release rules of the server work queue out of the full facade (D1506)', () => {
        const bundled = toBundledModulePaths(bundleForBoundary(budgetedEntries[0]).metafile);
        expect(bundled).toContain('packages/shared/queuebox/queue-box-types.ts');
        expect(bundled).not.toContain('packages/shared/queuebox/GroupPresenceSummaryEntryContract.ts');
        expect(bundled).not.toContain('packages/shared/queuebox/rtc-topology-work-entry-contract.ts');
    });

    it('leaves the big integers of the full facade to the browser (D1364)', () => {
        const bundled = toBundledModulePaths(bundleForBoundary(budgetedEntries[0]).metafile);
        expect(bundled).toContain('packages/shared-web/page-bundle/native-big-int-jsbi.ts');
        expect(bundled).not.toContainEqual(expect.stringContaining('node_modules/jsbi/'));
    });

    it('keeps measured browser entry points under their Brotli budgets', () => {
        for (const entry of budgetedEntries) {
            const brotliKiB = computeBrotliKiB(bundleForBoundary(entry).minified);

            expect(
                brotliKiB,
                `${entry.label} measures ${brotliKiB.toFixed(3)} KiB against ${entry.brotliBudgetKiB} in ` +
                    `packages/shared-web/bundle-budgets.json; budgets are adjustable, so raise it to ${Math.floor(brotliKiB) + 1} and say so in the PR`
            ).toBeLessThan(entry.brotliBudgetKiB);
        }
    }, BUNDLE_BUDGET_TEST_TIMEOUT_MS);

    it('erases both type-only edges between room contracts and group-state translation', () => {
        const translation = bundleForBoundary({
            label: 'room group-state translation',
            entry: 'packages/shared-web/browser/rooms/room-group-state-translation.ts',
            output: 'room-group-state-translation.boundary.min.js'
        });
        const contracts = bundleForBoundary({
            label: 'room contracts',
            entry: 'packages/shared-web/browser/rooms/rallar-room-contracts.ts',
            output: 'rallar-room-contracts.boundary.min.js'
        });

        expect(Object.keys(translation.metafile.inputs)).not.toContain(
            'packages/shared-web/browser/rooms/rallar-room-contracts.ts'
        );
        expect(Object.keys(contracts.metafile.inputs)).not.toContain(
            'packages/shared-web/browser/rooms/room-group-state-translation.ts'
        );
    });
});

function bundleForBoundary(entry: Omit<BundleBoundary, 'brotliBudgetKiB'>): BrowserBundle {
    const bundled = bundlesByEntry.get(entry.entry) ?? buildBrowserBundle(entry);
    bundlesByEntry.set(entry.entry, bundled);
    return bundled;
}

function buildBrowserBundle(entry: Omit<BundleBoundary, 'brotliBudgetKiB'>): BrowserBundle {
    mkdirSync(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, entry.output);
    const metafilePath = `${outputPath}.meta.json`;

    execFileSync(
        esbuildBin,
        [
            entry.entry,
            '--bundle',
            '--minify',
            '--format=esm',
            '--platform=browser',
            '--target=es2022',
            '--tsconfig=packages/shared-web/tsconfig.json',
            ...Object.entries(pageBundleAlias).map(([name, file]) => `--alias:${name}=${file}`),
            `--outfile=${outputPath}`,
            `--metafile=${metafilePath}`
        ],
        {
            cwd: repoRoot,
            stdio: ['ignore', 'ignore', 'pipe']
        }
    );

    return {
        label: entry.label,
        minified: readFileSync(outputPath),
        metafile: toEsbuildMetafile(JSON.parse(readFileSync(metafilePath, 'utf8')))
    };
}

function computeBrotliKiB(bytes: Buffer): number {
    const params = { [constants.BROTLI_PARAM_QUALITY]: 11 };
    return brotliCompressSync(bytes, { params }).length / 1024;
}

function toSharedWebPackageManifest(value: ApiJsonValue): SharedWebPackageManifest {
    const manifest = toJsonObject(value, 'shared-web package manifest');
    return {
        dependencies: toOptionalStringRecord(manifest.dependencies, 'shared-web package manifest.dependencies'),
        devDependencies: toOptionalStringRecord(
            manifest.devDependencies,
            'shared-web package manifest.devDependencies'
        )
    };
}

function toEsbuildMetafile(value: ApiJsonValue): EsbuildMetafile {
    const metafile = toJsonObject(value, 'esbuild metafile');
    return {
        inputs: toJsonObject(metafile.inputs, 'esbuild metafile inputs'),
        outputs: toJsonObject(metafile.outputs, 'esbuild metafile outputs')
    };
}

/** The modules whose code is in the bundle; `inputs` also names those it reads and then drops whole. */
function toBundledModulePaths(metafile: EsbuildMetafile): readonly string[] {
    return Object.entries(metafile.outputs).flatMap(([outputPath, output]) => {
        const inputs = toJsonObject(toJsonObject(output, outputPath).inputs, `${outputPath} inputs`);
        return Object.entries(inputs)
            .filter(([modulePath, input]) => Number(toJsonObject(input, modulePath).bytesInOutput) > 0)
            .map(([modulePath]) => modulePath);
    });
}

function toOptionalStringRecord(
    value: ApiJsonValue | undefined,
    label: string
): Readonly<Record<string, string>> | undefined {
    if (value === undefined) {
        return undefined;
    }
    const record = toJsonObject(value, label);
    const stringRecord: Record<string, string> = {};
    for (const [key, entry] of Object.entries(record)) {
        if (typeof entry !== 'string') {
            throw new Error(`${label}.${key} must be a string`);
        }
        stringRecord[key] = entry;
    }
    return stringRecord;
}

function toJsonObject(value: ApiJsonValue, label: string): Readonly<Record<string, ApiJsonValue>> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} must be an object`);
    }
    return value as Readonly<Record<string, ApiJsonValue>>;
}
