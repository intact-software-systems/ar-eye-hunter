import '../../../setup-browser-indexeddb.ts';

import { Temporal } from '@js-temporal/polyfill';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { createTestALInboundWorkPort } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundAdmittedDelivery } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toALInboundPendingAdmissionId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import {
    AL_INBOUND_WORK_LEASE_MS,
    computeALInboundWorkEntry,
    decodeALInboundWorkEntry,
    toALInboundWorkKey,
    type ALPersistedInboundEffect
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { ALInboundRotationPage } from '@shared/alm/inbound/lane/al-inbound-rotation-page.ts';
import {
    AL_INBOUND_WORK_PAGE_SIZE,
    computeALInboundClaimOrder,
    createALInboundWorkSelector,
    type ALInboundWorkSelector
} from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import {
    AL_WORK_PROBE_EVERY_ROUND,
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkLoop,
    type ALWorkBatchDiagnostics,
    type ALWorkReadinessProbeDiagnostics
} from '@shared/alm/work/al-work-loop.ts';
import type { ALWorkClaim, ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { resolveALWorkEntryDueAtMs } from '@shared/alm/work/read-al-work-ready-at.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST } from '@shared/queuebox/resource-inbox/resource-inbox-claim-order.ts';
import {
    EntityStatus,
    toKeyAsString,
    type ResourceEntry,
    type ResourceEntryKeyString
} from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import type { ALInboundAdmissionStore, ALInboundDurableEffect } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { createPSqlAdmissionTestStorage } from '../../../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import { createManualTimers } from '../../resilience/manual-timers.ts';
import { createInboundTestDispatch, readInboundTestDispatchEffect } from '../create-inbound-test-dispatch.ts';
import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestAdmission,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';

const NOW_MS = 1_800_000_000_000;
/** For a selector whose completed rotations the test does not read. */
const IGNORE_ROTATIONS = (): void => {};
/** A full page of rows, so a batch that reads its own page size reads every one of them. */
const DISPATCH_PAGE_ROWS = AL_INBOUND_WORK_PAGE_SIZE;
// One distinct step per half the selection times, so a field reporting the other is visible on sight.
const PAGE_READ_MS = 9;
const RESERVATION_MS = 4;
/** How long the row had already been due when the page holding it was read. */
const DUE_SINCE_MS = 250;
/** The rotation walks NEW and RETRY before it scans RESERVED, so a row there is three rounds away. */
const SCAN_STATUS_COUNT = 3;
/** Rounds a drain needs at worst: the rotation walks three statuses before it scans NEW again. */
const ROTATION_ROUND_LIMIT = 16;
/** Rows that are not due yet: with a commit's own row they fill three NEW pages. */
const WAITING_NEW_ROWS = 40;

beforeEach(() =>
    onTestFinished(() => {
        vi.restoreAllMocks();
    })
);

describe('ALInboundWorkSelector readiness', () => {
    it('advertises no readiness from a batch that claimed nothing', async () => {
        const fixture = createSelectorFixture();

        // Two full NEW -> RETRY -> RESERVED rotations: an unfinished scan is due to the probe alone,
        // so no batch of it may hand the engine a time that puts the next batch on the same tick.
        for (let batch = 0; batch < 6; batch += 1) {
            const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
            expect(selection.claims).toEqual([]);
            expect(selection.nextReadyAtMs).toBeUndefined();
        }
    });

    it('reports the page it can claim as ready now', async () => {
        const fixture = createSelectorFixture();
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace));

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);

        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        expect(selection.claims).toHaveLength(1);
        expect(selection.nextReadyAtMs).toBe(NOW_MS);
    });

    it('drops the page a probe cached when a commit asks for a head read', async () => {
        const fixture = createSelectorFixture();
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'probed'));

        // The probe caches the NEW page that holds `probed`.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);

        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'committed'));
        fixture.selector.requestHeadRead();

        // The cached page never saw `committed`: claiming both shows the batch read NEW again.
        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        expect(selection.claims).toHaveLength(2);
    });

    it('judges the page it can claim ready although the clock moves on between the work loop and the probe', async () => {
        const clock = createAdvancingClock();
        const fixture = createSelectorFixture(clock);
        const engine = new InboxOutboxEngine();
        const probes: ALWorkReadinessProbeDiagnostics[] = [];
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'advancing-clock-worker',
            port: fixture.port,
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: clock.nowMs },
            pageSize: AL_INBOUND_WORK_PAGE_SIZE,
            readinessMemoryMs: AL_WORK_PROBE_EVERY_ROUND,
            readNextReadyAtMs: fixture.selector.readNextReadyAtMs,
            selectReady: fixture.selector.selectReady,
            claimSuccessor: undefined,
            runClaim: async () => ({ status: 'completed' }),
            diagnostics: (event) => {
                if (event.kind === 'readiness-probe') {
                    probes.push(event);
                }
            }
        });
        try {
            await workLoop.ready();
            await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace));
            // As a commit announces its row, so the probe reads the head of NEW the bootstrap batch moved past.
            fixture.selector.requestHeadRead();
            const roundReadAtMs = clock.readStoreMs();

            expect(await engine.runOnce()).toBe(true);
            expect(probes.map((probe) => probe.readyAtMs)).toEqual([roundReadAtMs]);
        }
        finally {
            await workLoop.dispose();
        }
    });
});

