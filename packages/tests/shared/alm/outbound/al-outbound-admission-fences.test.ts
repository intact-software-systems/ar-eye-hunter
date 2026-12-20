import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { decodeALOutboundMessageVersion } from '@shared/alm/al-admission-value-validation.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    openIndexedDbAdmissionDatabase
} from '@shared/alm/open-indexed-db-admission-database.ts';
import {
    toALOutboundMessageOwnerKey,
    toALOutboundOriginMessageKey,
    toALOutboundVersionKey,
    type ALOutboundPendingAckRef
} from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import {
    createALOutboundAdmissionStore,
    toALOutboundMessageFence,
    type ALOutboundAdmissionStore,
    type ALOutboundCommitBundle,
    type ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { captureALOutboundPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundMessageReference
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import { computeALOutboundWorkEntry, toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import type { ALOutboundControlAdmission } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { ALOutboundReceiptAdmission } from '@shared/alm/outbound/control/al-outbound-receipt-admission.ts';
import {
    toALOutboundReadCommitFences,
    toALOutboundReadMessageEndBundle
} from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { acceptALOutboundOutsideAudienceNack } from '@shared/alm/outbound/transition-al-outbound-pending-ack.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { readIndexedDbRequest } from '@shared/persistence/indexed-db-request.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../../setup-browser-indexeddb.ts';
import { createPSqlAdmissionTestStorage } from '../../../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import {
    createOutboundCanonicalEntry,
    createOutboundMessage,
    createServerReceipt,
    OUTBOUND_TEST_RECEIPTED_PLANNER,
    readOutboundTestAdmission
} from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../to-test-al-outbound-control-admission.ts';

const ADMISSION_STORE_NAME = 'entries';
const FENCE_NAMESPACE = 'fence';

type FenceStorage = 'memory' | 'indexeddb' | 'pglite';

interface FenceFixture {
    readonly store: ALOutboundAdmissionStore<OutboundTestPayload>;
    readonly backend: ALAdmissionWorkBackend;
    /**
     * Everything a conflicting commit must leave untouched: every admission row of the store. No
     * backend keeps a store-wide revision; an IndexedDB or PostgreSQL row carries its own, so the
     * whole store's rows are the wrote-nothing witness on every backend.
     */
    readonly readAdmissionState: () => Promise<string>;
}

describe.each(['memory', 'indexeddb', 'pglite'] as const)('outbound admission fences over %s', (storage) => {
    it('aborts a changed sender version without a write or a revision bump', async () => {
        // Each message holds a place on its own track, so the two commits share the sender version alone.
        const fixture = await createFenceFixture(storage);
        const winner = await readOutboundTestAdmission({
            store: fixture.store,
            message: createTrackedFenceMessage('version-winner', 'track-winner'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const stale = await readOutboundTestAdmission({
            store: fixture.store,
            message: createTrackedFenceMessage('version-loser', 'track-loser'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });

        expect(await fixture.store.commitBundle(winner)).toBe('committed');
        const before = await fixture.readAdmissionState();
        expect(await fixture.store.commitBundle(stale)).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
        expect(fixture.store.getCommitConflictCounts()).toEqual([{ write: 'bundle', fence: 'sender-version', count: 1 }]);
    });

    it('names the sender version and the version of its message as the fences of a commit that read a shared row', async () => {
        // A message on a track reads rows its sender's other messages share, so its commit fences on both versions.
        const fixture = await createFenceFixture(storage);
        const bundle = await readOutboundTestAdmission({
            store: fixture.store,
            message: createTrackedFenceMessage('fenced', 'track-fenced'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const fences = recordWrittenFences(fixture);

        expect(await fixture.store.commitBundle(bundle)).toBe('committed');

        expect(fences).toEqual([toALOutboundVersionKey(FENCE_NAMESPACE, bundle.senderId), toFenceMessageVersionKey(bundle)]);
    });

    it('names the version of its message alone as the fence of a commit that read no shared row', async () => {
        // Pins a message on no track and under no supersedence key fencing on its sender's version too.
        const fixture = await createFenceFixture(storage);
        const bundle = await readOutboundTestAdmission({
            store: fixture.store,
            message: createOutboundMessage('fenced-alone'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const fences = recordWrittenFences(fixture);

        expect(await fixture.store.commitBundle(bundle)).toBe('committed');

        expect(fences).toEqual([toFenceMessageVersionKey(bundle)]);
    });

    it('writes every fence one commit names, and a fence named again once', async () => {
        const fixture = await createFenceFixture(storage);

        await fixture.backend.write(async (transaction) => {
            await transaction.setFence(`${FENCE_NAMESPACE}:version:first`, 1);
            await transaction.setFence(`${FENCE_NAMESPACE}:version:first`, 2);
            await transaction.setFence(`${FENCE_NAMESPACE}:version:second`, 1);
        });

        expect(await fixture.backend.read(`${FENCE_NAMESPACE}:version:first`, (value) => value)).toBe(2);
        expect(await fixture.backend.read(`${FENCE_NAMESPACE}:version:second`, (value) => value)).toBe(1);
    });

    // A latest-wins row is keyed by its sender (ruled 2026-12-02), so the commit that moves it is the same sender's, and
    // the sender version that commit moved is the fence that aborts the stale one.
    it('aborts a moved supersedence observation without a write or a revision bump', async () => {
        const fixture = await createFenceFixture(storage);
        const stale = await readSupersedingBundle(fixture.store, createSupersedingMessage('sender-a', 1));
        const winner = await readSupersedingBundle(fixture.store, createSupersedingMessage('sender-a', 2));

        expect(await fixture.store.commitBundle(winner)).toBe('committed');
        const before = await fixture.readAdmissionState();
        expect(await fixture.store.commitBundle(stale)).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('aborts a consumed pending admission without a write or a revision bump', async () => {
        const fixture = await createFenceFixture(storage);
        const message = createOutboundMessage('pending-fence');
        const canonicalEntry = createOutboundCanonicalEntry(fixture.store, message, Temporal.Now.instant());
        expect(
            await fixture.store.retainPendingAdmission({
                canonicalEntry,
                creationExpiry: captureALOutboundCreationExpiry(message),
                payload: {
                    kind: 'admit-message',
                    message: toALOutboundMessageReference(fixture.store.canonicalScope, canonicalEntry, message),
                    policy: captureALOutboundPolicy({
                        msg: message,
                        dropReasonCode: undefined,
                        lane: 'volatile',
                        preparedMessages: [{ peer: 'held' }]
                    }),
                    preparedMessages: [{ peer: 'held' }],
                    servedRecipientPeerIds: null
                }
            })
        ).toBe('pending');
        const pending = await readOutboundWorkRow(fixture.backend, 'admit-message');
        const bundle = await readPendingAdmissionBundle({
            store: fixture.store,
            message,
            canonicalEntry,
            pendingAdmission: pending
        });
        // Another owner settles the retained admission between the read and the commit.
        await fixture.backend.workQueue.enqueue({ ...pending, status: EntityStatus.COMPLETED });

        const before = await fixture.readAdmissionState();
        expect(await fixture.store.commitBundle(bundle)).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
        expect(fixture.store.getCommitConflictCounts()).toEqual([
            { write: 'bundle', fence: 'pending-admission', count: 1 }
        ]);
    });

    it('aborts a canonical fact that moved between the read and the commit, and names its fence', async () => {
        const fixture = await createFenceFixture(storage);
        const bundle = await readOutboundTestAdmission({
            store: fixture.store,
            message: createOutboundMessage('canonical-fence'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const write = fixture.backend.write.bind(fixture.backend);
        vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (body, executionExpiresAtMs) => {
            // Another writer lands the message's canonical row after the commit read it absent.
            await fixture.backend.workQueue.enqueue(bundle.canonicalEntry!);
            return await write(body, executionExpiresAtMs);
        });

        expect(await fixture.store.commitBundle(bundle)).toBe('conflict');

        expect(await fixture.backend.workQueue.getItem(bundle.canonicalEntry!.key)).toMatchObject({
            resource: bundle.canonicalEntry!.resource
        });
        expect(fixture.store.getCommitConflictCounts()).toEqual([
            { write: 'bundle', fence: 'canonical-fact', count: 1 }
        ]);
    });

    it('refuses a group whose two bundles write one row, and names its fence', async () => {
        const fixture = await createFenceFixture(storage);
        const bundle = await readOutboundTestAdmission({
            store: fixture.store,
            message: createOutboundMessage('shared-write'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });

        const before = await fixture.readAdmissionState();
        expect(await fixture.store.commitBundles([bundle, bundle])).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
        expect(fixture.store.getCommitConflictCounts()).toEqual([
            { write: 'bundle', fence: 'shared-write', count: 1 }
        ]);
    });

    it('aborts a moved control owner without a write or a revision bump, and refuses the control on its next attempt', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store);
        const write = fixture.backend.write.bind(fixture.backend);
        let before = '';
        vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation) => {
            // Another owner claims the message between the control read and its conditional write.
            await write(async (transaction) => {
                await transaction.set(toALOutboundMessageOwnerKey(FENCE_NAMESPACE, message.id.msgId), 'intruder');
            });
            before = await fixture.readAdmissionState();
            return await write(operation);
        });

        expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, Date.now()), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL control has no retained outbound message obligation'
        });

        expect(await fixture.readAdmissionState()).toBe(before);
        expect(fixture.store.getCommitConflictCounts()).toEqual([
            { write: 'control-admission', fence: 'message-version', count: 1 }
        ]);
    });

    it.each(['control', 'send'] as const)(
        'commits a control of one message while a %s of another message of its sender lands between its read and its write',
        async (sibling) => {
            const fixture = await createFenceFixture(storage);
            const control = createFenceControlAdmission(fixture);
            const message = await seedControlObligation(fixture.store);
            const other = await seedControlObligation(fixture.store);
            const write = fixture.backend.write.bind(fixture.backend);
            vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation) => {
                expect(await commitSiblingOf(fixture, control, { sibling, other })).toBe('committed');
                return await write(operation);
            });

            expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, Date.now()), 'peer', undefined))).toEqual({
                kind: 'committed'
            });

            expect((await fixture.store.readReceiptState(toFenceReceipt(message)))?.ackedPeerIds).toEqual(['peer-1']);
        }
    );

    it('commits a server receipt of one message at once while a send of another message of its sender lands before each of its writes', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store, undefined, 'receiver');
        const receipts = new ALOutboundReceiptAdmission<OutboundTestPayload>({
            admissionStore: fixture.store,
            clock: { nowMs: Date.now },
            settlements: () => {},
            diagnostics: undefined,
            pendingControls: control
        });
        const write = fixture.backend.write.bind(fixture.backend);
        let siblingCommitting = false;
        let siblingsLanded = 0;
        vi.spyOn(fixture.backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) => {
            if (!siblingCommitting) {
                siblingCommitting = true;
                expect(await commitSiblingOf(fixture, control, { sibling: 'send', other: message })).toBe('committed');
                siblingCommitting = false;
                siblingsLanded += 1;
            }
            return await write(operation, executionExpiresAtMs);
        });

        const receipt = createServerReceipt({
            message,
            phase: 'admitted',
            expectedRecipientPeerIds: ['peer-1'],
            answer: {
                controlMsgId: `receipt-admitted-${message.id.msgId}`,
                confirmedRecipientPeerIds: ['peer-1']
            }
        });
        expect(await receipts.admit(receipt, Date.now())).toEqual({ kind: 'committed' });

        expect(siblingsLanded).toBe(1);
        expect((await fixture.store.readReceiptState(toFenceReceipt(message)))?.ackedPeerIds).toEqual(['peer-1']);
    });

    it('commits a send of one message decided before a control of another message of its sender committed', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store);
        const send = await readOutboundTestAdmission({
            store: fixture.store,
            message: createOutboundMessage('decided-before-the-control'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });

        expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, Date.now()), 'peer', undefined))).toEqual({ kind: 'committed' });

        expect(await fixture.store.commitBundle(send)).toBe('committed');
    });

    it('aborts a control whose message a commit of its sender wrote between its read and its write', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store);
        const write = fixture.backend.write.bind(fixture.backend);
        let before = '';
        vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation) => {
            expect(await commitRecipientOutside(fixture.store, message, 'peer-1')).toBe('committed');
            before = await fixture.readAdmissionState();
            return await write(operation);
        });

        // The next in-call attempt reads the moved message afresh: the ACK now confirms no peer the receipt waits on.
        expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, Date.now()), 'peer', undefined))).toEqual({
            kind: 'rejected',
            reason: 'AL acknowledgement confirms no peer of the pending outbound receipt'
        });

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('aborts a commit of a message decided before a control of that message committed', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store);
        const decided = toALOutboundReadMessageEndBundle<OutboundTestPayload>(
            message,
            await fixture.store.readRepairMessage(message.id.msgId, (planned) => ({
                msg: planned,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }))
        );
        expect(await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(message, Date.now()), 'peer', undefined))).toEqual({ kind: 'committed' });
        const before = await fixture.readAdmissionState();

        expect(await fixture.store.commitBundle(decided)).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('refuses a bundle that writes a row of another message, and writes nothing', async () => {
        const fixture = await createFenceFixture(storage);
        const message = await seedControlObligation(fixture.store);
        const other = createOutboundMessage('another-message');
        const bundle = await readOutboundTestAdmission({
            store: fixture.store,
            message: other,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const before = await fixture.readAdmissionState();

        await expect(fixture.store.commitBundle({
            ...bundle,
            mutations: [...bundle.mutations, { kind: 'delete-pending-ack', ...toFenceReceipt(message) }]
        })).rejects.toThrow(`An outbound bundle of ${other.id.msgId} writes a delete-pending-ack row outside its fences`);

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('refuses a bundle without its sender fence that writes a row its sender\'s messages share, and writes nothing', async () => {
        const fixture = await createFenceFixture(storage);
        const message = await seedControlObligation(fixture.store);
        const read = await fixture.store.readRepairMessage(message.id.msgId, (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: []
        }));
        const before = await fixture.readAdmissionState();

        await expect(fixture.store.commitBundle({
            senderId: message.id.senderId,
            ...toALOutboundReadCommitFences(toFenceReceipt(message), read),
            fencesSender: false,
            mutations: [{
                kind: 'set-sent-position',
                namespace: 'ordering-head',
                trackKey: 'track',
                recipientPeerId: 'peer-1',
                seq: 1,
                expireAtTimestamp: Date.now() + 30_000
            }],
            durableEffects: [],
            endedTimeoutEffectIds: [],
            endedSends: []
        })).rejects.toThrow(
            `An outbound bundle of ${message.id.msgId} writes a set-sent-position row outside its fences`
        );

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('refuses a shared position without the sender fence over a floor the bundle writes back unchanged', async () => {
        const fixture = await createFenceFixture(storage);
        const message = await seedControlObligation(fixture.store);
        const read = await fixture.store.readRepairMessage(message.id.msgId, (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: []
        }));
        const floor = { pendingReportSeqs: [{ seq: 2, expiresAtMs: Date.now() + 30_000 }] };
        const expireAtTimestamp = Date.now() + 30_000;
        const before = await fixture.readAdmissionState();

        await expect(fixture.store.commitBundle({
            senderId: message.id.senderId,
            ...toALOutboundReadCommitFences(toFenceReceipt(message), read),
            fencesSender: false,
            mutations: [
                {
                    kind: 'set-sent-position',
                    namespace: 'ordering-head',
                    trackKey: 'track',
                    recipientPeerId: 'peer-1',
                    seq: 1,
                    expireAtTimestamp
                },
                { kind: 'set-room-sent-floor', trackKey: 'track', observed: floor, value: floor, expireAtTimestamp }
            ],
            durableEffects: [],
            endedTimeoutEffectIds: [],
            endedSends: []
        })).rejects.toThrow(
            `An outbound bundle of ${message.id.msgId} writes a set-sent-position row outside its fences`
        );

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('aborts a moved control effect without a write or a revision bump', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store, { orderingKey: 'stream', epoch: 1, seq: 3 });
        // A relay's retransmit requests from two positions of the track name the same repair-hint effect, so the
        // second observes what the first wrote.
        // The commit wrote the hint row, so it names it.
        expect(await control.admit(toTestALOutboundControlAdmission(toRepairControl(message, 2, Date.now()), 'peer', undefined))).toEqual({
            kind: 'committed',
            writtenRepairHintEffectId: expect.stringMatching(`^repair-hint:${message.id.msgId}:`)
        });
        const repairWork = await readOutboundWorkRow(fixture.backend, 'repair-hint');
        const write = fixture.backend.write.bind(fixture.backend);
        let before = '';
        vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation) => {
            // Another owner settles the repair the control forwards between its read and its write.
            await fixture.backend.workQueue.enqueue({ ...repairWork, status: EntityStatus.COMPLETED });
            before = await fixture.readAdmissionState();
            return await write(operation);
        });
        const afterLostAttempt = readStateBeforeNextWrite(fixture, write);

        // The next in-call attempt reads the settled repair afresh and commits, writing no hint row of its own.
        expect(await control.admit(toTestALOutboundControlAdmission(toRepairControl(message, 3, Date.now()), 'peer', undefined))).toStrictEqual({
            kind: 'committed',
            writtenRepairHintEffectId: undefined
        });

        expect(afterLostAttempt()).toBe(before);
    });

    it('aborts a not-yet-in-sync NACK whose retry effect moved, writing neither the NACK nor its retry', async () => {
        const fixture = await createFenceFixture(storage);
        const control = createFenceControlAdmission(fixture);
        const message = await seedControlObligation(fixture.store);
        const write = fixture.backend.write.bind(fixture.backend);
        let before = '';
        vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation) => {
            // Another owner writes the retry's own effect row between the NACK's read and its write.
            await fixture.backend.workQueue.enqueue(toRetryEffectEntry(message.id.msgId, Date.now()));
            before = await fixture.readAdmissionState();
            return await write(operation);
        });
        const afterLostAttempt = readStateBeforeNextWrite(fixture, write);

        // The next in-call attempt observes the row the other owner wrote and commits the NACK with its retry.
        expect(
            await control.admit(toTestALOutboundControlAdmission(toNotYetInSyncNack(message, Date.now()), 'peer', {
                maxAttempts: 3,
                retryDelayMs: 0,
                expireAtTimestamp: Date.now() + 60_000
            }))
        ).toEqual({ kind: 'committed' });

        expect(afterLostAttempt()).toBe(before);
        expect(fixture.store.getCommitConflictCounts()).toEqual([
            { write: 'control-admission', fence: 'observed-work', count: 1 }
        ]);
    });

    it('a repair dispatch decided before the message ended conflicts, and decided again it is refused', async () => {
        const fixture = await createFenceFixture(storage);
        const message = createOutboundMessage('ended-before-repair');
        const planner: ALOutboundPlanner<OutboundTestPayload> = (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ text: planned.id.msgId }]
        });
        expect(
            await fixture.store.commitBundle(
                await readOutboundTestAdmission({
                    store: fixture.store,
                    message,
                    creationNow: () => Temporal.Now.instant(),
                    clock: { nowMs: () => Date.now() },
                    planner
                })
            )
        ).toBe('committed');
        const decideRepair = async () => {
            const read = await fixture.store.readOutgoingMessage({
                msg: message,
                planner,
                observedCanonicalEntry: undefined,
                intent: 'repair',
                stampsAppliedSupersedence: false
            });
            return computeALOutboundDispatch({
                read,
                outboxEntry: createOutboundCanonicalEntry(fixture.store, read.msg, Temporal.Now.instant()),
                dispatchAtMs: Date.now(),
                intent: 'repair',
                phase: 'immediate',
                options: { attemptIdentity: 'decided-before-the-end' }
            });
        };
        const decided = await decideRepair();
        const repairRead = await fixture.store.readRepairMessage(message.id.msgId, planner);

        expect(await fixture.store.commitBundle(toALOutboundReadMessageEndBundle(message, repairRead))).toBe('committed');
        expect(await fixture.store.commitBundle(decided.bundle!)).toBe('conflict');
        for (const effect of decided.bundle!.durableEffects) {
            expect(await fixture.backend.workQueue.getItem(toALOutboundWorkKey(FENCE_NAMESPACE, effect.effectId))).toBeUndefined();
        }
        expect((await decideRepair()).verdict).toMatchObject({ kind: 'skipped', reason: 'message-ended' });
    });

    it('a receipt retry decided before the message ended conflicts, and decided again writes no frame and leaves the kept receipt row as it was', async () => {
        const fixture = await createFenceFixture(storage);
        const message = createOutboundMessage('ended-before-receipt-retry');
        expect(
            await fixture.store.commitBundle(
                await readOutboundTestAdmission({
                    store: fixture.store,
                    message,
                    creationNow: () => Temporal.Now.instant(),
                    clock: { nowMs: () => Date.now() },
                    planner: OUTBOUND_TEST_RECEIPTED_PLANNER
                })
            )
        ).toBe('committed');
        const decideRetry = async () => {
            const read = await fixture.store.readOutgoingMessage({
                msg: message,
                planner: OUTBOUND_TEST_RECEIPTED_PLANNER,
                observedCanonicalEntry: undefined,
                intent: 'repair',
                stampsAppliedSupersedence: false
            });
            return computeALOutboundDispatch({
                read,
                outboxEntry: createOutboundCanonicalEntry(fixture.store, read.msg, Temporal.Now.instant()),
                dispatchAtMs: Date.now(),
                intent: 'repair',
                phase: 'immediate',
                options: { attemptIdentity: 'receipt-retry-decided-before-the-end' }
            });
        };
        const decided = await decideRetry();
        expect(decided.bundle!.mutations.map((mutation) => mutation.kind)).toContain('set-pending-ack');
        const repairRead = await fixture.store.readRepairMessage(message.id.msgId, OUTBOUND_TEST_RECEIPTED_PLANNER);

        expect(await fixture.store.commitBundle(toALOutboundReadMessageEndBundle(message, repairRead))).toBe('committed');
        expect(await fixture.store.commitBundle(decided.bundle!)).toBe('conflict');
        // Its send rows are the frame it would write; its timer may share the admission's id, which the end completed.
        for (const effect of decided.bundle!.durableEffects.filter((written) => written.payload.kind === 'send-prepared')) {
            expect(await fixture.backend.workQueue.getItem(toALOutboundWorkKey(FENCE_NAMESPACE, effect.effectId))).toBeUndefined();
        }
        expect(repairRead.pendingAck).toBeDefined();
        expect(await fixture.store.readReceiptState({ originPeerId: message.id.senderId, msgId: message.id.msgId }))
            .toEqual(repairRead.pendingAck);
        const again = await decideRetry();
        expect(again.verdict).toMatchObject({ kind: 'skipped', reason: 'message-ended' });
        expect(again.bundle).toBeUndefined();
    });

    it('commits two receipt controls of one sender decided on one read of its version, each on its own version', async () => {
        // Pins every receipt control of every message conflicting on its sender's one version row.
        const fixture = await createFenceFixture(storage);
        const controls = [createFenceReceiptControl('receipt-first'), createFenceReceiptControl('receipt-second')];
        const bundles: ALOutboundCommitBundle<OutboundTestPayload>[] = [];
        for (const control of controls) {
            bundles.push(await readReceiptControlBundle(fixture.store, control));
        }

        for (const bundle of bundles) {
            expect(await fixture.store.commitBundle(bundle)).toBe('committed');
        }

        expect(await fixture.backend.read(toALOutboundVersionKey(FENCE_NAMESPACE, 'server'), (value) => value)).toBeUndefined();
        for (const control of controls) {
            expect(await readFenceMessageVersion(fixture, control)).toBe(1);
        }
    });

    it('aborts the second commit of one receipt control decided on the same read, on that control\'s own version', async () => {
        // Pins a second writer of one control (an ended work claimed twice; a replay beside its dequeue) writing over the
        // first, now that only the control's own version stands between them.
        const fixture = await createFenceFixture(storage);
        const control = createFenceReceiptControl('receipt-twice');
        const first = await readReceiptControlBundle(fixture.store, control);
        const second = await readReceiptControlBundle(fixture.store, control);
        expect(second.fencesSender, 'the second commit fences its control alone').toBe(false);

        expect(await fixture.store.commitBundle(first)).toBe('committed');
        const before = await fixture.readAdmissionState();
        expect(await fixture.store.commitBundle(second)).toBe('conflict');

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('commits a group that fences no sender although its bundles read different versions of it', async () => {
        // Pins a group of own-message fences refused for an expected sender version no write of it checks.
        const fixture = await createFenceFixture(storage);
        const first = await readReceiptControlBundle(fixture.store, createFenceReceiptControl('receipt-before'));
        expect(await fixture.store.commitBundle(await readServerTrackedBundle(fixture.store, 'server-event'))).toBe('committed');
        const second = await readReceiptControlBundle(fixture.store, createFenceReceiptControl('receipt-after'));
        expect([first.fencesSender, second.fencesSender]).toEqual([false, false]);
        expect(second.expectedVersion).not.toBe(first.expectedVersion);

        expect(await fixture.store.commitBundles([first, second])).toBe('committed');

        expect(await readFenceMessageVersion(fixture, createFenceReceiptControl('receipt-before'))).toBe(1);
        expect(await readFenceMessageVersion(fixture, createFenceReceiptControl('receipt-after'))).toBe(1);
        expect(await fixture.backend.read(toALOutboundVersionKey(FENCE_NAMESPACE, 'server'), (value) => value)).toMatchObject({
            version: second.expectedVersion
        });
    });

    it('refuses a group that mixes bundles that fence the sender with bundles that do not', async () => {
        // Pins the store's invariant that one write takes one sender fence: the admission parts a mixed group first.
        const fixture = await createFenceFixture(storage);
        const tracked = await readServerTrackedBundle(fixture.store, 'server-event');
        const receipt = await readReceiptControlBundle(fixture.store, createFenceReceiptControl('receipt-beside'));
        expect([tracked.fencesSender, receipt.fencesSender]).toEqual([true, false]);
        expect(receipt.expectedVersion).toBe(tracked.expectedVersion);
        const before = await fixture.readAdmissionState();

        await expect(fixture.store.commitBundles([tracked, receipt])).rejects.toThrow(TypeError);

        expect(await fixture.readAdmissionState()).toBe(before);
    });

    it('commits each message alone when the sender version moves between a group\'s reads and its write', async () => {
        const fixture = await createFenceFixture(storage);
        const admission = createFenceDispatchAdmission(fixture);
        const commitBundles = fixture.store.commitBundles.bind(fixture.store);
        const groupCommit = vi.spyOn(fixture.store, 'commitBundles').mockImplementationOnce(async (bundles) => {
            // Another send of the same sender, on a track of its own, commits after the group read its version.
            const interleaved = await readOutboundTestAdmission({
                store: fixture.store,
                message: createTrackedFenceMessage('interleaved', 'track-interleaved'),
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() }
            });
            expect(await commitBundles([interleaved])).toBe('committed');
            return await commitBundles(bundles);
        });

        // Each member holds a place on its own track, so the group fences on the sender version the send moves.
        const results = await admission.commitAll(
            ['group-first', 'group-second'].map((resourceId) => toFenceSendDispatch(createTrackedFenceMessage(resourceId, `track-${resourceId}`)))
        );

        expect(await groupCommit.mock.results[0]?.value).toBe('conflict');
        expect(results.map((result) => result.computed.verdict.kind)).toEqual(['admitted', 'admitted']);
        for (const result of results) {
            expect(await fixture.store.hasSentMessageAdmission(result.computed.msg!.id.msgId)).toBe(true);
        }
    });
});

