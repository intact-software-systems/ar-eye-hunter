import { describe, expect, it } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { toALInboundRecordedCopyMutation } from '@shared/alm/inbound/admission/al-inbound-buffered-copy-carriers.ts';
import { toALInboundUndeliveredOwnerMutation } from '@shared/alm/inbound/admission/al-inbound-delivery-mutations.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore,
    ALInboundBufferedReleaseReadDto,
    ALInboundUndeliveredOwnerMutation
} from '@shared/alm/inbound/al-inbound-admission-store.ts';

import {
    createInboundTestMessage,
    INBOUND_TEST_SENDER_PEER_ID,
    readInboundTestAdmission,
    type InboundTestBackendStores
} from '../inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../read-inbound-test-message-owner.ts';

/** A case's stores, and the namespace they write their rows under. */
export interface ALInboundDeliveryCompletionGuardStores extends InboundTestBackendStores {
    readonly namespace: string;
}

/** One backend as the cases see it: its stores under a namespace of the case's own. */
export interface ALInboundDeliveryCompletionGuardBackend {
    readonly label: string;
    readonly createStores: (namespace: string) => Promise<ALInboundDeliveryCompletionGuardStores>;
}

const FIRST = createInboundTestMessage({ msgId: 'message-1', seq: 1 });
const TRACK_KEY = toALOrderingTrackKey(FIRST)!;

/** Message 1 admitted on its track, and the slot and progress its completion reads after the dispatch. */
async function readAdmittedCompletion(
    admissionStore: ALInboundAdmissionStore
): Promise<ALInboundBufferedReleaseReadDto> {
    expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, FIRST))).toBe('committed');
    const read = await admissionStore.readBufferedRelease({ trackKey: TRACK_KEY, seq: 1, nowMs: Date.now() });
    expect(read?.observations.deliveryProgress?.value?.completedThrough).toBe(0);
    return read!;
}

/** Another writer's rewrite of the slot, committed between the completion's read and its write. */
async function commitSlotRewrite(
    admissionStore: ALInboundAdmissionStore,
    read: ALInboundBufferedReleaseReadDto,
    rewrite: ALInboundAdmissionMutation
): Promise<void> {
    expect(
        await admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId: FIRST.id.senderId,
            observations: read.observations,
            mutations: [rewrite],
            durableEffects: []
        })
    ).toBe('committed');
}

/** The completion's write; `undeliveredOwner` is `null` after a delivery, as `ALInboundOrderedDelivery.complete` passes it. */
async function commitCompletion(
    admissionStore: ALInboundAdmissionStore,
    read: ALInboundBufferedReleaseReadDto,
    undeliveredOwner: ALInboundUndeliveredOwnerMutation | null
): Promise<'committed' | 'conflict'> {
    return await admissionStore.commitDeliveryCompletion({
        trackKey: TRACK_KEY,
        seq: 1,
        readyThrough: read.observations.deliveryProgress!.value!.completedThrough,
        observedSlot: read.snapshot,
        observedProgress: read.observations.deliveryProgress!.value!,
        undeliveredOwner,
        dropped: null
    });
}

/** The slot write a held copy over RTC makes: its carrier and peer recorded, as `toALInboundCopyCarrierMutations` does. */
function toRecordedRtcCopy(read: ALInboundBufferedReleaseReadDto): ALInboundAdmissionMutation {
    const { ownerRetainUntilMs, ...slot } = read.snapshot;
    return toALInboundRecordedCopyMutation(
        { ...read, source: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID }, orderingObserver: 'addressed' },
        slot,
        { ackToPeerId: INBOUND_TEST_SENDER_PEER_ID, retainUntilMs: ownerRetainUntilMs }
    );
}

/**
 * The completion's guard leaves the slot's recorded copies out ("Narrow the guard", ruled 2026-12-08) and still
 * guards every other fact of the slot, on every backend: each store passes it the slot it holds when it writes.
 */
export function describeALInboundDeliveryCompletionGuardContract(backend: ALInboundDeliveryCompletionGuardBackend): void {
    const { label, createStores } = backend;
    describe(`${label}: a delivery completion's guard on its slot`, () => {
        it('completes a delivery whose slot recorded another copy\'s carrier meanwhile', async () => {
            const { admissionStore } = (await createStores('recorded-copy')).stores;
            const read = await readAdmittedCompletion(admissionStore);
            await commitSlotRewrite(admissionStore, read, toRecordedRtcCopy(read));

            expect(await commitCompletion(admissionStore, read, null)).toBe('committed');

            expect((await admissionStore.readOrderedDelivery(TRACK_KEY, 2, 'addressed')).completedThrough).toBe(1);
            expect(await admissionStore.readBufferedRelease({ trackKey: TRACK_KEY, seq: 1, nowMs: Date.now() })).toBeUndefined();
        });

        it('refuses a completion whose slot changed another fact meanwhile, and writes nothing', async () => {
            const { admissionStore } = (await createStores('rewritten-slot')).stores;
            const read = await readAdmittedCompletion(admissionStore);
            const recorded = toRecordedRtcCopy(read);
            if (recorded.kind !== 'set-buffered') {
                throw new Error('A recorded copy rewrites the slot');
            }
            await commitSlotRewrite(admissionStore, read, {
                ...recorded,
                snapshot: { ...recorded.snapshot, completesThrough: 2 }
            });

            expect(await commitCompletion(admissionStore, read, null)).toBe('conflict');

            expect((await admissionStore.readOrderedDelivery(TRACK_KEY, 2, 'addressed')).completedThrough).toBe(0);
            expect(
                (await admissionStore.readBufferedRelease({ trackKey: TRACK_KEY, seq: 1, nowMs: Date.now() }))?.snapshot
                    .completesThrough
            ).toBe(2);
        });

        it('leaves the owner row of a message it delivered as its admission wrote it', async () => {
            const { backend, stores, namespace } = await createStores('delivered-owner');
            const read = await readAdmittedCompletion(stores.admissionStore);
            await commitSlotRewrite(stores.admissionStore, read, toRecordedRtcCopy(read));

            expect(await commitCompletion(stores.admissionStore, read, null)).toBe('committed');

            expect(await readInboundTestMessageOwner({ backend, namespace, msgId: FIRST.id.msgId, senderId: FIRST.id.senderId }))
                .toMatchObject({ deliveredLocally: true });
        });

        it('marks the owner row of a message it handed nobody, though its slot recorded another copy meanwhile', async () => {
            const { backend, stores, namespace } = await createStores('undelivered-owner');
            const read = await readAdmittedCompletion(stores.admissionStore);
            await commitSlotRewrite(stores.admissionStore, read, toRecordedRtcCopy(read));
            const undeliveredOwner = toALInboundUndeliveredOwnerMutation(read, read.snapshot.msg, read.snapshot.plan.effective);

            expect(await commitCompletion(stores.admissionStore, read, undeliveredOwner)).toBe('committed');

            expect(await readInboundTestMessageOwner({ backend, namespace, msgId: FIRST.id.msgId, senderId: FIRST.id.senderId }))
                .toMatchObject({ deliveredLocally: false });
        });
    });
}