describe('ALInboundWorkSelector probe walk', () => {
    it('walks an idle rotation back to the head of NEW in one probe, and answers no work', async () => {
        const fixture = createSelectorFixture();
        const scanned = recordScannedStatuses(fixture.port);

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBeUndefined();
        expect(scanned).toEqual([EntityStatus.NEW, EntityStatus.RETRY, EntityStatus.RESERVED]);
        expect(fixture.rotations).toHaveLength(1);

        // Every probe walks the whole rotation again: no batch ran, and none is owed.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBeUndefined();
        expect(scanned).toHaveLength(2 * SCAN_STATUS_COUNT);
        expect(fixture.rotations).toHaveLength(2);
    });

    it('answers the earliest readiness the walk scanned once the rotation wraps', async () => {
        const fixture = createSelectorFixture();
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS + 30_000, 'later'));

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS + 30_000);
    });

    it('stops at the page it can claim, and the next probe continues after it', async () => {
        const fixture = createSelectorFixture();
        await fixture.port.retainIfAbsent(createRetryEntry(fixture.namespace, 'retry-row'));
        const scanned = recordScannedStatuses(fixture.port);

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        expect((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims).toHaveLength(1);
        // The only row left is the one the batch reserved, due again when its lease runs out.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS + AL_INBOUND_WORK_LEASE_MS);

        // The batch claimed from the page the probe held. The second probe began at RESERVED, so it
        // finished that rotation and then walked one whole rotation from the head of NEW.
        expect(scanned).toEqual([
            EntityStatus.NEW,
            EntityStatus.RETRY,
            EntityStatus.RESERVED,
            EntityStatus.NEW,
            EntityStatus.RETRY,
            EntityStatus.RESERVED
        ]);
        expect(fixture.rotations).toHaveLength(2);
    });

    it('reads the rotation again from the head of NEW when it starts mid-way, before it answers', async () => {
        const fixture = createSelectorFixture();
        // An empty NEW page moves the rotation on to RETRY; a row then turns up in NEW that no commit announced.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'behind'));
        const scanned = recordScannedStatuses(fixture.port);

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        expect(scanned).toEqual([EntityStatus.RETRY, EntityStatus.RESERVED, EntityStatus.NEW]);
        expect((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims).toHaveLength(1);
    });

    it('walks on past a commit\'s head read and ends at the wrap of a rotation it read from the head', async () => {
        const fixture = createSelectorFixture();
        // An empty NEW page moves the rotation on to RETRY.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        fixture.selector.requestHeadRead();
        const scanned = recordScannedStatuses(fixture.port);

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBeUndefined();

        // The head read stored no position, so RETRY and RESERVED still ran before the first wrap; the
        // walk then read one whole rotation from the head of NEW.
        expect(scanned).toEqual([
            EntityStatus.NEW,
            EntityStatus.RETRY,
            EntityStatus.RESERVED,
            EntityStatus.NEW,
            EntityStatus.RETRY,
            EntityStatus.RESERVED
        ]);
        expect(fixture.rotations).toHaveLength(2);
    });

    it('answers the readiness of a commit\'s head read it passed', async () => {
        const fixture = createSelectorFixture();
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        // A commit writes a row that is not due yet behind the rotation's position.
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS + 30_000, 'not-yet'));
        fixture.selector.requestHeadRead();

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS + 30_000);
    });

    it('answers only what its head read itself scanned, not the readiness the position carried', async () => {
        const fixture = createSelectorFixture();
        const later = createPendingAdmissionEntry(fixture.namespace, NOW_MS + 30_000, 'gone-later');
        await fixture.port.retainIfAbsent(later);
        // The NEW page read past `gone-later`, so the position rests at RETRY carrying its readiness.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        // The row leaves the queue, and a commit asks for a head read that finds nothing.
        await fixture.workQueue.removeItem(later.key);
        fixture.selector.requestHeadRead();

        // The walk's own whole rotation saw no row, so it answers no work.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBeUndefined();
    });

    it('serves a head read the wrapping read turned due, in the same walk', async () => {
        const fixture = createSelectorFixture();
        // NEW and RETRY are empty: the rotation stands at RESERVED, its last page.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        // A commit's batch runs its head read; the next commit then waits for the next rotation read.
        fixture.selector.requestHeadRead();
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'deferred-commit'));
        fixture.selector.requestHeadRead();
        expect(fixture.selector.isHeadReadPending()).toBe(false);
        const scanned = recordScannedStatuses(fixture.port);

        // The RESERVED read wraps and turns that head read due; the walk's next read, at the head of NEW, serves it.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        expect(scanned).toEqual([EntityStatus.RESERVED, EntityStatus.NEW]);
        expect(fixture.selector.isHeadReadPending()).toBe(false);
        expect((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims).toHaveLength(1);
    });

    it('reads one rotation\'s pages and one eligibility per held row on an idle pass over a held backlog', async () => {
        const heldRows = 40;
        const fixture = await createDispatchPageFixture(heldRows);
        const eligibilityReads: string[] = [];
        vi.spyOn(fixture.delivery, 'readReadiness').mockImplementation(async (effect) => {
            eligibilityReads.push(effect.effectId);
            return { ready: false, observed: undefined };
        });
        const scanned = recordScannedStatuses(fixture.port);
        // The first pass leaves the rotation at the head of NEW, where every idle pass after it starts.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, Date.now())).toBeUndefined();
        scanned.length = 0;
        eligibilityReads.length = 0;

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, Date.now())).toBeUndefined();

        expect(scanned).toEqual([
            ...Array<EntityStatus>(Math.ceil(heldRows / AL_INBOUND_WORK_PAGE_SIZE)).fill(EntityStatus.NEW),
            EntityStatus.RETRY,
            EntityStatus.RESERVED
        ]);
        expect(eligibilityReads, 'one eligibility read per held row').toHaveLength(heldRows);
        expect(new Set(eligibilityReads).size).toBe(heldRows);
    });

    it('ends its walk as due when a commit drops the page it reads, though commits keep landing', async () => {
        const fixture = createSelectorFixture();
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        const scanned: EntityStatus[] = [];
        // A commit lands inside every page read the probe makes, as under a steady stream of admissions.
        const readPage = fixture.port.readPage.bind(fixture.port);
        vi.spyOn(fixture.port, 'readPage').mockImplementation(async (input) => {
            scanned.push(input.status);
            if (scanned.length > ROTATION_ROUND_LIMIT) {
                throw new Error('The probe kept reading while every read was dropped');
            }
            const page = await readPage(input);
            fixture.selector.requestHeadRead();
            return page;
        });

        // The commit owes a head read, and the batch it starts runs it: the probe stops at the first drop.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        expect(scanned).toEqual([EntityStatus.RETRY]);
    });

    it('stores a position once when a batch and a probe read it together', async () => {
        const fixture = createSelectorFixture();
        // NEW and RETRY are empty: the rotation stands at RESERVED, its last page.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        // A commit's batch reads RESERVED and the engine's probe reads it again before either returns.
        const batch = fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        const probe = fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS);
        await Promise.all([batch, probe]);

        expect(fixture.rotations).toHaveLength(1);
    });
});

describe('ALInboundWorkSelector completed rotations', () => {
    it('reports one rotation by its own page reads, across the probe a claimable page interrupted', async () => {
        const fixture = createTimedSelectorFixture();
        await fixture.port.retainIfAbsent(createRetryEntry(fixture.namespace, 'retry-row'));
        const idleGapMs = 100;

        // NEW, then RETRY, which holds the row: one page read each.
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        expect(fixture.rotations).toEqual([]);
        // The batch reserves from the held page, the engine idles, and the next probe reads RESERVED and wraps.
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        fixture.advance(idleGapMs);
        await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS);

        // The reservation and the idle gap between the probes are no part of the rotation's own reads.
        expect(fixture.rotations[0]).toEqual({
            startedAtMs: NOW_MS,
            completedAtMs: NOW_MS + 3 * PAGE_READ_MS + RESERVATION_MS + idleGapMs,
            readDurationMs: 3 * PAGE_READ_MS,
            deferred: []
        });
    });

    it('names the due rows a rotation held back, oldest first, at most one page of them', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        vi.setSystemTime(NOW_MS);
        const heldRows = AL_INBOUND_WORK_PAGE_SIZE + 4;
        // Each row is committed a millisecond after the one whose key sorts after it, so key order is not due order.
        const fixture = await createDispatchPageFixture(heldRows, (row) => {
            vi.setSystemTime(NOW_MS + row);
            return `held-${String(heldRows - row).padStart(2, '0')}`;
        });
        vi.spyOn(fixture.delivery, 'readReadiness').mockResolvedValue({ ready: false, observed: undefined });
        const rotations: ALInboundRotationPage.CompletedRotation[] = [];
        const selector = createALInboundWorkSelector({
            delivery: fixture.delivery,
            admissionStore: fixture.admissionStore,
            orderingObserver: 'addressed',
            namespace: fixture.namespace,
            nowMs: Date.now,
            lane: 'durable',
            onRotationCompleted: (rotation) => rotations.push(rotation)
        });

        expect(await selector.readNextReadyAtMs(fixture.port, Date.now())).toBeUndefined();

        const oldestFirst = fixture.effects
            .map((effect) => ({ effectId: effect.effectId, dueAtMs: resolveALWorkEntryDueAtMs(effect.entry) }))
            .sort((left, right) => left.dueAtMs - right.dueAtMs);
        expect(new Set(oldestFirst.map((held) => held.dueAtMs)).size, 'every row has its own due time').toBe(heldRows);
        expect(rotations.map((rotation) => rotation.deferred)).toEqual([oldestFirst.slice(0, AL_INBOUND_WORK_PAGE_SIZE)]);
    });
});

