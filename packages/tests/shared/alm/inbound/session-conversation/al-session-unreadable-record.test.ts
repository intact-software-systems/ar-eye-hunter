import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestBackendStores,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

const NAMESPACE = 'unreadable';
const TRACK_KEY = toALOrderingTrackKey(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }))!;
const RECORD_KEY = `${NAMESPACE}:ordering:${TRACK_KEY}`;

interface UnreadablePage {
    readonly page: InboundTestRuntime;
    readonly backend: InboundTestBackendStores['backend'];
    readonly heard: string[];
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

function createUnreadablePage(storage: (typeof STORAGES)[number]): UnreadablePage {
    const { backend, stores } = createInboundTestBackendStores({
        namespace: NAMESPACE,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const heard: string[] = [];
    const page = createInboundTestRuntime({
        stores,
        carrier: 'ws',
        effectWorkerId: `unreadable-${storage}`,
        random: () => 0,
        gateDispatch: async (msg) => {
            heard.push(String(msg.ordering!.seq!));
        },
        onResyncRequired: () => {
            heard.push('resync');
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
    return { page, backend, heard };
}

async function admit(page: InboundTestRuntime, seq: number, priorSeq: number): Promise<void> {
    await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq, priorSeq }), INBOUND_TEST_SOURCE);
}

async function runUntil(page: InboundTestRuntime, atMs: number, stepMs = 250): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        vi.setSystemTime(T0 + nowMs);
        await runInboundWorkDueNow(page);
    }
}

/** When the replaced record's row ends: the fixture's one-minute ordering-track TTL after the damage. */
const RECORD_ROW_END_MS = 60_000;

/**
 * Replaces the record's value: a damaged one, or the record as a later version might store it, with a field this
 * version does not know. Its row ends `RECORD_ROW_END_MS` after `T0`.
 */
async function writeUnreadableRecord(backend: UnreadablePage['backend'], kind: UnreadableKind): Promise<void> {
    await backend.write(async (transaction) => {
        const stored = await transaction.read(RECORD_KEY, (value) => value as Record<string, unknown>);
        const value = kind === 'damaged' ? { ...stored, lastContiguousSeq: 'not a sequence' } : { ...stored, version: 2 };
        await transaction.set(RECORD_KEY, value, T0 + RECORD_ROW_END_MS);
    });
}

type UnreadableKind = 'damaged' | 'unknown-version';

const CASES = STORAGES.flatMap((storage) => (['damaged', 'unknown-version'] as const).map((kind) => ({ storage, kind })));
const MEMORY_CASES = CASES.filter((each) => each.storage === 'memory');
const INDEXEDDB_CASES = CASES.filter((each) => each.storage === 'indexeddb');

/** The kinds of the admission rows the track still holds: its record, slots, progress. */
async function readTrackRowKinds(backend: UnreadablePage['backend']): Promise<readonly string[]> {
    const keys = await backend.readWithin((read) => read.list(`${NAMESPACE}:`, (_value, key) => key));
    return [
        ...new Set(
            keys.filter((row) => row.key.includes(TRACK_KEY)).map((row) => row.key.slice(NAMESPACE.length + 1).split(':')[0]!)
        )
    ].sort();
}

function readListedRowFailures(page: InboundTestRuntime): number {
    return page.diagnostics.filter((event) => event.kind === 'session-look-failed' && event.stage === 'listed-row').length;
}

// Today's behaviour, before the ruling of 2026-12-18 ("Drop it and tell the app"): a conversation whose record does not
// decode is stuck until the record's row ends, and then starts over as if the page had never heard of it.
describe('a session whose conversation record does not decode', () => {
    it.each(CASES)('on $storage, $kind: delivers none of its held copies, tells nothing, refuses each new copy', async ({ storage, kind }) => {
        const { page, backend, heard } = createUnreadablePage(storage);
        await admit(page, 1, 0);
        await runUntil(page, 0);
        await admit(page, 3, 2);
        await admit(page, 4, 3);
        expect(heard).toEqual(['1']);
        await writeUnreadableRecord(backend, kind);

        await runUntil(page, 10_000);

        expect(heard).toEqual(['1']);
        expect(readListedRowFailures(page)).toBeGreaterThanOrEqual(3);
        await expect(admit(page, 5, 4)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(admit(page, 2, 1)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(heard).toEqual(['1']);
        expect(await readTrackRowKinds(backend)).toEqual(['buffered', 'delivered', 'ordering']);
    });

    it.each(CASES)('on $storage, $kind: still delivers the copies released before the damage', async ({ storage, kind }) => {
        const { page, backend, heard } = createUnreadablePage(storage);
        await admit(page, 1, 0);
        await runUntil(page, 0);
        await admit(page, 3, 2);
        await admit(page, 2, 1);
        expect(heard).toEqual(['1']);
        await writeUnreadableRecord(backend, kind);

        await runUntil(page, 10_000);

        expect(heard).toEqual(['1', '2', '3']);
        await expect(admit(page, 4, 3)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    // The memory backend checks a row's end before it decodes the row; IndexedDB decodes first
    // (`decodeIndexedDbAdmissionValue`), so there the ended row still refuses, and nothing ever deletes it.
    it.each(MEMORY_CASES)('on memory, $kind: once the record\'s row ends, enters the next copy as a first contact', async ({ kind }) => {
        const { page, backend, heard } = createUnreadablePage('memory');
        await admit(page, 1, 0);
        await runUntil(page, 0);
        await admit(page, 3, 2);
        await writeUnreadableRecord(backend, kind);
        setTime(RECORD_ROW_END_MS + 1);

        await admit(page, 5, 4);
        await runUntil(page, RECORD_ROW_END_MS + 60_000, 1_000);

        expect(heard).toEqual(['1', 'started-here 1-4', '5']);
    });

    it.each(INDEXEDDB_CASES)('on indexeddb, $kind: still refuses the next copy once the record\'s row ended', async ({ kind }) => {
        const { page, backend, heard } = createUnreadablePage('indexeddb');
        await admit(page, 1, 0);
        await runUntil(page, 0);
        await admit(page, 3, 2);
        await writeUnreadableRecord(backend, kind);
        setTime(RECORD_ROW_END_MS + 1);

        await expect(admit(page, 5, 4)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        setTime(10 * RECORD_ROW_END_MS);
        await expect(admit(page, 6, 5)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(heard).toEqual(['1']);
    });
});

function setTime(atMs: number): void {
    vi.setSystemTime(T0 + atMs);
}
