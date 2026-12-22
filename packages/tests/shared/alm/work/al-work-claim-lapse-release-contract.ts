import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { ALWorkClaimLeases } from '@shared/alm/work/al-work-claim-leases.ts';
import { createALWorkQueuePort, type ALWorkClaim, type ALWorkRelease } from '@shared/alm/work/al-work-queue-port.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createManualTimers, type ManualTimers } from '../../resilience/manual-timers.ts';

const LAPSE_TYPE_ID = 'lapse-release.v1';
const LEASE_MS = 10_000;

/** A queue and the clock it keeps for itself, which its reservations stamp and its rows' ends are compared against. */
export interface LapseReleaseQueue {
    readonly queue: QueueBoxResourceEntryRepository;
    readClock(): Promise<Temporal.Instant>;
}

/** One loop's live claims over the queue's real work port, on a loop clock that starts at 0 and is moved by hand. */
interface LapseReleaseLeases {
    readonly leases: ALWorkClaimLeases;
    readonly timers: ManualTimers;
    /** The claim of each row, by its resource id. */
    readonly claims: ReadonlyMap<string, ALWorkClaim>;
    readonly failures: Error[];
    readStatus(resourceId: string): Promise<EntityStatus | undefined>;
}

function createLapseEntry(resourceId: string, expiryTs: Temporal.Instant): ResourceEntry {
    const createdAt = Temporal.Now.zonedDateTimeISO('UTC').round({ smallestUnit: 'millisecond' });
    return {
        key: { topicId: LAPSE_TYPE_ID, resourceId, contextId: 'lapse-release-context' },
        typeId: LAPSE_TYPE_ID,
        resource: resourceId,
        status: EntityStatus.NEW,
        audit: { date: createdAt.toPlainTime(), createdBy: 'lapse-release', createdTs: createdAt.toPlainDateTime(), expiryTs },
        dequeueAudit: { attempts: 0 },
        db: undefined
    };
}

/** Writes each row, claims them all through the work port and holds the claims. */
async function holdClaims(queue: QueueBoxResourceEntryRepository, entries: readonly ResourceEntry[]): Promise<LapseReleaseLeases> {
    const timers = createManualTimers(0);
    const failures: Error[] = [];
    const port = createALWorkQueuePort({
        queue,
        workTypes: new Set([LAPSE_TYPE_ID]),
        leaseMs: LEASE_MS,
        nowMs: () => timers.nowMs(),
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
    for (const entry of entries) {
        await queue.enqueueIfAbsent(entry);
    }
    const claimed = await port.claim({ maxCount: entries.length, observedEntries: undefined, heldTypes: new Set() });
    const leases = new ALWorkClaimLeases({ port, clock: timers, timers, reportFailure: (error) => failures.push(error) });
    leases.hold(claimed);
    return {
        leases,
        timers,
        claims: new Map(claimed.map((claim) => [claim.entry.key.resourceId, claim])),
        failures,
        readStatus: async (resourceId) => {
            const entry = await queue.getItem(createLapseEntry(resourceId, NEVER_EXPIRE_TS).key);
            return entry?.status;
        }
    };
}

function toCompleted(claim: ALWorkClaim): ALWorkRelease {
    return { claim, outcome: { status: 'completed' } };
}

/** What the leases answer the batch's own release with, each list by resource id. */
async function takeAll(held: LapseReleaseLeases): Promise<Record<'owed' | 'lost' | 'released', string[]>> {
    const taken = await held.leases.takeReleases([...held.claims.values()].map(toCompleted));
    const toResourceIds = (releases: readonly ALWorkRelease[]) => releases.map((release) => release.claim.entry.key.resourceId).toSorted();
    return { owed: toResourceIds(taken.owed), lost: toResourceIds(taken.lost), released: toResourceIds(taken.released) };
}

/** `createQueue` answers a new, empty queue for every case. */
export function describeALWorkClaimLapseReleaseContract(storeName: string, createQueue: () => Promise<LapseReleaseQueue>): void {
    describe(`releasing a finished claim where it would lapse on the ${storeName} queue`, () => {
        it('releases a finished claim at the renewal past its hold ceiling, and lets the one still running lapse unreleased', async () => {
            const { queue } = await createQueue();
            const held = await holdClaims(queue, ['finished', 'running'].map((id) => createLapseEntry(id, NEVER_EXPIRE_TS)));
            held.leases.owe(toCompleted(held.claims.get('finished')!));

            await held.timers.advance(50_000);
            const beforeCeiling = await held.readStatus('finished');
            await held.timers.advance(5_000);

            expect({
                beforeCeiling,
                finished: await held.readStatus('finished'),
                running: await held.readStatus('running'),
                taken: await takeAll(held),
                lost: held.leases.takeLostCount(),
                failures: held.failures
            }).toEqual({
                beforeCeiling: 'RESERVED',
                finished: 'COMPLETED',
                running: 'RESERVED',
                taken: { owed: [], lost: ['running'], released: ['finished'] },
                lost: 1,
                failures: []
            });
        });

        it('releases a finished claim the store stops renewing near its row\'s end, and counts it as released, not lost', async () => {
            const { queue, readClock } = await createQueue();
            // The first renewal would carry the lease to within half a lease of this row's end, so the store refuses it.
            const endsSoon = (await readClock()).add({ milliseconds: LEASE_MS + 2_000 });
            const held = await holdClaims(queue, [createLapseEntry('ending', endsSoon), createLapseEntry('lasting', NEVER_EXPIRE_TS)]);
            held.leases.owe(toCompleted(held.claims.get('ending')!));

            await held.timers.advance(LEASE_MS / 2);

            expect({
                ending: await held.readStatus('ending'),
                lasting: await held.readStatus('lasting'),
                taken: await takeAll(held),
                lost: held.leases.takeLostCount(),
                failures: held.failures
            }).toEqual({
                ending: 'COMPLETED',
                lasting: 'RESERVED',
                taken: { owed: ['lasting'], lost: [], released: ['ending'] },
                lost: 0,
                failures: []
            });
        });

        it('counts a finished claim whose row another owner ended as lost, and leaves that owner\'s row as it was', async () => {
            const { queue } = await createQueue();
            const held = await holdClaims(queue, [createLapseEntry('taken', NEVER_EXPIRE_TS)]);
            const taken = held.claims.get('taken')!;
            held.leases.owe(toCompleted(taken));
            await queue.releaseEntries([{ entry: taken.entry, disposition: { status: EntityStatus.FAILED, delayMs: null } }]);

            await held.timers.advance(LEASE_MS / 2);

            expect({ taken: await held.readStatus('taken'), releases: await takeAll(held), lost: held.leases.takeLostCount(), failures: held.failures })
                .toEqual({ taken: 'FAILED', releases: { owed: [], lost: ['taken'], released: [] }, lost: 1, failures: [] });
        });
    });
}