describe('ALInboundWorkSelector head read', () => {
    it('reads the head of NEW for a commit and resumes the rotation where it stood', async () => {
        // The order of page reads is the contract here: a head read reads NEW and stores no position, so
        // the rotation read after it continues at RETRY. No other boundary exposes the rotation position.
        const fixture = createSelectorFixture();
        const scanned = recordScannedStatuses(fixture.port);
        // An empty NEW page moves the rotation on to RETRY.
        expect((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims).toEqual([]);

        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace));
        fixture.selector.requestHeadRead();
        expect((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims).toHaveLength(1);
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        expect(scanned).toEqual([EntityStatus.NEW, EntityStatus.NEW, EntityStatus.RETRY]);
    });

    it('hands the head read a probe took to the batch that follows it', async () => {
        const fixture = createSelectorFixture();
        await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace));
        fixture.selector.requestHeadRead();

        expect(await fixture.selector.readNextReadyAtMs(fixture.port, NOW_MS)).toBe(NOW_MS);
        // A due row written after the probe, with no commit asking for a head read: a batch that read
        // NEW again would claim it too, so claiming only the probe's row shows the batch took its page.
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'after-probe'));
        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        expect(selection.claims).toHaveLength(1);
        expect(fixture.selector.isHeadReadPending()).toBe(false);
    });

    it('runs at most one head read between two rotation reads', async () => {
        // The order of page reads is the contract here: under back-to-back commits, head reads (NEW) and
        // rotation reads (NEW, RETRY, RESERVED) alternate. No other boundary exposes which read ran.
        const fixture = createSelectorFixture();
        const scanned = recordScannedStatuses(fixture.port);

        await readClaimsWhileCommitting(fixture, ['commit-1', 'commit-2', 'commit-3', 'commit-4', 'commit-5']);

        // The first read is the rotation's own start, which is already the head of NEW.
        expect(scanned).toEqual([
            EntityStatus.NEW,
            EntityStatus.NEW,
            EntityStatus.RETRY,
            EntityStatus.NEW,
            EntityStatus.RESERVED
        ]);
    });

    it('claims a due RETRY row and an expired RESERVED row within a bounded number of batches while commits keep arriving', async () => {
        const fixture = createSelectorFixture();
        await retainEntries(fixture.port, [
            ...createWaitingEntries(fixture.namespace, WAITING_NEW_ROWS),
            createRetryEntry(fixture.namespace, 'retry-row'),
            createExpiredReservationEntry(fixture.namespace, 'reserved-row')
        ]);

        const claimedAtBatch = await readClaimsWhileCommitting(fixture, [
            'commit-1',
            'commit-2',
            'commit-3',
            'commit-4',
            'commit-5',
            'commit-6',
            'commit-7',
            'commit-8',
            'commit-9',
            'commit-10'
        ]);

        // Rewinding to NEW page 1 on every commit would never reach RETRY or RESERVED. Here head reads
        // and rotation reads alternate, every commit is taken in its own batch or the next one, and
        // the rotation walks three NEW pages, then RETRY and RESERVED, in the batches between.
        expect(Object.fromEntries(claimedAtBatch)).toEqual({
            'commit-1': 1,
            'commit-2': 2,
            'commit-3': 4,
            'commit-4': 4,
            'commit-5': 6,
            'commit-6': 6,
            'retry-row': 7,
            'commit-7': 8,
            'commit-8': 8,
            'reserved-row': 9,
            'commit-9': 10,
            'commit-10': 10
        });
    });
});

describe('ALInboundWorkSelector phase measurement', () => {
    it.each([4, AL_INBOUND_WORK_PAGE_SIZE])(
        'separates original work and release from successor rediscovery behind %i held claims',
        async (originalCount) => {
            const fixture = createCostBoundaryFixture();
            const originals: ResourceEntry[] = [];
            for (let index = 0; index < originalCount; index += 1) {
                const entry = createPendingAdmissionEntry(fixture.namespace, NOW_MS, `original-${String(index).padStart(2, '0')}`);
                originals.push(entry);
                await fixture.port.retainIfAbsent(entry);
            }

            let signalHeld: (() => void) | undefined;
            const heldEntered = new Promise<void>((resolve) => {
                signalHeld = resolve;
            });
            let releaseHeld: (() => void) | undefined;
            const held = new Promise<void>((resolve) => {
                releaseHeld = resolve;
            });
            const runIds: string[] = [];
            const batches: ALWorkBatchDiagnostics[] = [];
            const workLoop = new ALWorkLoop({
                timers: createManualTimers(0),
                workerId: 'cost-boundary-worker',
                port: fixture.port,
                queueEngine: new InboxOutboxEngine(),
                ownsQueueEngine: false,
                clock: { nowMs: fixture.nowMs },
                pageSize: AL_INBOUND_WORK_PAGE_SIZE,
                readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
                readNextReadyAtMs: fixture.selector.readNextReadyAtMs,
                selectReady: fixture.selector.selectReady,
                claimSuccessor: undefined,
                runClaim: async (claim) => {
                    runIds.push(decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId);
                    if (runIds.length === 1) {
                        signalHeld?.();
                        await held;
                    }
                    fixture.advance(17);
                    return { status: 'completed' };
                },
                diagnostics: (event) => {
                    if (event.kind === 'work-batch') {
                        batches.push(event);
                    }
                }
            });
            try {
                const originalBatch = workLoop.ready();
                await heldEntered;
                await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS, 'successor-zz'));
                releaseHeld?.();
                await originalBatch;

                expect(runIds).toHaveLength(originalCount);
                expect(runIds.every((id) => id.includes('original-'))).toBe(true);
                const originalStatuses = (await Promise.all(originals.map((entry) => fixture.port.readEntry(entry.key))))
                    .map((entry) => entry?.status);
                expect(originalStatuses).toEqual(Array(originalCount).fill(EntityStatus.COMPLETED));
                expect(batches).toHaveLength(1);
                expect(batches[0]).toMatchObject({
                    claimedCount: originalCount,
                    completedCount: originalCount,
                    selectionDurationMs: 5,
                    claimDurationMs: 3,
                    runDurationMs: 17 * originalCount,
                    releaseDurationMs: 23,
                    durationMs: 5 + 3 + 17 * originalCount + 23
                });

                const rediscoveryStartedAtMs = fixture.nowMs();
                let successorClaims: readonly ALWorkClaim[] = [];
                for (let scan = 0; scan < 4 && successorClaims.length === 0; scan += 1) {
                    successorClaims = (await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims;
                }
                expect(successorClaims).toHaveLength(1);
                expect(decodeALInboundWorkEntry(successorClaims[0]!.entry, fixture.namespace).effectId).toContain('successor-zz');
                expect(fixture.nowMs() - rediscoveryStartedAtMs).toBe(
                    (originalCount === AL_INBOUND_WORK_PAGE_SIZE ? 1 : 3) * (5 + 3)
                );
            }
            finally {
                releaseHeld?.();
                await workLoop.dispose();
            }
        }
    );

    it('times its page read apart from its reservation, and reports the wait of the row it claimed', async () => {
        const fixture = createTimedSelectorFixture();
        await fixture.port.retainIfAbsent(createPendingAdmissionEntry(fixture.namespace, NOW_MS - DUE_SINCE_MS));

        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        expect(selection.claims).toHaveLength(1);
        expect(selection.selectionDurationMs).toBe(PAGE_READ_MS);
        expect(selection.claimDurationMs).toBe(RESERVATION_MS);
        expect(selection.earliestDueAtMs).toBe(NOW_MS - DUE_SINCE_MS);
    });

    it('reports the wait of an unleased reservation the page recovered without the port', async () => {
        const fixture = createTimedSelectorFixture();
        await fixture.port.retainIfAbsent(
            createUnleasedReservationEntry(fixture.namespace, NOW_MS - DUE_SINCE_MS)
        );

        const selection = await readFirstClaimingSelection(fixture);

        // The port reserved nothing here: the claim is the page's own. A batch holding only these is
        // the expired-lease backlog, and reading the wait from the port's reservations alone would
        // report it as no wait at all. Strictly before the batch start is a positive `queueWaitMs`;
        // the arithmetic itself is pinned in `work/al-work-loop.test.ts`.
        expect(selection.claims).toHaveLength(1);
        expect(selection.earliestDueAtMs).toBe(NOW_MS - DUE_SINCE_MS);
        expect(selection.earliestDueAtMs).toBeLessThan(NOW_MS);
    });
});

describe('ALInboundWorkSelector eligibility reads', () => {
    it.each([AL_INBOUND_WORK_PAGE_SIZE, 4])(
        'reads eligibility once for each of the %i rows a batch claims, and for no row beyond them',
        async (pageSize) => {
            const fixture = await createDispatchPageFixture();
            const readReadiness = vi.spyOn(fixture.delivery, 'readReadiness');

            const selection = await fixture.selector.selectReady(fixture.port, pageSize);

            // No probe ran before this call, so `selectReady` reads the page itself, at the size it
            // was given: every row that page holds is a row this batch claims, and each costs one
            // eligibility read. In production the probe reads the page at `AL_INBOUND_WORK_PAGE_SIZE`
            // and the batch behind it reuses that page rather than reading one of its own.
            expect(selection.claims).toHaveLength(pageSize);
            expect(readReadiness).toHaveBeenCalledTimes(pageSize);
        }
    );

    it('reports a due row its eligibility read deferred, with its due time, and claims nothing', async () => {
        const fixture = await createDispatchPageFixture(1);
        const [deferred] = fixture.effects;
        vi.spyOn(fixture.delivery, 'readReadiness').mockResolvedValue({ ready: false, observed: undefined });

        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        expect(selection.claims).toEqual([]);
        expect(fixture.selector.getUnreservedDue()).toEqual([
            { effectId: deferred!.effectId, dueAtMs: resolveALWorkEntryDueAtMs(deferred!.entry) }
        ]);
    });
});

