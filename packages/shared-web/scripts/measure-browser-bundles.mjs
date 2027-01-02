import { execFileSync } from 'node:child_process';
// dprint-ignore
import {
    existsSync,
    mkdirSync,
    readFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// dprint-ignore
import {
    brotliCompressSync,
    constants,
    gzipSync
} from 'node:zlib';

import { pageBundleAlias } from '../page-bundle/page-bundle-alias.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');
const outputDir = path.join(tmpdir(), 'rallar-shared-web-bundles');
const checkMode = process.argv.includes('--check');
const esbuildBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'
);

const budgetsKiB = JSON.parse(readFileSync(path.join(scriptDir, '../bundle-budgets.json'), 'utf8'));

const entries = [
    {
        label: 'browser/rooms/events/guest-event-transfer.ts',
        entry: 'packages/shared-web/browser/rooms/events/guest-event-transfer.ts',
        output: 'guest-event-transfer.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/events/guest-event-transfer.ts']
    },
    {
        label: 'browser/rooms/sessions/rallar-session-series.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/rallar-session-series.ts',
        output: 'rallar-session-series.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/sessions/rallar-session-series.ts']
    },
    {
        label: 'browser/rooms/sessions/seat-alert-notification.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/seat-alert-notification.ts',
        output: 'seat-alert-notification.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/sessions/seat-alert-notification.ts']
    },
    {
        label: 'browser/rooms/sessions/guest-session-booking.ts',
        entry: 'packages/shared-web/browser/rooms/sessions/guest-session-booking.ts',
        output: 'guest-session-booking.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/sessions/guest-session-booking.ts']
    },
    {
        label: 'browser/rooms/events/court-ready-notifications.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-ready-notifications.ts',
        output: 'court-ready-notifications.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/events/court-ready-notifications.ts']
    },
    {
        label: 'browser/rooms/events/court-alert-click.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-alert-click.ts',
        output: 'court-alert-click.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/events/court-alert-click.ts']
    },
    {
        label: 'browser/rooms/events/court-alert-notification.ts',
        entry: 'packages/shared-web/browser/rooms/events/court-alert-notification.ts',
        output: 'court-alert-notification.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/events/court-alert-notification.ts']
    },
    {
        label: 'browser/rooms/events/rallar-room-event.ts',
        entry: 'packages/shared-web/browser/rooms/events/rallar-room-event.ts',
        output: 'rallar-room-event.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/events/rallar-room-event.ts']
    },
    {
        label: 'browser/rooms/entry/temporary-room-creation.ts',
        entry: 'packages/shared-web/browser/rooms/entry/temporary-room-creation.ts',
        output: 'temporary-room-creation.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/entry/temporary-room-creation.ts']
    },
    {
        label: 'browser/rooms/lobby/rallar-room-lobby.ts',
        entry: 'packages/shared-web/browser/rooms/lobby/rallar-room-lobby.ts',
        output: 'rallar-room-lobby.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/lobby/rallar-room-lobby.ts']
    },
    {
        label: 'browser/parties/rallar-party.ts',
        entry: 'packages/shared-web/browser/parties/rallar-party.ts',
        output: 'rallar-party.min.js',
        brotliBudgetKiB: budgetsKiB['browser/parties/rallar-party.ts']
    },
    {
        label: 'browser/rooms/move/rallar-room-move.ts',
        entry: 'packages/shared-web/browser/rooms/move/rallar-room-move.ts',
        output: 'rallar-room-move.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/move/rallar-room-move.ts']
    },
    {
        label: 'browser/rooms/move-list/rallar-room-move-list.ts',
        entry: 'packages/shared-web/browser/rooms/move-list/rallar-room-move-list.ts',
        output: 'rallar-room-move-list.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/move-list/rallar-room-move-list.ts']
    },
    {
        label: 'browser/rooms/viewing/rallar-room-view-sender.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-view-sender.ts',
        output: 'rallar-room-view-sender.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/viewing/rallar-room-view-sender.ts']
    },
    {
        label: 'browser/rooms/viewing/rallar-room-viewer.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-viewer.ts',
        output: 'rallar-room-viewer.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/viewing/rallar-room-viewer.ts']
    },
    {
        label: 'browser/rooms/viewing/rallar-room-viewing.ts',
        entry: 'packages/shared-web/browser/rooms/viewing/rallar-room-viewing.ts',
        output: 'rallar-room-viewing.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/viewing/rallar-room-viewing.ts']
    },
    {
        label: 'browser/rooms/directory/rallar-room-directory.ts',
        entry: 'packages/shared-web/browser/rooms/directory/rallar-room-directory.ts',
        output: 'rallar-room-directory.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/directory/rallar-room-directory.ts']
    },
    {
        label: 'browser/rooms/entry/rallar-room-entry.ts',
        entry: 'packages/shared-web/browser/rooms/entry/rallar-room-entry.ts',
        output: 'rallar-room-entry.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/entry/rallar-room-entry.ts']
    },
    {
        label: 'browser/rooms/recent-rooms/rallar-recent-rooms.ts',
        entry: 'packages/shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts',
        output: 'rallar-recent-rooms.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rooms/recent-rooms/rallar-recent-rooms.ts']
    },
    {
        label: 'browser/rallar.ts',
        entry: 'packages/shared-web/browser/rallar.ts',
        output: 'rallar-browser-facade.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar.ts']
    },
    {
        label: 'browser/rallar-core.ts',
        entry: 'packages/shared-web/browser/rallar-core.ts',
        output: 'rallar-browser-core.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-core.ts']
    },
    {
        label: 'browser/rallar-realtime.ts',
        entry: 'packages/shared-web/browser/rallar-realtime.ts',
        output: 'rallar-browser-realtime.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-realtime.ts']
    },
    {
        label: 'browser/rallar-data.ts',
        entry: 'packages/shared-web/browser/rallar-data.ts',
        output: 'rallar-browser-data.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-data.ts']
    },
    {
        label: 'browser/rallar-crdt.ts',
        entry: 'packages/shared-web/browser/rallar-crdt.ts',
        output: 'rallar-browser-crdt.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-crdt.ts']
    },
    {
        label: 'browser/rallar-media-calls.ts',
        entry: 'packages/shared-web/browser/rallar-media-calls.ts',
        output: 'rallar-browser-media-calls.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-media-calls.ts']
    },
    {
        // This public entry point contains types only.
        label: 'browser/rallar-messages.ts',
        entry: 'packages/shared-web/browser/rallar-messages.ts',
        output: 'rallar-browser-messages.min.js',
        brotliBudgetKiB: budgetsKiB['browser/rallar-messages.ts']
    },
    {
        label: 'shared-web/mod.ts',
        entry: 'packages/shared-web/mod.ts',
        output: 'rallar-shared-web-mod.min.js'
    }
];

