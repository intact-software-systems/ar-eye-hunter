import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { decodeALInboundOrderingSnapshot } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';
import { AL_SESSION_TELLING_LEASE_MS } from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestBackendStores,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';
import { overrideAdmissionStore, STORAGES, T0, toGapNackNumbers, type AdmissionStoreOverrides } from './session-look-pages.ts';

const NAMESPACE = 'unreadable';
const TRACK_KEY = toALOrderingTrackKey(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }))!;
const RECORD_KEY = `${NAMESPACE}:ordering:${TRACK_KEY}`;

interface UnreadablePage {
    readonly page: InboundTestRuntime;
    readonly backend: InboundTestBackendStores['backend'];
    readonly heard: string[];
}

interface UnreadablePageInput {
    readonly storage: InboundTestStorage;
    /** Absent, the page opens stores of its own; else a second tab on these. */
    readonly tabOf?: UnreadablePage;
    readonly name?: string;
    readonly dbName?: string;
    readonly durability?: 'volatile';
    readonly orderingObserver?: CreateInboundTestRuntimeInput['orderingObserver'];
    readonly overrides?: AdmissionStoreOverrides;
    /** The sequences the page's app does not take: it witnesses them, delivering none. */
    readonly witnessedSeqs?: readonly number[];
    /** Called once each skip is heard, after it is recorded. */
    readonly onSkip?: () => void;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

function createUnreadablePage(input: UnreadablePageInput): UnreadablePage {
    const name = input.name ?? `unreadable-${input.storage}`;
    const opened = input.tabOf === undefined
        ? createInboundTestBackendStores({
            namespace: NAMESPACE,
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            ...(input.dbName === undefined ? {} : { dbName: input.dbName }),
            ...(input.durability === undefined ? {} : { durability: input.durability })
        })
        : { backend: input.tabOf.backend, stores: input.tabOf.page.stores };
    const heard: string[] = input.tabOf?.heard ?? [];
    const page = createInboundTestRuntime({
        stores: overrideAdmissionStore(opened.stores, input.overrides ?? {}),
        carrier: 'ws',
        effectWorkerId: name,
        random: () => 0,
        ...(input.orderingObserver === undefined ? {} : { orderingObserver: input.orderingObserver }),
        plan: (plan, msg) =>
            input.witnessedSeqs?.includes(msg.ordering?.seq ?? 0) === true
                ? { ...plan, localDelivery: { ...plan.localDelivery, enabled: false, deferred: false } }
                : plan,
        gateDispatch: async (msg) => {
            heard.push(String(msg.ordering!.seq!));
        },
        onResyncRequired: () => {
            heard.push('resync');
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
            input.onSkip?.();
        })
    });
    return { page, backend: opened.backend, heard };
}

function admit(page: InboundTestRuntime, seq: number, priorSeq: number): ReturnType<InboundTestRuntime['runtime']['admitIncomingMessage']> {
    return page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq, priorSeq, receipted: true }), INBOUND_TEST_SOURCE);
}

/** Every page's due work at each step to `atMs`, on one clock. */
async function runPagesUntil(pages: readonly InboundTestRuntime[], atMs: number): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += 500) {
        vi.setSystemTime(T0 + nowMs);
        for (const page of pages) {
            await runInboundWorkDueNow(page);
        }
    }
}

/** The controls each send carried to the sender, in order, as the sender hears its answers. */
function readControlKinds(page: InboundTestRuntime): readonly string[] {
    return page.controlSends.flat().map((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control === undefined ? 'undecoded' : `${control.type} ${JSON.stringify(control.payload)}`;
    });
}

/** Replaces a row of the track with a value no decoder reads. */
async function writeUnreadableRow(backend: UnreadablePage['backend'], key: string): Promise<void> {
    await backend.write(async (transaction) => {
        await transaction.set(key, { damaged: true }, T0 + RECORD_ROW_END_MS);
    });
}

async function runUntil(page: InboundTestRuntime, atMs: number, stepMs = 500): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        vi.setSystemTime(T0 + nowMs);
        await runInboundWorkDueNow(page);
    }
}