describe('ALInboundWorkSelector ordered successor', () => {
    // Pins the positive case the refusals below stand against: the row the track's next slot names is reserved as read.
    it('reserves the delivery the slot after the position names', async () => {
        const fixture = await createOrderedSuccessorFixture({});

        const claim = await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position);

        expect(claim?.entry.key).toEqual(fixture.successorEntry.key);
        expect(fixture.readKeys).toEqual([toKeyAsString(fixture.successorEntry.key)]);
        expect((await fixture.readSuccessorRow())?.status).toBe(EntityStatus.RESERVED);
        expect(fixture.selector.getHandOnCount()).toBe(1);
    });

    // Pins that a row another claim holds is never reserved twice.
    it('answers nothing for a successor another claim reserved', async () => {
        const fixture = await createOrderedSuccessorFixture({});
        await fixture.port.claimObserved([fixture.successorEntry]);
        const before = await fixture.readSuccessorRow();
        expect(before?.status).toBe(EntityStatus.RESERVED);

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(await fixture.readSuccessorRow()).toEqual(before);
    });

    // Pins that a hand-on keeps the retry schedule: a retried row is not claimed before its delay has passed.
    it('answers nothing for a retried successor whose delay has not passed', async () => {
        const fixture = await createOrderedSuccessorFixture({});
        const [claim] = await fixture.port.claimObserved([fixture.successorEntry]);
        await fixture.port.releaseAll([{ claim: claim!, outcome: { status: 'retry' } }]);
        const before = await fixture.readSuccessorRow();
        expect(before?.status).toBe(EntityStatus.RETRY);
        expect(before?.dequeueAudit.nextTs?.epochMilliseconds).toBeGreaterThan(fixture.nowMs());

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(await fixture.readSuccessorRow()).toEqual(before);
    });

    // Pins that a retried successor is handed on once its delay has passed: the retry schedule delays it, never strands it.
    it('reserves a retried successor whose delay has passed', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const fixture = await createOrderedSuccessorFixture({});
        const [claim] = await fixture.port.claimObserved([fixture.successorEntry]);
        await fixture.port.releaseAll([{ claim: claim!, outcome: { status: 'retry' } }]);
        const retried = await fixture.readSuccessorRow();
        expect(retried?.status).toBe(EntityStatus.RETRY);
        // The queue reserves by its own clock, so the system clock moves with the fixture's reading.
        vi.setSystemTime(retried!.dequeueAudit.nextTs!.epochMilliseconds);
        fixture.setNowMs(retried!.dequeueAudit.nextTs!.epochMilliseconds);

        const handedOn = await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position);

        expect(handedOn?.entry.key).toEqual(fixture.successorEntry.key);
        expect((await fixture.readSuccessorRow())?.status).toBe(EntityStatus.RESERVED);
        expect(handedOn?.attempts).toBe(2);
    });

    // Pins that an expired successor is left to the rotation, which no longer claims it either: the selector's clock
    // stands at the row's own expiry, so the expiry check is what refuses it.
    it('answers nothing for an expired successor', async () => {
        const fixture = await createOrderedSuccessorFixture({});
        const before = await fixture.readSuccessorRow();
        fixture.setNowMs(before!.audit.expiryTs.epochMilliseconds);

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(await fixture.readSuccessorRow()).toEqual(before);
    });

    // Pins that a successor is claimed only when its delivery reads ready now: with no consumer it waits.
    it('answers nothing for a successor whose delivery has no consumer registered', async () => {
        const fixture = await createOrderedSuccessorFixture({ canDispatchMessage: () => false });
        const before = await fixture.readSuccessorRow();

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(await fixture.readSuccessorRow()).toEqual(before);
    });

    // Pins that a lane hands on only its own carrier's rows, without reading the other lane's row.
    it('answers nothing for a slot whose carrier is the other lane\'s, and reads no row', async () => {
        const fixture = await createOrderedSuccessorFixture({ laneCarrier: 'rtc' });
        const before = await fixture.readSuccessorRow();

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(fixture.readKeys).toEqual([]);
        expect(await fixture.readSuccessorRow()).toEqual(before);
    });

    // Pins what a hand-on does on a track that has ended, its progress row gone: the successor's readiness reads
    // `resync-required`, which a claim may take to reject it, by the rotation's page and by the hand-on alike.
    it('reserves the successor of a track whose progress row is gone, as the rotation would, to reject it', async () => {
        const fixture = await createOrderedSuccessorFixture({});
        await fixture.removeTrackProgress();
        const before = await fixture.readSuccessorRow();
        expect(before?.status).toBe(EntityStatus.NEW);

        const handedOn = await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position);

        expect(handedOn?.entry.key).toEqual(fixture.successorEntry.key);
        expect((await fixture.readSuccessorRow())?.status).toBe(EntityStatus.RESERVED);
    });

    // Pins that a hand-on does not follow a track past an omission: the next copy stands at a later sequence.
    it('answers nothing for a track that continues after an omission', async () => {
        const fixture = await createOrderedSuccessorFixture({ omitted: true });
        const before = await fixture.readSuccessorRow();
        expect(before?.status).toBe(EntityStatus.NEW);

        expect(await fixture.selector.claimOrderedSuccessor(fixture.port, fixture.position)).toBeUndefined();

        expect(fixture.readKeys).toEqual([]);
        expect(await fixture.readSuccessorRow()).toEqual(before);
    });
});

