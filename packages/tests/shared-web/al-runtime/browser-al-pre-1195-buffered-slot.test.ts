import '../../setup-browser-indexeddb.ts';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { evictExpiredBrowserALRuntimeEntries } from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import { toBrowserALRuntimeDbName } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    toInboundTestAdmissionOutcomes,
    type InboundTestRuntime
} from '../../shared/alm/inbound-runtime-test-fixture.ts';

const SCOPE = defaultStateScope();
const START_MS = Date.parse('2026-01-01T00:00:00.000Z');
/** The fixture's message TTL: the slot of a copy whose delivery is held ends this long after it plus the claim lease. */
const MESSAGE_TTL_MS = 60_000;
/** Past a session's longest wait on a gap (7 to 10.5 s), so the look that gives the gap up is due. */
const PAST_GAP_WAIT_MS = 11_000;
/** Counting reports a store states on every write; they tell the app nothing about this slot. */
const COUNTING_STORAGE_EVENTS: ReadonlySet<ALStorageEvent['kind']> = new Set([
    'ordering-tracks',
    'delivered-markers',
    'conversations-listed'
]);

/** One `console.error` call as the work loop makes it: a message, the claim's key, the error. */
interface LoggedError {
    readonly message: string | undefined;
    readonly key: string | undefined;
    readonly error: Error | undefined;
}

interface BrowserSessionHearing {
    readonly storage: ALStorageEvent[];
    readonly resyncs: ALInboundResyncRequired[];
    readonly skips: ALInboundOrderingSkip[];
}

// A characterisation, not a fix: #1195 made a slot's `delivery` owner require `untilMs`, with no schema bump and no
// migration. This pins what a browser session does today with a slot a build before #1195 wrote; the question whether
// anything is needed is the maintainer's (#1221).
describe('characterisation: a buffered slot from before #1195 (no delivery.untilMs)', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('drops every copy on its track unheard until the expiry sweep deletes the slot, then tells its delivered message skipped', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(START_MS);
        const sessionId = `pre-1195-slot-${crypto.randomUUID()}`;
        const hearing: BrowserSessionHearing = { storage: [], resyncs: [], skips: [] };
        const diagnosticsPorts = toRallarDiagnosticsPorts({ storage: (event) => hearing.storage.push(event) });
        configureBrowserALRuntimeStores(sessionId, { scope: SCOPE, diagnosticsPorts });
        const stores = resolveBrowserSessionALInboundRuntimeStores(sessionId);
        const slotEndMs = await writeSlotBeforeTheFix(stores, toMessage(1));
        expect(slotEndMs - START_MS).toBe(MESSAGE_TTL_MS + AL_INBOUND_WORK_LEASE_MS);
        const logged: LoggedError[] = [];
        vi.spyOn(console, 'error').mockImplementation((message?: string, key?: string, error?: Error) => {
            logged.push({ message, key, error });
        });
        vi.spyOn(console, 'log').mockImplementation(() => {});

        const session = createInboundTestRuntime({
            carrier: 'ws',
            stores,
            effectWorkerId: 'al-inbound:after-1195',
            onResyncRequired: (resync) => hearing.resyncs.push(resync),
            onOrderingSkip: (skip) => hearing.skips.push(skip)
        });
        await session.runtime.ready();
        const storageHeardBefore = hearing.storage.length;
        await runInboundWorkDueNow(session);

        // The slot's own message reaches the app, and its delivery then ends on the slot: one error, nothing else.
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1']);
        const corruptRecordLogged = [{
            message: 'ALM work ended on a corrupt record',
            key: expect.stringContaining('dispatch%3Asender%3Am-1'),
            error: expect.any(ALAdmissionCorruptionError)
        }];
        expect(logged).toEqual(corruptRecordLogged);

        // Every later copy on the track throws out of the admission to the carrier: stored nowhere, stated nowhere.
        const [second, third] = [toMessage(2), toMessage(3)];
        for (const msg of [second, third]) {
            await expect(admit(session, msg)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
            expect(toInboundTestAdmissionOutcomes(session.diagnostics, msg)).toEqual([]);
        }
        // The slot's end passing is not enough: the slot is decoded before its expiry is applied.
        vi.setSystemTime(slotEndMs + 1);
        await expect(admit(session, third)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await runInboundWorkDueNow(session);
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1']);
        expect(logged).toEqual(corruptRecordLogged);
        expect(hearing).toMatchObject({ resyncs: [], skips: [] });

        // The browser's expiry sweep deletes the slot without decoding it, and the track admits again.
        await evictExpiredBrowserALRuntimeEntries({ currentScope: SCOPE, storage: diagnosticsPorts.storage });
        const fourth = toMessage(4);
        expect((await admit(session, fourth)).right?.kind).toBe('admitted');
        vi.setSystemTime(Date.now() + PAST_GAP_WAIT_MS);
        await runInboundWorkDueNow(session);

        // The app is first told anything here: 1, which it was handed, as expired; 2 and 3, which were dropped, as given up.
        expect(session.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['m-1', 'm-4']);
        expect(hearing.skips.map(({ fromSeq, throughSeq, reason }) => ({ fromSeq, throughSeq, reason }))).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'held-message-expired' },
            { fromSeq: 2, throughSeq: 3, reason: 'gave-up' }
        ]);
        expect(hearing.resyncs).toEqual([]);
        expect(hearing.storage.slice(storageHeardBefore).filter((event) => !COUNTING_STORAGE_EVENTS.has(event.kind))).toEqual([]);
        expect(logged).toEqual(corruptRecordLogged);
    });
});