/** When the replaced record's row ends: the fixture's one-minute ordering-track TTL after the damage. */
const RECORD_ROW_END_MS = 60_000;

/** The fixture's ordering-track TTL. */
const ORDERING_TRACK_TTL_MS = 60_000;

/**
 * Replaces the record's value: a damaged one, or the record as a later version might store it, with a field this
 * version does not know. Its row ends `RECORD_ROW_END_MS` after `T0`.
 */
async function writeUnreadableRecord(backend: UnreadablePage['backend'], kind: UnreadableKind): Promise<void> {
    await backend.write(async (transaction) => {
        const stored = await transaction.read(RECORD_KEY, decodeALInboundOrderingSnapshot);
        const value = kind === 'damaged' ? { ...stored, lastContiguousSeq: 'not a sequence' } : { ...stored, version: 2 };
        await transaction.set(RECORD_KEY, value, T0 + RECORD_ROW_END_MS);
    });
}

type UnreadableKind = 'damaged' | 'unknown-version';

const CASES = STORAGES.flatMap((storage) => (['damaged', 'unknown-version'] as const).map((kind) => ({ storage, kind })));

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

/** The record's stored value as it is, read without decoding it. */
function readTrackRecord(backend: UnreadablePage['backend']): Promise<object | undefined> {
    return backend.readWithin((read) => read.read(RECORD_KEY, (value) => value as object));
}

/** 1 delivered; 3 and 4 held behind the gap at 2; then the record is made unreadable. */
async function holdThreeAndFourThenBreak(page: UnreadablePage, kind: UnreadableKind): Promise<void> {
    await admit(page.page, 1, 0);
    await runUntil(page.page, 0);
    await admit(page.page, 3, 2);
    await admit(page.page, 4, 3);
    await writeUnreadableRecord(page.backend, kind);
}