describe.each(['memory', 'indexeddb', 'pglite'] as const)('ALInboundWorkSelector arrival order on the %s store', (storage) => {
    it.each([
        ['less than a page', AL_INBOUND_WORK_PAGE_SIZE / 2],
        ['more than two pages', 2 * AL_INBOUND_WORK_PAGE_SIZE + 4]
    ])(
        'hands on %s of deliveries that queued up in the order they arrived, whatever order their keys sort in',
        async (_label, rowCount) => {
            readEveryClockReadingOneMillisecondOn();
            const fixture = await createDispatchPageFixture(rowCount, toMsgIdSortingAgainstArrival(rowCount), storage);
            const arrived = fixture.effects.map((effect) => effect.effectId);
            expect(
                fixture.effects.map((effect) => toKeyAsString(effect.entry.key)).sort(),
                'the keys sort against arrival'
            ).toEqual(fixture.effects.map((effect) => toKeyAsString(effect.entry.key)).reverse());

            // Each batch keeps its claims reserved, as a batch whose handlers are still running does.
            const handedOn: string[] = [];
            for (let batch = 0; batch < ROTATION_ROUND_LIMIT && handedOn.length < rowCount; batch += 1) {
                const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
                handedOn.push(
                    ...selection.claims.map((claim) => decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId)
                );
            }

            expect(handedOn).toEqual(arrived);
        }
    );

    it(
        storage === 'indexeddb'
            ? 'pin: hands on deliveries admitted in one millisecond in key order, for the store keeps no admission sequence'
            : 'hands on deliveries admitted in one millisecond in the order they were admitted',
        async () => {
            const admittedAtMs = Date.now() - CLOCK_HEAD_START_MS;
            vi.spyOn(Date, 'now').mockReturnValue(admittedAtMs);
            const rowCount = AL_INBOUND_WORK_PAGE_SIZE / 2;
            const fixture = await createDispatchPageFixture(rowCount, toMsgIdSortingAgainstArrival(rowCount), storage);
            const arrived = fixture.effects.map((effect) => effect.effectId);

            const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

            // The memory store and PostgreSQL number their rows as they are written and a tie falls to that number.
            // IndexedDB keeps the due time to the millisecond and no such number, so a tie falls to the key (D1253's
            // stated bound).
            expect(selection.claims.map((claim) => decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId))
                .toEqual(storage === 'indexeddb' ? arrived.toReversed() : arrived);
        }
    );

    it('walks past more than two pages of deliveries that are due but held back, to the one that arrived behind them', async () => {
        readEveryClockReadingOneMillisecondOn();
        const rowCount = 2 * AL_INBOUND_WORK_PAGE_SIZE + 4;
        const fixture = await createDispatchPageFixture(rowCount, toMsgIdSortingAgainstArrival(rowCount), storage);
        const lastArrived = fixture.effects[rowCount - 1]!;
        const readReadiness = fixture.delivery.readReadiness.bind(fixture.delivery);
        vi.spyOn(fixture.delivery, 'readReadiness').mockImplementation(async (effect, nowMs) =>
            effect.effectId === lastArrived.effectId
                ? await readReadiness(effect, nowMs)
                : { ready: false, observed: undefined }
        );
        const scanned = recordScannedStatuses(fixture.port);

        // One probe walks the NEW pages in arrival order past every held-back row: none of them keeps the row behind
        // them from the batch, and none is claimed.
        const probedAtMs = Date.now();
        expect(await fixture.selector.readNextReadyAtMs(fixture.port, probedAtMs)).toBe(probedAtMs);
        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

        expect(selection.claims.map((claim) => decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId))
            .toEqual([lastArrived.effectId]);
        expect(scanned).toEqual(Array<EntityStatus>(Math.ceil(rowCount / AL_INBOUND_WORK_PAGE_SIZE)).fill(EntityStatus.NEW));
    });

    it.skipIf(storage === 'pglite')(
        'walks past more expired deliveries than one page read passes, to the live one that arrived behind them',
        async () => {
            const clock = { atMs: Date.now() - CLOCK_HEAD_START_MS };
            vi.spyOn(Date, 'now').mockImplementation(() => clock.atMs);
            const fixture = await createDispatchPageFixture(0, undefined, storage);
            for (let row = 0; row <= RESOURCE_INBOX_MAX_EXPIRED_ROWS_READ_PAST; row += 1) {
                await readInboundTestDispatchEffect(
                    fixture.stores,
                    createInboundTestMessage({ msgId: `short-lived-${row}`, ttlMs: 50 })
                );
            }
            clock.atMs += 1;
            const live = await readInboundTestDispatchEffect(fixture.stores, createInboundTestMessage({ msgId: 'live' }));
            clock.atMs += 100;

            // The first page stops at its bound of expired rows and names a cursor; the walk reads on from it.
            expect(await fixture.selector.readNextReadyAtMs(fixture.port, clock.atMs)).toBe(clock.atMs);
            const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);

            expect(selection.claims.map((claim) => decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId))
                .toEqual([live.effectId]);
        },
        // More than 256 admissions on the IndexedDB store take seconds on a loaded machine.
        30_000
    );

    it('hands on each delivery once, in arrival order, when rows leave and arrive between two of its pages', async () => {
        readEveryClockReadingOneMillisecondOn();
        const rowCount = AL_INBOUND_WORK_PAGE_SIZE + 4;
        const fixture = await createDispatchPageFixture(rowCount, toMsgIdSortingAgainstArrival(rowCount), storage);
        const arrived = fixture.effects.map((effect) => effect.effectId);
        const toHandedOn = (claims: readonly ALWorkClaim[]) => claims.map((claim) => decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId);

        const firstPage = toHandedOn((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims);
        // Between the pages: the first row behind the page leaves the queue, and two more deliveries are committed,
        // whose keys sort before every row of the first page.
        await fixture.stores.workQueue.removeItem(fixture.effects[AL_INBOUND_WORK_PAGE_SIZE]!.entry.key);
        const late = [
            await readInboundTestDispatchEffect(fixture.stores, createInboundTestMessage({ msgId: 'a-late-1' })),
            await readInboundTestDispatchEffect(fixture.stores, createInboundTestMessage({ msgId: 'a-late-0' }))
        ].map((effect) => effect.effectId);
        fixture.selector.requestHeadRead();
        const rest: string[] = [];
        for (let batch = 0; batch < ROTATION_ROUND_LIMIT; batch += 1) {
            rest.push(...toHandedOn((await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE)).claims));
        }

        expect({ firstPage, rest }).toEqual({
            firstPage: arrived.slice(0, AL_INBOUND_WORK_PAGE_SIZE),
            rest: [...arrived.slice(AL_INBOUND_WORK_PAGE_SIZE + 1), ...late]
        });
    });
});