async function createFenceFixture(storage: FenceStorage): Promise<FenceFixture> {
    const namespace = FENCE_NAMESPACE;
    const fixture = storage === 'memory'
        ? createInMemoryFenceBackend()
        : storage === 'pglite'
        ? await createPGliteFenceBackend(namespace)
        : createIndexedDbFenceBackend(`fence-${crypto.randomUUID()}`);
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: namespace,
        namespace,
        decodePrepared: decodeOutboundTestPayload,
        backend: fixture.backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    await store.ready();
    return { ...fixture, store };
}

/**
 * PostgreSQL keeps no store-wide revision row: every admission row carries its own, and a callback
 * that returns without mutating writes nothing at all. The whole namespace with those per-row
 * revisions is therefore the same witness the other two backends' whole-store fingerprint is.
 */
async function createPGliteFenceBackend(namespace: string): Promise<Omit<FenceFixture, 'store'>> {
    const { sql, repository } = await createPSqlAdmissionTestStorage();
    return {
        backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }),
        readAdmissionState: async () => toAdmissionStateFingerprint(await repository.findAllEntries(namespace))
    };
}

function createInMemoryFenceBackend(): Omit<FenceFixture, 'store'> {
    const state: ALAdmissionMemoryState = createInMemoryALAdmissionState();
    return {
        backend: new InMemoryAdmissionBackend(state, Date.now),
        readAdmissionState: async () => toAdmissionStateFingerprint([...state.data.values()])
    };
}