if (!existsSync(esbuildBin)) {
    throw new Error(`Missing esbuild binary at ${esbuildBin}`);
}

mkdirSync(outputDir, { recursive: true });

const results = entries.map((entry) => measureEntry(entry));

console.log('Rallar shared-web browser bundle sizes');
console.log('');
console.log('| Entry | Minified | Gzip | Brotli | Budget | Status | Output |');
console.log('|---|---:|---:|---:|---:|---|---|');
for (const result of results) {
    console.log(
        `| ${result.label} | ${formatKiB(result.minifiedBytes)} | ${formatKiB(result.gzipBytes)} | ${
            formatKiB(result.brotliBytes)
        } | ${formatBudget(result.brotliBudgetBytes)} | ${toBudgetStatus(result)} | ${result.outputPath} |`
    );
}
console.log('');
if (checkMode) {
    const failures = results.filter((result) => result.isOverBudget);
    if (failures.length > 0) {
        console.error(
            `Bundle budget check failed for ${failures.map((result) => result.label).join(', ')}.`
        );
        process.exitCode = 1;
    }
    else {
        console.log('Bundle budget check passed.');
    }
}
else {
    console.log('These are reporting-only measurements; run with --check to enforce budgets.');
}

function measureEntry(entry) {
    const outputPath = path.join(outputDir, entry.output);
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
            `--outfile=${outputPath}`
        ],
        {
            cwd: repoRoot,
            stdio: ['ignore', 'ignore', 'pipe']
        }
    );

    const bytes = readFileSync(outputPath);
    const brotliBytes = brotliCompressSync(bytes, {
        params: {
            [constants.BROTLI_PARAM_QUALITY]: 11
        }
    }).length;
    const brotliBudgetBytes = toBudgetBytes(entry.brotliBudgetKiB);
    return {
        label: entry.label,
        outputPath,
        minifiedBytes: bytes.length,
        gzipBytes: gzipSync(bytes, { level: 9 }).length,
        brotliBytes,
        brotliBudgetBytes,
        isOverBudget: brotliBudgetBytes !== undefined &&
            brotliBytes >= brotliBudgetBytes
    };
}

function formatKiB(bytes) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
}

function formatBudget(bytes) {
    return bytes === undefined ? '-' : `< ${formatKiB(bytes)}`;
}

function toBudgetStatus(result) {
    if (result.brotliBudgetBytes === undefined) {
        return '-';
    }

    return result.isOverBudget ? 'over' : 'ok';
}

function toBudgetBytes(kib) {
    return kib === undefined ? undefined : kib * 1024;
}