describe('ALInboundWorkSelector claim order', () => {
    it.each(
        [
            { lane: 'volatile', durability: undefined, sequence: ['control-sent', 'dispatched'] },
            { lane: 'durable', durability: 'local-inbox', sequence: ['dispatched', 'control-sent'] }
        ] as const
    )(
        'runs the acknowledgement and the dispatch of one $lane admission as $sequence',
        async ({ durability, sequence }) => {
            const fixture = createInboundTestRuntime({
                carrier: 'ws',
                stores: createInboundTestStores({
                    namespace: 'claim-order',
                    storage: 'indexeddb',
                    observer: createPassThroughIndexedDbOperationObserver()
                }),
                volatileStores: createVolatileALInboundRuntimeStores({ namespace: 'claim-order-volatile' }, undefined),
                effectWorkerId: 'al-inbound:claim-order'
            });
            await fixture.runtime.ready();

            await fixture.runtime.admitIncomingMessage(
                createInboundTestMessage({ msgId: 'claim-order', acknowledged: true, durability }),
                INBOUND_TEST_SOURCE
            );

            // One commit, one batch: both rows are on the page that batch reads. On the memory pair an ACK
            // confirms the admission without waiting behind the dispatch; on the durable pair its commit
            // must not delay the delivery.
            await expect.poll(() => fixture.sequence).toEqual(sequence);
        }
    );

    it.each(['memory', 'indexeddb'] as const)(
        'sends the acknowledgements of one batch in one control-send call over %s',
        async (storage) => {
            const fixture = await createControlRoundFixture(storage, {});

            await runRotationUntilControlSent(fixture);

            await expect.poll(() => fixture.sequence).toEqual(['dispatched', 'dispatched', 'control-sent']);
            expect(
                fixture.controlSends.map((sends) => sends.map((msg) => readAcknowledgedMsgId(msg)))
            ).toEqual([['first-acknowledged', 'second-acknowledged']]);
        }
    );

    it.each(['memory', 'indexeddb'] as const)(
        'settles each control claim of a round on its own message when the round send throws over %s',
        async (storage) => {
            const fixture = await createControlRoundFixture(storage, {
                failControlSend: (msg) => readAcknowledgedMsgId(msg) === 'second-acknowledged'
            });

            await runRotationUntilControlSent(fixture);

            // The round refused as a whole; each claim then answers for its own message alone.
            await expect.poll(async () => await readControlRowStatuses(fixture)).toEqual({
                'first-acknowledged': EntityStatus.COMPLETED,
                'second-acknowledged': EntityStatus.NON_RETRYABLE
            });
        }
    );

    it('keeps the control batch intact when a commit arrives mid-batch', async () => {
        let releaseHeld: (() => void) | undefined;
        const held = new Promise<void>((resolve) => {
            releaseHeld = resolve;
        });
        let heldEntered = false;
        const fixture = await createControlRoundFixture('memory', {
            gateDispatch: async () => {
                if (!heldEntered) {
                    heldEntered = true;
                    await held;
                }
            }
        });

        onTestFinished(() => releaseHeld?.());

        for (let round = 0; round < ROTATION_ROUND_LIMIT && !heldEntered; round += 1) {
            await fixture.queueEngine.runOnce();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        // New committed work does not rewind the rotation or split its already claimed control batch.
        await fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'late' }), INBOUND_TEST_SOURCE);
        releaseHeld?.();

        await expect.poll(() => fixture.controlSends.length).toBe(1);
        expect(fixture.controlSends.map((sends) => sends.map((msg) => readAcknowledgedMsgId(msg))))
            .toEqual([['first-acknowledged', 'second-acknowledged']]);
    });

    it(
        'pin: a commit reaches the engine wake, and lands at the latest in the second batch after one already running',
        async () => {
            let releaseHeld: (() => void) | undefined;
            const held = new Promise<void>((resolve) => {
                releaseHeld = resolve;
            });
            let signalHeldEntered: (() => void) | undefined;
            const heldEntered = new Promise<void>((resolve) => {
                signalHeldEntered = resolve;
            });
            const dispatchedIds: string[] = [];
            const fixture = createInboundTestRuntime({
                carrier: 'ws',
                stores: createInboundTestStores({
                    namespace: 'ingress-wake',
                    storage: 'memory',
                    observer: createPassThroughIndexedDbOperationObserver()
                }),
                effectWorkerId: 'al-inbound:ingress-wake',
                gateDispatch: async (msg) => {
                    dispatchedIds.push(msg.id.msgId);
                    if (msg.id.msgId !== 'held') {
                        return;
                    }
                    signalHeldEntered?.();
                    await held;
                }
            });
            onTestFinished(() => releaseHeld?.());
            const wake = vi.spyOn(fixture.queueEngine, 'wake');
            await fixture.runtime.ready();
            wake.mockClear();

            // The commit starts a batch through `ALWorkLoop.committed()` alone: the engine is
            // never started or driven by this test, so nothing here can claim `held`'s row except
            // that same batch.
            await fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'held' }), INBOUND_TEST_SOURCE);
            await heldEntered;
            expect(wake).toHaveBeenCalledTimes(1);

            // A second commit lands while the batch above is still running the first claim's
            // dispatch. R-S2a-6: its own admission still reaches the same wake, even though the
            // batch cannot claim the new row until its follow-up round.
            await fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'second' }), INBOUND_TEST_SOURCE);
            expect(wake).toHaveBeenCalledTimes(2);

            releaseHeld?.();
            // No `start()` and no `runOnce()` run in this test. The running batch read the head of
            // NEW, so its follow-up batch is a rotation read, and the head read `second` is owed runs
            // in the batch the work loop starts after that one.
            await expect.poll(() => dispatchedIds).toEqual(['held', 'second']);
        }
    );

    it('claims a volatile control send ahead of a full page of buffered releases', () => {
        const releases = Array.from({ length: AL_INBOUND_WORK_PAGE_SIZE - 1 }, (_, index) => createTestClaim(`release-${index}`));
        const control = createTestClaim('send-control');
        const effectKinds = new Map<ResourceEntryKeyString, ALInboundDurableEffect['kind']>([
            ...releases.map((claim) => [toKeyAsString(claim.entry.key), 'release-buffered'] as const),
            [toKeyAsString(control.entry.key), 'send-control']
        ]);

        const ordered = computeALInboundClaimOrder([...releases, control], effectKinds, 'volatile');

        expect(ordered[0]?.entry.key.resourceId).toBe('send-control');
    });

    it.each(
        [
            {
                lane: 'volatile',
                order: ['send-control', 'release-buffered', 'dispatch-local', 'undecoded', 'admit-control', 'admit-message', 'forward-message']
            },
            {
                lane: 'durable',
                order: ['release-buffered', 'dispatch-local', 'undecoded', 'admit-control', 'admit-message', 'forward-message', 'send-control']
            }
        ] as const
    )('ranks the claims of a $lane batch as $order', ({ lane, order }) => {
        const claims = [
            createTestClaim('forward-message'),
            createTestClaim('send-control'),
            createTestClaim('undecoded'),
            createTestClaim('admit-control'),
            createTestClaim('admit-message'),
            createTestClaim('release-buffered'),
            createTestClaim('dispatch-local')
        ];
        const effectKinds = new Map<ResourceEntryKeyString, ALInboundDurableEffect['kind']>([
            [toKeyAsString(claims[0]!.entry.key), 'forward-message'],
            [toKeyAsString(claims[1]!.entry.key), 'send-control'],
            [toKeyAsString(claims[3]!.entry.key), 'admit-control'],
            [toKeyAsString(claims[4]!.entry.key), 'admit-message'],
            [toKeyAsString(claims[5]!.entry.key), 'release-buffered'],
            [toKeyAsString(claims[6]!.entry.key), 'dispatch-local']
        ]);

        const ordered = computeALInboundClaimOrder(claims, effectKinds, lane);

        expect(ordered.map((claim) => claim.entry.key.resourceId)).toEqual(order);
    });
});

interface SelectorFixture {
    readonly namespace: string;
    readonly port: ALWorkQueuePort;
    readonly selector: ALInboundWorkSelector;
    /** Every rotation the selector reported completed, in order. */
    readonly rotations: readonly ALInboundRotationPage.CompletedRotation[];
    /** The queue behind the port, for a row that leaves it without the selector's knowledge. */
    readonly workQueue: Pick<InMemoryQueueBox, 'removeItem'>;
}

/** The clock the selector reads, and the one its stores read. */
interface SelectorClock {
    readonly nowMs: () => number;
    readonly readStoreMs: () => number;
}

const STILL_CLOCK: SelectorClock = { nowMs: () => NOW_MS, readStoreMs: () => NOW_MS };

/** Moves one millisecond on at every runtime reading, as a real clock may between any two readings; the stores read it without moving it. */
function createAdvancingClock(): SelectorClock {
    let atMs = NOW_MS;
    return { nowMs: () => atMs++, readStoreMs: () => atMs };
}

function createSelectorFixture(clock: SelectorClock = STILL_CLOCK): SelectorFixture {
    const namespace = 'inbound-selection';
    const state = createInMemoryALAdmissionState(
        new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(clock.readStoreMs()))
    );
    const admissionStore = createALInboundAdmissionStore({
        nowMs: clock.readStoreMs,
        namespace,
        backend: new InMemoryAdmissionBackend(state, clock.readStoreMs),
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const stores = { admissionStore, workQueue: state.workQueue };
    const delivery = createInboundTestDispatch(stores, clock.readStoreMs).delivery;
    const rotations: ALInboundRotationPage.CompletedRotation[] = [];
    return {
        namespace,
        port: createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: clock.readStoreMs }),
        selector: createALInboundWorkSelector({
            delivery,
            admissionStore,
            orderingObserver: 'addressed',
            namespace,
            nowMs: clock.nowMs,
            lane: 'durable',
            onRotationCompleted: (rotation) => rotations.push(rotation)
        }),
        rotations,
        workQueue: state.workQueue
    };
}

interface CostBoundaryFixture {
    readonly namespace: string;
    readonly port: ALWorkQueuePort;
    readonly nowMs: () => number;
    readonly advance: (durationMs: number) => void;
    readonly selector: ALInboundWorkSelector;
}

interface TimedSelectorFixture extends SelectorFixture {
    /** Moves the clock as time spent outside the selector does. */
    readonly advance: (durationMs: number) => void;
}

/** The selector under a clock only its own two measured calls move, so each phase has one source. */
function createTimedSelectorFixture(): TimedSelectorFixture {
    const namespace = 'inbound-selection-phases';
    let nowMs = NOW_MS;
    const state = createInMemoryALAdmissionState(
        new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs))
    );
    const admissionStore = createALInboundAdmissionStore({
        nowMs: () => nowMs,
        namespace,
        backend: new InMemoryAdmissionBackend(state, () => nowMs),
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const stores = { admissionStore, workQueue: state.workQueue };
    const delivery = createInboundTestDispatch(stores, () => nowMs).delivery;
    const port = createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: () => nowMs });
    const rotations: ALInboundRotationPage.CompletedRotation[] = [];
    return {
        namespace,
        rotations,
        workQueue: state.workQueue,
        advance: (durationMs) => {
            nowMs += durationMs;
        },
        port: {
            ...port,
            readPage: async (input) => {
                const page = await port.readPage(input);
                nowMs += PAGE_READ_MS;
                return page;
            },
            claim: async (input) => {
                const claims = await port.claim(input);
                nowMs += RESERVATION_MS;
                return claims;
            }
        },
        selector: createALInboundWorkSelector({
            delivery,
            admissionStore,
            orderingObserver: 'addressed',
            namespace,
            nowMs: () => nowMs,
            lane: 'durable',
            onRotationCompleted: (rotation) => rotations.push(rotation)
        })
    };
}