// The ruling of 2026-12-18, "Drop it and tell the app": a page that finds a conversation record it cannot read
// deletes it and the copies held under it, tells its app once that the conversation broke, and starts it fresh at the
// next copy.
describe('a session whose conversation record does not decode', () => {
    it.each(CASES)(
        'on $storage, $kind: drops it and its held copies at the next list, delivers none of them, and reports it once',
        async ({ storage, kind }) => {
            const page = createUnreadablePage({ storage });
            await holdThreeAndFourThenBreak(page, kind);

            await runUntil(page.page, 3_500);

            expect(page.heard).toEqual(['1']);
            expect(await readTrackRowKinds(page.backend)).toEqual(['delivered', 'ordering']);
            expect(readListedRowFailures(page.page)).toBe(1);
        }
    );

    it.each(CASES)(
        'on $storage, $kind: tells the app once that it broke, then delivers the next copy fresh, asking for nothing before it',
        async ({ storage, kind }) => {
            const page = createUnreadablePage({ storage });
            await holdThreeAndFourThenBreak(page, kind);
            await runUntil(page.page, 3_500);
            const asked = toGapNackNumbers(page.page, 'chat').length;

            await admit(page.page, 5, 4);
            await runUntil(page.page, 5_000);
            await admit(page.page, 6, 5);
            await runUntil(page.page, 5_500);

            expect(page.heard).toEqual(['1', 'conversation-broken 2-4', '5', '6']);
            expect(toGapNackNumbers(page.page, 'chat')).toHaveLength(asked);
        }
    );

    it.each(CASES)('on $storage, $kind: drops it at the arrival that finds it before any list, and admits that copy fresh', async ({ storage, kind }) => {
        const page = createUnreadablePage({ storage });
        await holdThreeAndFourThenBreak(page, kind);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 2_000);

        expect(page.heard).toEqual(['1', 'conversation-broken 2-4', '5']);
        expect(await readTrackRowKinds(page.backend)).not.toContain('buffered');
    });

    it.each(STORAGES)('on %s, tells the break from 1 when the page delivered nothing of the conversation', async (storage) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 2, 1);
        await writeUnreadableRecord(page.backend, 'damaged');
        await runUntil(page.page, 3_500);

        await admit(page.page, 4, 3);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['conversation-broken 1-3', '4']);
    });

    // The copy after the damage arrives before the page delivers 2 and 3, which 2's arrival released.
    it.each(STORAGES)('on %s, still delivers the copies released before the damage, and tells the break above them', async (storage) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 1, 0);
        await runUntil(page.page, 0);
        await admit(page.page, 3, 2);
        await admit(page.page, 2, 1);
        await writeUnreadableRecord(page.backend, 'damaged');

        await admit(page.page, 6, 5);
        await runUntil(page.page, 3_500);

        expect(page.heard).toEqual(['1', '2', '3', 'conversation-broken 4-5', '6']);
    });

    // The progress the drop deletes as unreadable is the one the released copies' deliveries complete: each is told
    // once as unfinished instead, and none is delivered.
    it.each(STORAGES)('on %s, tells the released copies unfinished when its delivery progress does not decode either', async (storage) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 1, 0);
        await runUntil(page.page, 0);
        await admit(page.page, 3, 2);
        await admit(page.page, 2, 1);
        await writeUnreadableRecord(page.backend, 'damaged');
        await writeUnreadableRow(page.backend, `${NAMESPACE}:delivered:${TRACK_KEY}`);
        await runUntil(page.page, 3_500);

        await admit(page.page, 5, 4);
        await admit(page.page, 1, 0);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', 'delivery-unfinished 2-2', 'delivery-unfinished 3-3', 'conversation-broken 4-4', '5']);
    });

    // A limit: a witnessed copy leaves the broken record as it is, and nothing extends it, so a stream the page only
    // witnesses past the record's end leaves the next copy a plain first contact: the break is never told, and the app
    // hears only that the conversation started at that copy.
    it.each(STORAGES)('on %s, tells no break after copies it only witnesses outlast the broken record', async (storage) => {
        const page = createUnreadablePage({ storage, witnessedSeqs: [5, 6, 7, 8, 9, 10] });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await runUntil(page.page, 3_500);

        for (const seq of [5, 6, 7, 8, 9, 10]) {
            await admit(page.page, seq, seq - 1);
            await runUntil(page.page, 3_500 + (seq - 4) * 10_000, 2_500);
        }
        await admit(page.page, 11, 10);
        await runUntil(page.page, 180_000, 2_500);

        expect(page.heard).toEqual(['1', 'started-here 1-10', '11']);
    });

    it.each(STORAGES)('on %s, is told once across two tabs on one store', async (storage) => {
        const first = createUnreadablePage({ storage, name: 'unreadable-first-tab' });
        const second = createUnreadablePage({ storage, name: 'unreadable-second-tab', tabOf: first });
        await holdThreeAndFourThenBreak(first, 'damaged');

        await admit(second.page, 5, 4);
        for (let atMs = 0; atMs <= 3_000; atMs += 500) {
            vi.setSystemTime(T0 + atMs);
            await runInboundWorkDueNow(first.page);
            await runInboundWorkDueNow(second.page);
        }

        expect(first.heard).toEqual(['1', 'conversation-broken 2-4', '5']);
    });

    it('is told again by the page reloaded after the tab that told it closed before it stored that it did', async () => {
        const dbName = `unreadable-reload-${crypto.randomUUID()}`;
        const closed = { first: false };
        const first = createUnreadablePage({
            storage: 'indexeddb',
            name: 'unreadable-reload-first',
            dbName,
            overrides: { commitConversationStep: async (commit, step) => closed.first ? 'conflict' : await commit(step) },
            onSkip: () => {
                closed.first = true;
            }
        });
        await holdThreeAndFourThenBreak(first, 'damaged');
        await runUntil(first.page, 2_000);
        await admit(first.page, 5, 4);
        await runUntil(first.page, 3_000);
        expect(first.heard).toEqual(['1', 'conversation-broken 2-4']);
        await first.page.runtime.dispose();

        const reloaded = createUnreadablePage({ storage: 'indexeddb', name: 'unreadable-reload-second', dbName });
        await reloaded.page.runtime.ready();
        await runUntil(reloaded.page, 3_000 + AL_SESSION_TELLING_LEASE_MS + 2_000);

        expect(reloaded.heard).toEqual(['conversation-broken 2-4', '5']);
    });

    it('on the volatile lane, drops it and tells the break before the next copy', async () => {
        const page = createUnreadablePage({ storage: 'memory', durability: 'volatile' });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await runUntil(page.page, 3_500);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', 'conversation-broken 2-4', '5']);
    });

    it.each(CASES)('on $storage, $kind: reads one whose row ended as no record, so the next copy is a first contact', async ({ storage, kind }) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 1, 0);
        await runUntil(page.page, 0);
        await writeUnreadableRecord(page.backend, kind);
        setTime(RECORD_ROW_END_MS + 1);

        await admit(page.page, 5, 4);
        await runUntil(page.page, RECORD_ROW_END_MS + 10_000, 500);

        expect(page.heard).toEqual(['1', 'started-here 1-4', '5']);
    });
});