function createIndexedDbFenceBackend(dbName: string): Omit<FenceFixture, 'store'> {
    return {
        backend: new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName,
            storeName: ADMISSION_STORE_NAME,
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        readAdmissionState: async () => await readIndexedDbAdmissionState(dbName)
    };
}

async function readIndexedDbAdmissionState(dbName: string): Promise<string> {
    const db = await openIndexedDbAdmissionDatabase({
        dbName,
        storeName: ADMISSION_STORE_NAME,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {}
    });
    try {
        const rows: readonly AdmissionStateRow[] = await readIndexedDbRequest(
            db.transaction(ADMISSION_STORE_NAME, 'readonly').objectStore(ADMISSION_STORE_NAME).getAll()
        );
        return toAdmissionStateFingerprint(rows);
    }
    finally {
        db.close();
    }
}

interface AdmissionStateRow {
    readonly key: string;
}

/** Every row carries its own revision, so the sorted rows are the whole wrote-nothing witness. */
function toAdmissionStateFingerprint(rows: readonly AdmissionStateRow[]): string {
    return JSON.stringify(rows.toSorted((left, right) => left.key.localeCompare(right.key)));
}

/** A committed message the receiver still owes an acknowledgement for: what a control admission needs. */
async function seedControlObligation(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    ordering?: ALMessage['ordering'],
    mode: 'hop' | 'receiver' = 'hop'
): Promise<ALMessage> {
    const created = createOutboundMessage('control-fence');
    const message = ordering === undefined ? created : { ...created, ordering };
    const admission = await readOutboundTestAdmission({
        store: store,
        message: message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    const committed = await store.commitBundle({
        ...admission,
        mutations: [...admission.mutations, {
            kind: 'set-pending-ack',
            originPeerId: message.id.senderId,
            snapshot: {
                msgId: message.id.msgId,
                mode,
                expectedPeerIds: ['peer-1'],
                ackedPeerIds: [],
                outsideAudiencePeerIds: [],
                refusedPeers: [],
                timeoutMs: 2_000,
                maxAttempts: 3,
                attempts: 0,
                deadlineAtMs: Date.now() + 2_000,
                firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
            },
            expireAtTimestamp: Date.now() + 30_000
        }]
    });
    expect(committed).toBe('committed');
    return message;
}

function toDeliveredAck(message: ALMessage, observedAtMs: number): ALMessage {
    return newALAckControlMessage(
        {
            v: 4,
            msgId: `${message.id.msgId}-ack`,
            senderId: 'peer-1',
            ts: observedAtMs,
            traceId: 'trace-al-outbound-admission-fences'
        },
        toTestALAckPayload({
            fromPeerId: 'peer-1',
            toPeerId: message.id.senderId,
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: 'peer-1',
            status: 'delivered',
            observedAtEpochMs: observedAtMs,
            carrier: 'ws'
        })
    );
}

function toFenceReceipt(message: ALMessage): ALOutboundPendingAckRef {
    return { originPeerId: message.id.senderId, msgId: message.id.msgId };
}

/** A commit of the message's own receipt row under both of its fences: the recipient recorded outside the receipt. */
async function commitRecipientOutside(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    message: ALMessage,
    recipientPeerId: string
): Promise<'committed' | 'conflict' | 'expired'> {
    const receipt = toFenceReceipt(message);
    const { clientRecord, messageVersion, pending, stored } = await store.readReceiptAdmission(receipt);
    if (pending === undefined || stored === undefined) {
        throw new Error('the seeded message has no receipt row');
    }
    return await store.commitBundle({
        senderId: receipt.originPeerId,
        expectedVersion: clientRecord?.version,
        fencesSender: true,
        message: toALOutboundMessageFence(receipt, messageVersion, stored.reference.expiresAtMs),
        mutations: [{
            kind: 'set-pending-ack',
            originPeerId: receipt.originPeerId,
            snapshot: acceptALOutboundOutsideAudienceNack(pending, recipientPeerId),
            expireAtTimestamp: stored.reference.expiresAtMs
        }],
        durableEffects: [],
        endedTimeoutEffectIds: [],
        endedSends: []
    });
}

interface FenceSiblingCommit {
    readonly sibling: 'control' | 'send';
    /** A committed message of the same sender, whose receipt a sibling control acknowledges. */
    readonly other: ALMessage;
}

/** A commit of the sender that writes none of the rows of the message under test: an ACK of another one, or a send. */
async function commitSiblingOf(
    fixture: FenceFixture,
    control: ALOutboundControlAdmission<OutboundTestPayload>,
    commit: FenceSiblingCommit
): Promise<'committed' | 'conflict' | 'expired'> {
    if (commit.sibling === 'control') {
        const admitted = await control.admit(toTestALOutboundControlAdmission(toDeliveredAck(commit.other, Date.now()), 'peer', undefined));
        return admitted.kind === 'committed' ? 'committed' : 'conflict';
    }
    return await fixture.store.commitBundle(
        await readOutboundTestAdmission({
            store: fixture.store,
            message: createOutboundMessage('sibling-send'),
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        })
    );
}

/** The dispatch admission alone: the reads, fences and fallback of a group, without the work engine of an owner. */
function createFenceDispatchAdmission(fixture: FenceFixture): ALOutboundDispatchAdmission<OutboundTestPayload> {
    const admission = new ALOutboundDispatchAdmission<OutboundTestPayload>({
        transactionTimings: undefined,
        lane: 'durable',
        admissionStore: fixture.store,
        toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
        decodePreparedMessage: decodeOutboundTestPayload,
        clock: { nowMs: Date.now },
        signAdmittedMessage: undefined,
        diagnostics: undefined,
        settlements: () => {}
    });
    onTestFinished(() => admission.dispose());
    return admission;
}

function toFenceSendDispatch(msg: ALMessage): ALOutboundDispatchAdmission.Input<OutboundTestPayload> {
    return {
        msg,
        batchPredecessorSeqs: [],
        planner: (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ text: planned.id.msgId }]
        }),
        intent: 'enqueue',
        phase: 'immediate',
        origin: 'send',
        options: { explicitPlan: false },
        repairHint: undefined
    };
}