/** Logical phase costs at real selector and queue-port seams; these are not IndexedDB timings. */
function createCostBoundaryFixture(): CostBoundaryFixture {
    const namespace = 'cost-boundary';
    let currentMs = NOW_MS;
    const nowMs = () => currentMs;
    const advance = (durationMs: number) => {
        currentMs += durationMs;
    };
    const state = createInMemoryALAdmissionState(
        new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs()))
    );
    const admissionStore = createALInboundAdmissionStore({
        nowMs,
        namespace,
        backend: new InMemoryAdmissionBackend(state, nowMs),
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const stores = { admissionStore, workQueue: state.workQueue };
    const delivery = createInboundTestDispatch(stores, nowMs).delivery;
    const originalPort = createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs });
    const port = createCostBoundaryPort(originalPort, advance);
    return {
        namespace,
        port,
        nowMs,
        advance,
        selector: createALInboundWorkSelector({
            delivery,
            admissionStore,
            orderingObserver: 'addressed',
            namespace,
            nowMs,
            lane: 'durable',
            onRotationCompleted: IGNORE_ROTATIONS
        })
    };
}

function createCostBoundaryPort(originalPort: ALWorkQueuePort, advance: (durationMs: number) => void): ALWorkQueuePort {
    return {
        ...originalPort,
        readPage: async (input) => {
            const page = await originalPort.readPage(input);
            advance(5);
            return page;
        },
        claim: async (input) => {
            const claims = await originalPort.claim(input);
            advance(3);
            return claims;
        },
        releaseAll: async (releases) => {
            await originalPort.releaseAll(releases);
            advance(23);
        }
    };
}

/** The rotation's next few rounds, stopped at the one that took work. */
async function readFirstClaimingSelection(fixture: SelectorFixture) {
    for (let round = 0; round < SCAN_STATUS_COUNT; round += 1) {
        const selection = await fixture.selector.selectReady(fixture.port, AL_INBOUND_WORK_PAGE_SIZE);
        if (selection.claims.length > 0) {
            return selection;
        }
    }
    throw new Error('The rotation scanned every status without claiming the seeded row');
}

/**
 * Two acknowledged messages committed straight into the store, so no commit wakes a batch of its
 * own: the rotation reaches NEW again, and the one batch that reads it claims all four rows.
 */
async function createControlRoundFixture(
    storage: 'memory' | 'indexeddb',
    ports: Pick<CreateInboundTestRuntimeInput, 'failControlSend' | 'gateDispatch'>
): Promise<InboundTestRuntime> {
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({
            namespace: 'control-round',
            storage,
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        effectWorkerId: 'al-inbound:control-round',
        ...ports
    });
    await fixture.runtime.ready();
    const admissionStore = fixture.stores.admissionStore;
    for (const msgId of ['first-acknowledged', 'second-acknowledged']) {
        const message = createInboundTestMessage({ msgId, acknowledged: true });
        expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, message)))
            .toBe('committed');
    }
    return fixture;
}

async function runRotationUntilControlSent(fixture: InboundTestRuntime): Promise<void> {
    for (let round = 0; round < ROTATION_ROUND_LIMIT && fixture.sequence.length === 0; round += 1) {
        await fixture.queueEngine.runOnce();
        // The engine pass that starts a batch does not await it: let it run.
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

/** The queue status of each `send-control` row, by the message its acknowledgement names. */
async function readControlRowStatuses(fixture: InboundTestRuntime): Promise<Record<string, string>> {
    const statuses: Record<string, string> = {};
    for (const key of await fixture.stores.workQueue.getAllKeys()) {
        const entry = await fixture.stores.workQueue.getItem(key);
        const payload = entry === undefined
            ? undefined
            : decodeALInboundWorkEntry(entry, fixture.stores.admissionStore.namespace).payload;
        const acknowledged = payload?.kind === 'send-control' ? readAcknowledgedMsgId(payload.msg) : undefined;
        if (entry !== undefined && acknowledged !== undefined) {
            statuses[acknowledged] = entry.status;
        }
    }
    return statuses;
}

function readAcknowledgedMsgId(msg: ALMessage): string | undefined {
    const control = parseALControlMessage(msg);
    return control?.type === 'ack' ? control.payload.ackedMsgId : undefined;
}

/** A bare claim keyed by `resourceId`, so a rank test can name and re-identify it by that alone. */
function createTestClaim(resourceId: string): ALWorkClaim {
    return {
        entry: {
            key: { topicId: 'claim-order', resourceId, contextId: 'rank' },
            resource: '',
            typeId: '',
            audit: {
                date: Temporal.PlainTime.from('00:00'),
                createdBy: 'test',
                createdTs: Temporal.PlainDateTime.from('2024-01-01T00:00'),
                expiryTs: Temporal.Instant.fromEpochMilliseconds(NOW_MS)
            },
            status: EntityStatus.NEW,
            dequeueAudit: { attempts: 0 }
        },
        attempts: 0,
        leaseUntilMs: NOW_MS,
        recovered: false
    };
}

/** Every status the port pages through from here on, in read order. */
function recordScannedStatuses(port: ALWorkQueuePort): EntityStatus[] {
    const scanned: EntityStatus[] = [];
    const readPage = port.readPage.bind(port);
    vi.spyOn(port, 'readPage').mockImplementation(async (input) => {
        scanned.push(input.status);
        return await readPage(input);
    });
    return scanned;
}

/**
 * One batch per commit: each commit retains its row and asks for a head read before its batch's
 * selection, as the lane's `commitWork()` does. Answers the batch that claimed each row, by msgId.
 */
async function readClaimsWhileCommitting(
    fixture: SelectorFixture,
    commits: readonly string[]
): Promise<ReadonlyMap<string, number>> {
    const claimedAtBatch = new Map<string, number>();
    for (const [index, msgId] of commits.entries()) {
        await fixture.port.retainIfAbsent(
            createPendingAdmissionEntry(fixture.namespace, NOW_MS, msgId)
        );
        fixture.selector.requestHeadRead();
        const selection = await fixture.selector.selectReady(
            fixture.port,
            AL_INBOUND_WORK_PAGE_SIZE
        );
        selection.claims.forEach((claim) =>
            claimedAtBatch.set(
                decodeALInboundWorkEntry(claim.entry, fixture.namespace).effectId.split(':').at(
                    -1
                )!,
                index + 1
            )
        );
    }
    return claimedAtBatch;
}

/** How far behind the wall clock a stepped clock starts, so its readings stay behind PostgreSQL's own `now()`. */
const CLOCK_HEAD_START_MS = 10_000;

/** Every reading of the clock is one millisecond after the one before, so no two admissions share a millisecond. */
function readEveryClockReadingOneMillisecondOn(): void {
    let atMs = Date.now() - CLOCK_HEAD_START_MS;
    vi.spyOn(Date, 'now').mockImplementation(() => atMs++);
}

/** Message ids whose queue keys sort last-arrived first. */
function toMsgIdSortingAgainstArrival(rowCount: number): (row: number) => string {
    return (row) => `dispatch-${String(rowCount - 1 - row).padStart(3, '0')}`;
}

async function retainEntries(
    port: ALWorkQueuePort,
    entries: readonly ResourceEntry[]
): Promise<void> {
    for (const entry of entries) {
        await port.retainIfAbsent(entry);
    }
}

/** Admissions that are not due yet: the rotation reads past them and claims none. */
function createWaitingEntries(namespace: string, count: number): ResourceEntry[] {
    return Array.from(
        { length: count },
        (_, index) =>
            createPendingAdmissionEntry(
                namespace,
                NOW_MS + 30_000,
                `waiting-${String(index).padStart(2, '0')}`
            )
    );
}

/** A retried row whose retry is already due. */
function createRetryEntry(namespace: string, msgId: string): ResourceEntry {
    return {
        ...createPendingAdmissionEntry(namespace, NOW_MS - 1_000, msgId),
        status: EntityStatus.RETRY,
        dequeueAudit: {
            attempts: 1,
            nextTs: Temporal.Instant.fromEpochMilliseconds(NOW_MS - 1_000)
        }
    };
}

/** A reservation whose lease a crashed worker left to expire. */
function createExpiredReservationEntry(namespace: string, msgId: string): ResourceEntry {
    return {
        ...createPendingAdmissionEntry(namespace, NOW_MS - 30_000, msgId),
        status: EntityStatus.RESERVED,
        dequeueAudit: {
            attempts: 1,
            startTs: Temporal.Instant.fromEpochMilliseconds(NOW_MS - 20_000)
        }
    };
}

/** A reservation with no lease start: timeout reservation can never reach it, so the page recovers it. */
function createUnleasedReservationEntry(namespace: string, observedAtMs: number): ResourceEntry {
    return { ...createPendingAdmissionEntry(namespace, observedAtMs), status: EntityStatus.RESERVED };
}

function createPendingAdmissionEntry(namespace: string, observedAtMs: number = NOW_MS, msgId = 'selection') {
    const original = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: { topicId: 'chat', resourceId: msgId, contextId: 'chat-1' },
            toPeerId: 'self',
            typeId: 'chat.private-text.v1',
            resource: { text: 'claimable' },
            options: { ttlMs: 60_000 }
        }
    );
    const msg = {
        ...original,
        id: { ...original.id, msgId },
        constraints: { ...original.constraints, expiresAtMs: NOW_MS + 60_000 }
    };
    return computeALInboundWorkEntry({
        signsForRecipient: false,
        carrier: 'ws',
        namespace,
        effectId: toALInboundPendingAdmissionId(msg),
        payload: {
            kind: 'admit-message',
            msg,
            source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } }
        },
        observedAtMs,
        expireAtTimestamp: NOW_MS + 60_000
    }).entry;
}