describe('a session after it dropped a record it could not read', () => {
    it.each(STORAGES)('on %s, answers a copy at or below the broken position as the record it dropped would have', async (storage) => {
        const healthy = createUnreadablePage({ storage, name: 'unreadable-healthy' });
        const broken = createUnreadablePage({ storage, name: 'unreadable-broken' });
        for (const each of [healthy, broken]) {
            await admit(each.page, 1, 0);
            await admit(each.page, 3, 1);
        }
        await runPagesUntil([healthy.page, broken.page], 0);
        await writeUnreadableRecord(broken.backend, 'damaged');
        await runPagesUntil([healthy.page, broken.page], 3_500);
        const answered = [readControlKinds(healthy.page).length, readControlKinds(broken.page).length];

        const answers = [await admit(healthy.page, 2, 1), await admit(broken.page, 2, 1)];
        await runPagesUntil([healthy.page, broken.page], 5_000);
        expect(answers[1]).toEqual(answers[0]);
        expect(readControlKinds(broken.page).slice(answered[1])).toEqual(readControlKinds(healthy.page).slice(answered[0]));
        await admit(broken.page, 4, 3);
        await runPagesUntil([healthy.page, broken.page], 6_500);

        expect(healthy.heard).toEqual(['1', '3']);
        expect(broken.heard).toEqual(['1', '3', '4']);
    });

    it.each(STORAGES)('on %s, keeps its broken position past a copy it witnesses at or below it', async (storage) => {
        const page = createUnreadablePage({ storage, witnessedSeqs: [2] });
        await admit(page.page, 1, 0);
        await admit(page.page, 3, 1);
        await runUntil(page.page, 0);
        await writeUnreadableRecord(page.backend, 'damaged');
        await runUntil(page.page, 3_500);

        await admit(page.page, 2, 1);
        await runUntil(page.page, 5_000);
        await admit(page.page, 4, 3);
        await runUntil(page.page, 6_500);

        expect(page.heard).toEqual(['1', '3', '4']);
    });

    it.each(STORAGES)('on %s, tells what the drop deleted at the copy entered after one it witnesses', async (storage) => {
        const page = createUnreadablePage({ storage, witnessedSeqs: [5] });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await runUntil(page.page, 3_500);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 5_000);
        await admit(page.page, 6, 5);
        await runUntil(page.page, 6_500);

        expect(page.heard).toEqual(['1', 'conversation-broken 2-5', '6']);
    });

    it.each(CASES)(
        'on $storage, $kind: tells every copy it deleted after the gap fill that arrives first, and delivers no resend of them',
        async ({ storage, kind }) => {
            const page = createUnreadablePage({ storage });
            await holdThreeAndFourThenBreak(page, kind);
            await runUntil(page.page, 3_500);

            await admit(page.page, 2, 1);
            await runUntil(page.page, 5_000);
            expect(page.heard).toEqual(['1', '2', 'conversation-broken 3-4']);

            await admit(page.page, 3, 2);
            await admit(page.page, 4, 3);
            await admit(page.page, 5, 4);
            await runUntil(page.page, 6_500);

            expect(page.heard).toEqual(['1', '2', 'conversation-broken 3-4', '5']);
        }
    );

    it.each(STORAGES)('on %s, tells every copy it deleted after the gap fill that finds the record first', async (storage) => {
        const page = createUnreadablePage({ storage });
        await holdThreeAndFourThenBreak(page, 'damaged');

        await admit(page.page, 2, 1);
        await runUntil(page.page, 2_000);

        expect(page.heard).toEqual(['1', '2', 'conversation-broken 3-4']);
    });

    it.each(STORAGES)('on %s, stores no notice where nothing lies between the broken position and the next copy', async (storage) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 1, 0);
        await runUntil(page.page, 0);
        await writeUnreadableRecord(page.backend, 'damaged');
        await runUntil(page.page, 3_500);

        await admit(page.page, 2, 1);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', '2']);
        expect(await readTrackRecord(page.backend)).toMatchObject({ lastContiguousSeq: 2, notices: [] });
    });

    it.each(STORAGES)('on %s, ends the broken record one track TTL after the drop when no copy comes', async (storage) => {
        const page = createUnreadablePage({ storage });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await runUntil(page.page, 3_500);
        const record = await readTrackRecord(page.backend) as { readonly updatedAtMs: number; };

        setTime(record.updatedAtMs - T0 + ORDERING_TRACK_TTL_MS - 1);
        expect(await readTrackRowKinds(page.backend)).toContain('ordering');
        setTime(record.updatedAtMs - T0 + ORDERING_TRACK_TTL_MS);
        expect(await readTrackRowKinds(page.backend)).not.toContain('ordering');
    });

    it.each(STORAGES)('on %s, drops a held copy whose own slot does not decode either', async (storage) => {
        const page = createUnreadablePage({ storage });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await writeUnreadableRow(page.backend, `${NAMESPACE}:buffered:${TRACK_KEY}:4`);
        await runUntil(page.page, 3_500);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', 'conversation-broken 2-4', '5']);
        expect(await readTrackRowKinds(page.backend)).not.toContain('buffered');
    });

    // With its progress unreadable the page cannot know what it delivered: the break is told from 1, over the 1 it
    // delivered.
    it.each(STORAGES)('on %s, tells the break from 1 when its delivery progress does not decode either', async (storage) => {
        const page = createUnreadablePage({ storage });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await writeUnreadableRow(page.backend, `${NAMESPACE}:delivered:${TRACK_KEY}`);
        await runUntil(page.page, 3_500);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', 'conversation-broken 1-4', '5']);
    });

    it.each(STORAGES)('on %s, delivers the copies released before the damage while no list has dropped it yet', async (storage) => {
        const page = createUnreadablePage({ storage });
        await admit(page.page, 1, 0);
        await runUntil(page.page, 0);
        await admit(page.page, 3, 2);
        await admit(page.page, 2, 1);
        await writeUnreadableRecord(page.backend, 'damaged');

        await runUntil(page.page, 2_500);
        expect(page.heard).toEqual(['1', '2', '3']);
        await runUntil(page.page, 3_500);
        await admit(page.page, 6, 5);
        await runUntil(page.page, 5_000);

        expect(page.heard).toEqual(['1', '2', '3', 'conversation-broken 4-5', '6']);
    });

    it.each(STORAGES)('on %s, drops it at the next list when the drop at the list before lost its write', async (storage) => {
        const lost = { first: true };
        const page = createUnreadablePage({
            storage,
            overrides: {
                writeBrokenConversation: async (write, trackKey, nowMs) => {
                    if (lost.first) {
                        lost.first = false;
                        return 'conflict';
                    }
                    return await write(trackKey, nowMs);
                }
            }
        });
        await holdThreeAndFourThenBreak(page, 'damaged');
        await runUntil(page.page, 6_500);
        expect(lost.first).toBe(false);

        await admit(page.page, 5, 4);
        await runUntil(page.page, 8_000);

        expect(page.heard).toEqual(['1', 'conversation-broken 2-4', '5']);
        expect(readListedRowFailures(page.page)).toBe(2);
    });
});

