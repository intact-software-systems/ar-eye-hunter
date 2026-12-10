import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    readALOutboundCanonicalFactSlots,
    readALOutboundCanonicalWrites,
    writeALOutboundCanonicalFacts
} from '@shared/alm/outbound/admission/al-outbound-canonical-fact-writes.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundCanonicalKey,
    toALOutboundIdentityKey
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createOutboundMessage } from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

/** The instance's clock, frozen so no case depends on how fast it runs. */
const INSTANCE_NOW_MS = 1_000_000;
/** The message's life on the instance's clock. */
const MESSAGE_TTL_MS = 60_000;
/** The store's clock, which its own expiry reads, stands this far ahead of the instance's: past the message's deadline. */
const STORE_CLOCK_AHEAD_MS = 120_000;
/** No retention beyond the message's own deadline, so its sent admission expires exactly with it. */
const ADMISSION_ENDS_AT_DEADLINE = normalizeALRuntimeStoreRetention({ ephemeralTtlMs: 0, repositoryTtlMs: 0 });

const DURABLE_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ text: msg.id.msgId }]
});

/** An admitted WS outbox message over an in-memory store whose work queue reads its own clock. */
interface AdmittedFixture {
    readonly store: ALOutboundAdmissionStore<OutboundTestPayload>;
    readonly backend: InMemoryAdmissionBackend;
    readonly workQueue: InMemoryQueueBox;
    readonly message: ALMessage;
    readonly canonical: ResourceEntry;
    readonly clock: { storeAheadMs: number; };
}