/**
 * The admission state as the write after the one a test already queued finds it: what a lost attempt left for the
 * control's next attempt. Undefined until that write runs.
 */
function readStateBeforeNextWrite(
    fixture: FenceFixture,
    write: FenceFixture['backend']['write']
): () => string | undefined {
    let state: string | undefined;
    vi.spyOn(fixture.backend, 'write').mockImplementationOnce(async (operation, deadline) => {
        state = await fixture.readAdmissionState();
        return await write(operation, deadline);
    });
    return () => state;
}

function createFenceControlAdmission(fixture: FenceFixture): ALOutboundControlAdmission<OutboundTestPayload> {
    return createTestALOutboundControlAdmission({
        admissionStore: fixture.store,
        workQueue: fixture.backend.workQueue,
        nowMs: Date.now,
        carrier: 'ws',
        recipientAuthentication: { kind: 'carrier' }
    });
}

/** A relay's retransmit request for an owned child it could not reach, sent when its track expects `expectedSeq`. */
function toRepairControl(message: ALMessage, expectedSeq: number, observedAtEpochMs: number): ALMessage {
    return newALRepairControlMessage(
        {
            v: 4,
            msgId: `${message.id.msgId}-retransmit-${expectedSeq}`,
            senderId: 'peer-1',
            ts: observedAtEpochMs,
            traceId: 'trace-al-outbound-admission-fences'
        },
        {
            fromPeerId: 'peer-1',
            toPeerId: message.id.senderId,
            msgId: message.id.msgId,
            reason: 'retransmit',
            observedAtEpochMs,
            orderingKey: toALOrderingTrackKey(message)!,
            expectedSeq,
            missingRanges: []
        }
    );
}

