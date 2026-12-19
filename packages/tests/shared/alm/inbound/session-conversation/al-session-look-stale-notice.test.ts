import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALAdmissionReadSession } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import { createInboundTestBackendStores, INBOUND_TEST_SOURCE, type InboundTestStorage } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { deliveredSeqs, ENGINE_TEST_TIMEOUT_MS, runEngineUntilDelivered, startPage, STORAGES, T0 } from './session-look-pages.ts';

/** When the page's app first takes 1: the gap at 2 waits for it past its give-up. */
const DISPATCHES_ONE_AT_MS = 12_000;

/** A backend whose next read that lists ordering records answers only once `release` is called. */
interface HeldListBackend {
    readonly backend: ALAdmissionWorkBackend;
    hold(): void;
    release(): void;
}

// The admission of 1 opens the track, so the store's cap pass after it lists every ordering record; held there, 1's
// commit is told to the lane only after 3's, whose record holds the gap at 2. The older record must not replace the
// newer one's look: the gap is asked for again, given up once the app takes 1, and 3 delivered.
describe('a lane told of an older record after a newer one of its conversation', { timeout: ENGINE_TEST_TIMEOUT_MS }, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });

    it.each(STORAGES)('on %s, keeps the newer record\'s gap: asks again and delivers 1 and 3', async (storage) => {
        const held = createHeldListBackend(storage, `stale-notice-${storage}`);
        const page = await startPage({
            name: `stale-notice-${storage}`,
            storage,
            stores: createInboundTestBackendStores({
                namespace: `stale-notice-${storage}`,
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                backend: held.backend,
                maxOrderingTracks: 256
            }).stores,
            canDispatchMessage: (msg) => msg.ordering?.seq !== 1 || Date.now() - T0 >= DISPATCHES_ONE_AT_MS
        });
        held.hold();
        const first = page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        await vi.advanceTimersByTimeAsync(0);
        await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', seq: 3, priorSeq: 2 }), INBOUND_TEST_SOURCE);
        held.release();
        await first;

        const run = await runEngineUntilDelivered(page, 20_000);

        expect(run.asks.length).toBeGreaterThanOrEqual(3);
        expect(deliveredSeqs(page)).toEqual([1, 3]);
    });
});

function createHeldListBackend(storage: InboundTestStorage, namespace: string): HeldListBackend {
    const { backend } = createInboundTestBackendStores({
        namespace,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const gate = { holding: false, released: Promise.withResolvers<void>() };
    const readWithin = async <T>(read: (session: ALAdmissionReadSession) => Promise<T>): Promise<T> => {
        let listedOrdering = false;
        const value = await backend.readWithin(async (readSession) =>
            await read(withMember(readSession, 'list', async (prefix, decode) => {
                listedOrdering ||= prefix.endsWith(':ordering:');
                return await readSession.list(prefix, decode);
            }))
        );
        if (listedOrdering && gate.holding) {
            gate.holding = false;
            await gate.released.promise;
        }
        return value;
    };
    const heldBackend = withMember(backend, 'readWithin', readWithin);
    return {
        backend: heldBackend,
        hold: () => {
            gate.holding = true;
        },
        release: () => gate.released.resolve()
    };
}

/** `target` answering `key` with `member`, and every other member as itself. */
function withMember<T extends object, K extends keyof T>(target: T, key: K, member: T[K]): T {
    return new Proxy(target, {
        get(held, name) {
            if (name === key) {
                return member;
            }
            const own = Reflect.get(held, name, held);
            return typeof own === 'function' ? own.bind(held) : own;
        }
    });
}