describe('a session\'s broken record, as the store decodes it', () => {
    const position = { lastContiguousSeq: 2, bufferedSeqs: [], updatedAtMs: 0 };

    it('reads the position and how far the copies its drop deleted reached', () => {
        expect(decodeALInboundOrderingSnapshot({ ...position, broken: true, droppedThrough: 4 }))
            .toEqual({ ...position, broken: true, droppedThrough: 4 });
    });

    it.each([
        ['names no dropped copies', { ...position, broken: true }],
        ['dropped below its position', { ...position, broken: true, droppedThrough: 1 }],
        ['is no broken record, yet names dropped copies', { ...position, droppedThrough: 4 }]
    ])('refuses one that %s', (_name, value) => {
        expect(() => decodeALInboundOrderingSnapshot(value)).toThrow(TypeError);
    });
});

describe('the WS server\'s store, whose ordering row does not decode', () => {
    it.each(CASES)('on $storage, $kind: refuses each copy on that track past the row\'s end too', async ({ storage, kind }) => {
        const server = createUnreadablePage({ storage, orderingObserver: 'every-track' });
        await admit(server.page, 1, 0);
        await runUntil(server.page, 0);
        await writeUnreadableRecord(server.backend, kind);

        setTime(RECORD_ROW_END_MS + 1);
        await expect(admit(server.page, 2, 1)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(server.heard).toEqual(['1']);
    });

    it.each(STORAGES)('on %s, refuses a record a session\'s drop would leave, as one it cannot read', async (storage) => {
        const server = createUnreadablePage({ storage, orderingObserver: 'every-track' });
        await admit(server.page, 1, 0);
        await runUntil(server.page, 0);
        await server.backend.write(async (transaction) => {
            const stored = await transaction.read(RECORD_KEY, decodeALInboundOrderingSnapshot);
            const broken = { ...stored!, broken: true, droppedThrough: stored!.lastContiguousSeq };
            await transaction.set(RECORD_KEY, broken, T0 + RECORD_ROW_END_MS);
        });

        await expect(admit(server.page, 2, 1)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(server.heard).toEqual(['1']);
    });

    it.each(CASES)('on $storage, $kind: refuses its track read by key, past the row\'s end too', async ({ storage, kind }) => {
        const server = createUnreadablePage({ storage, orderingObserver: 'every-track' });
        await admit(server.page, 1, 0);
        await runUntil(server.page, 0);
        await writeUnreadableRecord(server.backend, kind);
        const read = (nowMs: number) =>
            server.page.stores.admissionStore.readOrderingTrack({
                trackKey: TRACK_KEY,
                orderingObserver: 'every-track',
                message: { senderId: INBOUND_TEST_SENDER_PEER_ID, msgId: 'chat-1' },
                nowMs
            });

        await expect(read(T0)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        setTime(RECORD_ROW_END_MS + 1);
        await expect(read(Date.now())).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each(STORAGES)('on %s, refuses the copy whose commit finds the row it read made unreadable', async (storage) => {
        const damage = { backend: undefined as UnreadablePage['backend'] | undefined };
        const server = createUnreadablePage({
            storage,
            orderingObserver: 'every-track',
            overrides: {
                commitBundle: async (commit, bundle) => {
                    if (damage.backend !== undefined) {
                        await writeUnreadableRecord(damage.backend, 'damaged');
                    }
                    return await commit(bundle);
                }
            }
        });
        await admit(server.page, 1, 0);
        await runUntil(server.page, 0);
        damage.backend = server.backend;

        await expect(admit(server.page, 2, 1)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(server.heard).toEqual(['1']);
    });

    it.each(STORAGES)('on %s, refuses each copy on that track and keeps the row as it is', async (storage) => {
        const server = createUnreadablePage({ storage, orderingObserver: 'every-track' });
        await admit(server.page, 1, 0);
        await runUntil(server.page, 0);
        await writeUnreadableRecord(server.backend, 'damaged');
        const unreadable = await readTrackRecord(server.backend);

        await expect(admit(server.page, 2, 1)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await runUntil(server.page, 3_500);

        await expect(admit(server.page, 3, 2)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(await readTrackRecord(server.backend)).toEqual(unreadable);
    });
});

function setTime(atMs: number): void {
    vi.setSystemTime(T0 + atMs);
}