/** A recipient's answer that it is not yet in sync with `message`. */
function toNotYetInSyncNack(message: ALMessage, observedAtEpochMs: number): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `${message.id.msgId}-not-yet-in-sync`,
            senderId: 'peer-1',
            ts: observedAtEpochMs,
            traceId: 'trace-al-outbound-admission-fences'
        },
        toTestALNackPayload({
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: message.id.senderId,
            msgId: message.id.msgId,
            reason: 'not-yet-in-sync',
            observedAtEpochMs
        })
    );
}

/** The queue row the first not-yet-in-sync retry of `msgId` writes, as a foreign owner already wrote it. */
function toRetryEffectEntry(msgId: string, nowMs: number): ResourceEntry {
    return computeALOutboundWorkEntry({
        namespace: FENCE_NAMESPACE,
        effectId: toALOutboundEffectId(['nack-retry', msgId, 'not-yet-in-sync', 1]),
        payload: { kind: 'nack-retry', msgId, reason: 'not-yet-in-sync' },
        observedAtMs: nowMs,
        retryAtMs: nowMs,
        expireAtTimestamp: nowMs + 60_000
    });
}

/** A message that states the first sequence of a track of its own: its commit reads rows its sender's messages share. */
function createTrackedFenceMessage(resourceId: string, orderingKey: string): ALMessage {
    return { ...createOutboundMessage(resourceId), ordering: { orderingKey, epoch: 1, seq: 1 } };
}