interface OrderedSuccessorFixtureInput {
    /** Absent registers a consumer for every message. */
    readonly canDispatchMessage?: (msg: ALMessage) => boolean;
    /** Absent, the lane claims the carrier the messages were admitted on. */
    readonly laneCarrier?: 'rtc' | 'ws';
    /** The next copy after message 1 is message 3, which names 1 as its prior, in place of message 2. */
    readonly omitted?: boolean;
}

interface OrderedSuccessorFixture {
    readonly port: ALWorkQueuePort;
    readonly selector: ALInboundWorkSelector;
    readonly position: { readonly trackKey: string; readonly completedThrough: number; };
    /** The delivery row of the copy after message 1, as admitted. */
    readonly successorEntry: ResourceEntry;
    readonly readSuccessorRow: () => Promise<ResourceEntry | undefined>;
    /** The work rows the port read by key, in order: the store's own record of the rows a hand-on looked at. */
    readonly readKeys: readonly ResourceEntryKeyString[];
    /** The selector's clock. */
    readonly nowMs: () => number;
    /** Moves the one reading the port, the delivery and the selector share to `atMs`. */
    readonly setNowMs: (atMs: number) => void;
    /** Removes the track's delivery progress row, as its lapse would: the track has ended for this store. */
    readonly removeTrackProgress: () => Promise<void>;
}

/** Message 1 of a recorded track admitted over WS and completed, and the copy after it admitted behind it. */
async function createOrderedSuccessorFixture(input: OrderedSuccessorFixtureInput): Promise<OrderedSuccessorFixture> {
    const namespace = 'inbound-ordered-successor';
    const { backend, stores } = createInboundTestBackendStores({
        namespace,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const first = createRecordedTrackMessage(1, {});
    const next = input.omitted === true
        ? createRecordedTrackMessage(3, { [INBOUND_TEST_SELF_PEER_ID]: 1 })
        : createRecordedTrackMessage(2, {});
    await readInboundTestDispatchEffect(stores, first);
    const successor = await readInboundTestDispatchEffect(stores, next);
    const trackKey = toALOrderingTrackKey(first)!;
    expect(await createInboundTestOrderedDelivery(stores.admissionStore).complete(first, 'delivered', 0)).toEqual({
        kind: 'completed',
        position: { trackKey, completedThrough: 1 }
    });
    // One still reading for the port, the delivery and the selector, so a retry delay cannot pass while the case runs;
    // only the case moves it.
    let atMs = Date.now();
    const readAtMs = () => atMs;
    const nowMs = readAtMs;
    const delivery = createInboundTestDispatch(stores, readAtMs, input.canDispatchMessage).delivery;
    const port = createTestALInboundWorkPort({ carrier: input.laneCarrier ?? 'ws', ...stores, nowMs: readAtMs });
    const readKeys: ResourceEntryKeyString[] = [];
    const successorKey = toALInboundWorkKey(namespace, successor.effectId);
    return {
        port: {
            ...port,
            readEntry: async (key) => {
                readKeys.push(toKeyAsString(key));
                return await port.readEntry(key);
            }
        },
        selector: createALInboundWorkSelector({
            delivery,
            admissionStore: stores.admissionStore,
            orderingObserver: 'addressed',
            namespace,
            nowMs,
            lane: 'durable',
            onRotationCompleted: IGNORE_ROTATIONS
        }),
        position: { trackKey, completedThrough: 1 },
        successorEntry: successor.entry,
        readSuccessorRow: async () => (await stores.workQueue.getItem(successorKey)) ?? undefined,
        readKeys,
        nowMs,
        setNowMs: (movedToMs) => {
            atMs = movedToMs;
        },
        removeTrackProgress: async () => {
            await backend.write(async (tx) => {
                await tx.remove(`${namespace}:delivered:${trackKey}`);
            });
        }
    };
}

/** A room copy of the fixture's track, frozen to the fixture's receiver, with the priors its authority recorded. */
function createRecordedTrackMessage(seq: number, priorSeqByRecipient: Readonly<Record<string, number>>): ALMessage {
    const message = createInboundTestMessage({ msgId: `recorded-${seq}`, seq });
    return {
        ...message,
        targets: {
            mode: 'multicast',
            groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' },
            recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID],
            snapshotVersion: 1
        },
        ordering: { ...message.ordering!, priorSeqByRecipient }
    };
}

interface DispatchPageFixture {
    readonly namespace: string;
    readonly stores: ALInboundRuntimeStores;
    readonly delivery: ALInboundAdmittedDelivery;
    readonly admissionStore: ALInboundAdmissionStore;
    readonly port: ALWorkQueuePort;
    readonly selector: ALInboundWorkSelector;
    readonly effects: readonly ALPersistedInboundEffect[];
}

/** A page of committed `dispatch-local` rows, full by default: every one of them claimable by the next batch. */
async function createDispatchPageFixture(
    rowCount: number = DISPATCH_PAGE_ROWS,
    toMsgId: (row: number) => string = (row) => `dispatch-${row}`,
    storage: 'memory' | 'indexeddb' | 'pglite' = 'memory'
): Promise<DispatchPageFixture> {
    const namespace = 'inbound-dispatch-page';
    const stores = createInboundTestStores({
        namespace,
        storage: storage === 'indexeddb' ? 'indexeddb' : 'memory',
        backend: storage === 'pglite'
            ? new PSqlAdmissionWorkBackend({
                sql: (await createPSqlAdmissionTestStorage()).sql,
                namespace,
                nowMs: Date.now
            })
            : undefined,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const effects: ALPersistedInboundEffect[] = [];
    for (let row = 0; row < rowCount; row += 1) {
        effects.push(
            await readInboundTestDispatchEffect(stores, createInboundTestMessage({ msgId: toMsgId(row) }))
        );
    }
    expect(await stores.workQueue.getAllKeys(), 'one dispatch-local row per admission').toHaveLength(rowCount);
    const delivery = createInboundTestDispatch(stores, Date.now).delivery;
    return {
        namespace,
        stores,
        delivery,
        admissionStore: stores.admissionStore,
        port: createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: Date.now }),
        selector: createALInboundWorkSelector({
            delivery,
            admissionStore: stores.admissionStore,
            orderingObserver: 'addressed',
            namespace,
            nowMs: Date.now,
            lane: 'durable',
            onRotationCompleted: IGNORE_ROTATIONS
        }),
        effects
    };
}