// Each read below takes a reference as live by the instance's clock and then reads a canonical or identity fact the
// store's expiry may already have removed by its own clock. Memory and IndexedDB evict lazily on the queue's clock,
// which the runtime may run apart from the instance's; PostgreSQL's sweep reads the database's.
describe('outbound reads of a reference whose facts the store expired on its own clock', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(INSTANCE_NOW_MS);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('answers the captured policy of a row whose identity fact the store expired', async () => {
        const fixture = await admitWithStoreClockAhead();

        await expect(fixture.store.readCapturedPolicy(fixture.message, fixture.canonical))
            .resolves.toMatchObject({ persist: true });
    });

    it('answers the captured policy of a message whose sent admission expired with it at its deadline', async () => {
        const fixture = await admit(ADMISSION_ENDS_AT_DEADLINE);
        vi.setSystemTime(INSTANCE_NOW_MS + MESSAGE_TTL_MS);

        await expect(fixture.store.readCapturedPolicy(fixture.message, fixture.canonical)).resolves.toBeUndefined();
    });

    it('answers the dequeue facts of a message whose sent admission expired with it at its deadline as expired', async () => {
        const fixture = await admit(ADMISSION_ENDS_AT_DEADLINE);
        vi.setSystemTime(INSTANCE_NOW_MS + MESSAGE_TTL_MS);

        await expect(fixture.store.readDequeueAdmissionFacts(fixture.message, fixture.canonical)).resolves
            .toMatchObject({ sentAdmission: 'expired' });
    });

    it('still reads a missing sent admission as absent while the message\'s deadline has not been reached', async () => {
        const fixture = await admit(ADMISSION_ENDS_AT_DEADLINE);
        vi.setSystemTime(INSTANCE_NOW_MS + MESSAGE_TTL_MS - 1);

        await expect(fixture.store.readDequeueAdmissionFacts({
            ...fixture.message,
            id: { ...fixture.message.id, msgId: `${fixture.message.id.msgId}-never-admitted` }
        }, fixture.canonical)).resolves.toMatchObject({ sentAdmission: 'absent' });
    });

    it('still reads a missing sent admission as corrupt while the message\'s deadline has not been reached', async () => {
        const fixture = await admit(ADMISSION_ENDS_AT_DEADLINE);
        vi.setSystemTime(INSTANCE_NOW_MS + MESSAGE_TTL_MS - 1);

        await expect(fixture.store.readCapturedPolicy({
            ...fixture.message,
            id: { ...fixture.message.id, msgId: `${fixture.message.id.msgId}-never-admitted` }
        }, fixture.canonical)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('reads no sent message for a reference whose facts the store expired', async () => {
        const fixture = await admitWithStoreClockAhead();

        expect(await fixture.store.readSentMessage(fixture.message.id.msgId)).toBeUndefined();
    });

    it('reads no canonical message on a repeated admission of a reference whose facts the store expired', async () => {
        const fixture = await admitWithStoreClockAhead();

        const read = await readRepeatedAdmission(fixture);

        expect(read.canonicalEntry).toBeUndefined();
        expect(read.sentSnapshot).toBeUndefined();
    });

    it('answers a replayed admission of a reference whose facts the store expired as expired', async () => {
        const fixture = await admitWithStoreClockAhead();

        expect(computeReplayedDispatch(fixture, await readRepeatedAdmission(fixture)).verdict.kind).toBe('expired');
    });

    it('answers the canonical fact write of a claimed row whose identity fact the store expired as expired', async () => {
        const fixture = await admitWithStoreClockAhead();
        const writes = await readClaimedCanonicalWrites(fixture);

        expect(writes.map((write) => write.entry.key.topicId)).toEqual(['AL_OUTBOUND_MESSAGE', 'AL_OUTBOUND_IDENTITY']);
        expect(
            await fixture.backend.write(async (tx) => writeALOutboundCanonicalFacts(tx, await readALOutboundCanonicalFactSlots(tx, writes), Date.now))
        ).toBe('expired');
    });

    it('still reads a lost identity fact as corrupt while the store\'s clock has not reached the reference\'s expiry', async () => {
        const fixture = await admit();
        await fixture.workQueue.removeItem(toALOutboundIdentityKey(fixture.canonical.key));

        await expect(fixture.store.readCapturedPolicy(fixture.message, fixture.canonical))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(fixture.store.readSentMessage(fixture.message.id.msgId))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readRepeatedAdmission(fixture)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readClaimedCanonicalWrites(fixture)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('still reads a lost canonical row as corrupt while the store\'s clock has not reached the reference\'s expiry', async () => {
        const fixture = await admit();
        await fixture.workQueue.removeItem(fixture.canonical.key);

        await expect(fixture.store.readSentMessage(fixture.message.id.msgId))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readRepeatedAdmission(fixture)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });
});

async function admitWithStoreClockAhead(): Promise<AdmittedFixture> {
    const fixture = await admit();
    fixture.clock.storeAheadMs = STORE_CLOCK_AHEAD_MS;
    return fixture;
}

async function admit(retention = normalizeALRuntimeStoreRetention()): Promise<AdmittedFixture> {
    const clock = { storeAheadMs: 0 };
    const workQueue = new InMemoryQueueBox(
        undefined,
        () => Temporal.Instant.fromEpochMilliseconds(Date.now() + clock.storeAheadMs)
    );
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), Date.now);
    const namespace = `swept-canonical-facts-${crypto.randomUUID()}`;
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        namespace,
        canonicalScope: namespace,
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention,
        backend
    });
    const message = createOutboundMessage('admitted', { ttlMs: MESSAGE_TTL_MS });
    const read = await readRepeatedAdmission({ store, message });
    const computed = computeReplayedDispatch({ store }, read);
    expect(await store.commitBundle(computed.bundle!)).toBe('committed');
    return { store, backend, workQueue, message: read.msg, canonical: computed.bundle!.canonicalEntry!, clock };
}

function computeReplayedDispatch(
    fixture: Pick<AdmittedFixture, 'store'>,
    read: Awaited<ReturnType<typeof readRepeatedAdmission>>
) {
    return computeALOutboundDispatch({
        read,
        outboxEntry: {
            ...QueueBoxUtilities.toResourceEntryFromMsg(
                read.msg,
                EnqueuedType.WS_OUTBOX,
                Temporal.Instant.fromEpochMilliseconds(Date.now())
            ),
            key: toALOutboundCanonicalKey(fixture.store.canonicalScope, read.msg)
        },
        dispatchAtMs: Date.now(),
        intent: 'enqueue',
        phase: 'immediate',
        options: {}
    });
}

async function readRepeatedAdmission(fixture: Pick<AdmittedFixture, 'store' | 'message'>) {
    return await fixture.store.readOutgoingMessage({
        msg: fixture.message,
        planner: DURABLE_PLANNER,
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
}

/** The canonical row as a claim returned it before the store's expiry, so only its identity fact is read now. */
async function readClaimedCanonicalWrites(fixture: AdmittedFixture) {
    return await readALOutboundCanonicalWrites({
        queue: fixture.workQueue,
        workQueue: fixture.workQueue,
        scope: fixture.store.canonicalScope,
        entry: fixture.canonical,
        claimed: fixture.canonical,
        creationExpiry: captureALOutboundCreationExpiry(fixture.message),
        activatePendingCanonical: false,
        nowMs: Date.now
    });
}