/**
 * A build before #1195 left `msg` in-order with its delivery unfinished, as a page closed while its app held the copy:
 * its slot names the delivery row by `effectId` alone. Answers the slot's end, which the row keeps as its expiry.
 */
async function writeSlotBeforeTheFix(stores: ALInboundRuntimeStores, msg: ALMessage): Promise<number> {
    const previousPage = createInboundTestRuntime({
        carrier: 'ws',
        stores,
        effectWorkerId: 'al-inbound:before-1195',
        canDispatchMessage: () => false
    });
    expect((await admit(previousPage, msg)).right?.kind).toBe('admitted');
    previousPage.runtime.dispose();
    const { namespace } = stores.admissionStore;
    const { backend } = createInboundTestBackendStores({
        namespace,
        storage: 'indexeddb',
        dbName: toBrowserALRuntimeDbName(SCOPE),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const [slot] = await backend.list(`${namespace}:buffered:`, decodeSlotWithOwner);
    const { untilMs, ...ownerBeforeTheFix } = slot!.value.delivery;
    await backend.write(async (transaction) => {
        await transaction.set(slot!.key, { ...slot!.value.fields, delivery: ownerBeforeTheFix }, untilMs);
    });
    return untilMs;
}

interface StoredSlotWithOwner {
    readonly fields: object;
    readonly delivery: { readonly effectId: string; readonly untilMs: number; };
}

/** The slot this build wrote, read only as far as its owner; the store's own decoder is what the case is about. */
function decodeSlotWithOwner(value: unknown): StoredSlotWithOwner {
    if (typeof value !== 'object' || value === null || !('delivery' in value)) {
        throw new TypeError('The slot names no delivery owner');
    }
    const { delivery } = value;
    if (
        typeof delivery !== 'object' || delivery === null || !('effectId' in delivery) || !('untilMs' in delivery) ||
        typeof delivery.effectId !== 'string' || typeof delivery.untilMs !== 'number'
    ) {
        throw new TypeError('The slot\'s delivery owner is not this build\'s');
    }
    return { fields: value, delivery: { effectId: delivery.effectId, untilMs: delivery.untilMs } };
}

async function admit(session: InboundTestRuntime, msg: ALMessage) {
    return await session.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
}

function toMessage(seq: number): ALMessage {
    return createInboundTestMessage({ msgId: `m-${seq}`, seq });
}