/** Every fence key the backend's next writes set, in the order they set them. */
function recordWrittenFences(fixture: FenceFixture): readonly string[] {
    const fences: string[] = [];
    const write = fixture.backend.write.bind(fixture.backend);
    vi.spyOn(fixture.backend, 'write').mockImplementation(async (operation, executionExpiresAtMs) =>
        await write(async (transaction) => {
            const setFence = transaction.setFence.bind(transaction);
            vi.spyOn(transaction, 'setFence').mockImplementation(async (key, value, expireAtTimestamp) => {
                fences.push(key);
                await setFence(key, value, expireAtTimestamp);
            });
            return await operation(transaction);
        }, executionExpiresAtMs)
    );
    return fences;
}

function toFenceMessageVersionKey(bundle: ALOutboundCommitBundle<OutboundTestPayload>): string {
    return toALOutboundOriginMessageKey({
        row: 'msg-version',
        namespace: FENCE_NAMESPACE,
        originPeerId: bundle.message.originPeerId,
        msgId: bundle.message.msgId
    });
}

/** The WS server's receipt control `controlMsgId` to the origin of one message, as its aggregation builds it. */
function createFenceReceiptControl(controlMsgId: string): ALMessage {
    const receipt = createServerReceipt({
        message: createOutboundMessage('receipt-subject'),
        phase: 'admitted',
        expectedRecipientPeerIds: ['peer-1'],
        answer: {
            controlMsgId,
            confirmedRecipientPeerIds: []
        }
    });
    return { ...receipt, constraints: { expiresAtMs: Date.now() + 30_000 } };
}

/** A receipt control admitted with the receipt's plan: a durable row whose immediate phase sends nothing. */
async function readReceiptControlBundle(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    control: ALMessage
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    return await readOutboundTestAdmission({
        store,
        message: control,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
    });
}

/** A message of the receipts' sender stating the first sequence of a track of its own: its commit fences that sender. */
async function readServerTrackedBundle(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    resourceId: string
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    const tracked = createTrackedFenceMessage(resourceId, `track-${resourceId}`);
    return await readOutboundTestAdmission({
        store,
        message: { ...tracked, id: { ...tracked.id, senderId: 'server' } },
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
}

async function readFenceMessageVersion(fixture: FenceFixture, message: ALMessage): Promise<number | undefined> {
    const key = toALOutboundOriginMessageKey({
        row: 'msg-version',
        namespace: FENCE_NAMESPACE,
        originPeerId: message.id.senderId,
        msgId: message.id.msgId
    });
    return await fixture.backend.read(key, (value) => decodeALOutboundMessageVersion(value, message.id.msgId).version);
}

function createSupersedingMessage(senderId: string, sequence: number): ALMessage {
    const message = createOutboundMessage(`superseding-${sequence}`);
    return { ...message, id: { ...message.id, senderId }, ordering: { orderingKey: 'shared-topic', seq: sequence } };
}

async function readSupersedingBundle(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    message: ALMessage
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    return await readOutboundTestAdmission({
        store: store,
        message: message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ text: msg.id.msgId }],
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'shared-topic' }
        })
    });
}

async function readOutboundWorkRow(backend: ALAdmissionWorkBackend, kind: string): Promise<ResourceEntry> {
    const rows = await Promise.all(
        (await backend.workQueue.getAllKeys()).map((key) => backend.workQueue.getItem(key))
    );
    const found = rows.find((row) => row?.resource.includes(`"kind":"${kind}"`));
    if (!found) {
        throw new Error(`Expected a retained ${kind} work row`);
    }
    return found;
}

interface PendingAdmissionBundleInput {
    readonly store: ALOutboundAdmissionStore<OutboundTestPayload>;
    readonly message: ALMessage;
    readonly canonicalEntry: ResourceEntry;
    readonly pendingAdmission: ResourceEntry;
}

async function readPendingAdmissionBundle(
    input: PendingAdmissionBundleInput
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    const read = await input.store.readOutgoingMessage({
        msg: input.message,
        planner: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ peer: 'held' }]
        }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
    const computed = computeALOutboundDispatch({
        read,
        outboxEntry: input.canonicalEntry,
        dispatchAtMs: Date.now(),
        intent: 'enqueue',
        phase: 'immediate',
        options: { pendingAdmission: input.pendingAdmission }
    });
    if (!computed.bundle) {
        throw new Error(`Expected a pending admission bundle, received ${computed.verdict.kind}`);
    }
    return computed.bundle;
}
