import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    newALBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionStoredValue
} from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALOutboundCapturedPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    captureALOutboundCreationExpiry,
    toALOutboundCanonicalKey,
    toALOutboundIdentityEntry,
    toALOutboundIdentityKey,
    toALOutboundMessageReference
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type Key, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type {
    CapturedWsRecipientEligibilityInputDto,
    WsCapturedRecipientEligibilityFilter
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
/** No retention beyond the message's own deadline, so its sent admission expires exactly with it. */
const ADMISSION_ENDS_AT_DEADLINE = normalizeALRuntimeStoreRetention({ ephemeralTtlMs: 0, repositoryTtlMs: 0 });

describe('WS first dequeue authority', () => {
    it.each(['canonical-with-identity', 'canonical-without-identity', 'raw-with-identity', 'raw-without-proof'] as const)(
        'rejects %s before capturing admission or sending',
        async (shape) => {
            const fixture = createFixture();
            const message = createMessage(shape.startsWith('canonical') ? 'broadcast' : 'unicast');
            const raw = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
            expect(decodePersistedALMessage(raw.resource)).toEqual(message);
            const entry = shape.startsWith('canonical')
                ? { ...raw, key: toALOutboundCanonicalKey(fixture.stores.admissionStore.canonicalScope, message) }
                : raw;
            if (shape === 'canonical-with-identity' || shape === 'raw-with-identity') {
                await fixture.stores.workQueue.enqueue(toALOutboundIdentityEntry(
                    toALOutboundMessageReference(fixture.stores.admissionStore.canonicalScope, entry, message),
                    entry,
                    captureALOutboundCreationExpiry(message)
                ));
            }
            await fixture.stores.workQueue.enqueue(entry);
            await fixture.engine.runOnce();
            await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.NON_RETRYABLE);
            expect(fixture.native.sent).toEqual([]);
            expect(await fixture.stores.admissionStore.hasSentMessageAdmission(message.id.msgId)).toBe(false);
        }
    );

    it.each(['colliding-raw', 'canonical-without-identity', 'canonical-with-identity'] as const)(
        'validates superseded %s before deciding that no send is needed',
        async (shape) => {
            const fixture = createFixture();
            const older: ALMessage = {
                ...createMessage('unicast'),
                ordering: { seq: 1 },
                qos: {
                    durability: { algo: 'local-outbox' },
                    supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'snapshot' } }
                }
            };
            const admitted = await fixture.service.enqueueOutboxIfAbsent(older, {
                admittedAudience: [],
                admittedConnectionGenerationIds: undefined,
                recipientScope: SCOPE
            });
            expect(admitted.verdict.kind).toBe('admitted');
            const canonical = admitted.entries[0]!;
            const newer: ALMessage = { ...older, id: { ...older.id, msgId: `newer-${older.id.msgId}` }, ordering: { seq: 2 } };
            expect(
                (await fixture.service.enqueueOutboxIfAbsent(newer, {
                    admittedAudience: [],
                    admittedConnectionGenerationIds: undefined,
                    recipientScope: SCOPE
                })).verdict.kind
            ).toBe('admitted');
            expect(await fixture.stores.admissionStore.readMessageSupersedence([older])).toEqual([{ status: 'fulfilled', value: true }]);
            await fixture.engine.runOnce();
            await expect.poll(async () => (await fixture.stores.workQueue.getItem(canonical.key))?.status).toBe(EntityStatus.COMPLETED);
            const completed = await fixture.stores.workQueue.getItem(canonical.key);
            if (!completed || completed.key.topicId !== 'AL_OUTBOUND_MESSAGE') {
                throw new Error('Missing admitted canonical row');
            }

            const observed = shape === 'colliding-raw'
                ? QueueBoxUtilities.toResourceEntryFromMsg(older, EnqueuedType.WS_OUTBOX, Temporal.Now.instant())
                : { ...completed, status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } };
            if (shape === 'colliding-raw') {
                await fixture.stores.workQueue.enqueue(observed);
            }
            else {
                await fixture.stores.workQueue.replaceIfObserved(completed, observed);
            }
            if (shape === 'canonical-without-identity') {
                await fixture.stores.workQueue.removeItem(toALOutboundIdentityKey(canonical.key));
            }

            fixture.engine.wakeAfterExternalWrite(new Set([EnqueuedType.WS_OUTBOX]));
            await fixture.engine.runOnce();
            await expect.poll(async () => (await fixture.stores.workQueue.getItem(observed.key))?.status)
                .toBe(shape === 'canonical-with-identity' ? EntityStatus.COMPLETED : EntityStatus.NON_RETRYABLE);
            expect((await fixture.stores.workQueue.getItem(observed.key))?.dequeueAudit.attempts).toBe(1);
            expect(fixture.native.sent).toEqual([]);
        }
    );

    it('expires, not corrupts, an admitted row whose identity fact expires before its captured-policy read', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        });
        const backend = new InMemoryAdmissionBackend(
            createInMemoryALAdmissionState(new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()))),
            Date.now
        );
        const fixture = createFixture({
            stores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage, outboundBackend: backend })
        });
        const admitted = await fixture.service.enqueueOutboxIfAbsent(createMessage('unicast'), {
            admittedAudience: ['peer'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: SCOPE
        });
        const canonical = admitted.entries[0]!;
        const admissionRows = peekAdmissionRows(backend);
        const store = fixture.stores.admissionStore;
        const readCapturedPolicy = store.readCapturedPolicy.bind(store);
        vi.spyOn(store, 'readCapturedPolicy').mockImplementation(async (message, entry) => {
            vi.setSystemTime(canonical.audit.expiryTs.epochMilliseconds);
            return await readCapturedPolicy(message, entry);
        });
        const errors = recordConsoleErrors();
        const releases = recordReleases(fixture.stores);

        await fixture.engine.runOnce();

        await expect.poll(() => releases).toEqual([[canonical.key, EntityStatus.COMPLETED]]);
        expect(errors).toEqual([]);
        expect(peekAdmissionRows(backend)).toEqual(admissionRows);
        expect(fixture.native.sent).toEqual([]);
    });

    it('expires, not corrupts, an admitted row whose sent admission expires with its message before its captured-policy read', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        });
        const fixture = createFixture();
        const admitted = await fixture.service.enqueueOutboxIfAbsent(createMessage('unicast'), {
            admittedAudience: ['peer'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: SCOPE
        });
        const canonical = admitted.entries[0]!;
        vi.spyOn(fixture.stores.admissionStore, 'readCapturedPolicy').mockImplementation(async () => {
            vi.setSystemTime(canonical.audit.expiryTs.epochMilliseconds);
            return undefined;
        });
        const errors = recordConsoleErrors();
        const releases = recordReleases(fixture.stores);

        await fixture.engine.runOnce();

        await expect.poll(() => releases).toEqual([[canonical.key, EntityStatus.COMPLETED]]);
        expect(errors).toEqual([]);
        expect(fixture.native.sent).toEqual([]);
    });

    it.each(['readDequeueAdmissionFacts', 'readCapturedPolicy'] as const)(
        'expires, not corrupts, a row whose sent admission the store expired with its message before %s, this instance\'s clock short of the deadline',
        async (expiredBefore) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            onTestFinished(() => {
                vi.useRealTimers();
                vi.restoreAllMocks();
            });
            const storeClock = { aheadMs: 0 };
            const readStoreNowMs = () => Date.now() + storeClock.aheadMs;
            const backend = new InMemoryAdmissionBackend(
                createInMemoryALAdmissionState(
                    new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(readStoreNowMs()))
                ),
                readStoreNowMs
            );
            const fixture = createFixture({
                stores: createDefaultInMemoryALOutboundRuntimeStores({
                    decodePrepared: decodeWsQueueBoxServerPreparedMessage,
                    outboundBackend: backend,
                    retention: ADMISSION_ENDS_AT_DEADLINE
                })
            });
            const admitted = await fixture.service.enqueueOutboxIfAbsent(createMessage('unicast'), {
                admittedAudience: ['peer'],
                admittedConnectionGenerationIds: undefined,
                recipientScope: SCOPE
            });
            const canonical = admitted.entries[0]!;
            moveStoreClockToDeadlineBefore(fixture.stores, expiredBefore, () => {
                storeClock.aheadMs = canonical.audit.expiryTs.epochMilliseconds - Date.now();
            });
            const errors = recordConsoleErrors();
            const releases = recordReleases(fixture.stores);

            await fixture.engine.runOnce();

            await expect.poll(() => releases).toEqual([[canonical.key, EntityStatus.COMPLETED]]);
            expect(Date.now()).toBeLessThan(canonical.audit.expiryTs.epochMilliseconds);
            expect(errors).toEqual([]);
            expect(fixture.native.sent).toEqual([]);
        }
    );

    it('reads the authority and supersedence of a full dequeued group in two rounds', async () => {
        const rounds = createReadRounds();
        const stores = recordGroupReadPhase(
            createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }),
            rounds
        );
        const fixture = createFixture({
            readProducerProvenance: async () => {
                await rounds.enter();
                return { admittedAudience: ['peer'], recipientScope: SCOPE };
            },
            stores
        });
        const entries = Array.from(
            { length: AL_OUTBOUND_WORK_PAGE_SIZE },
            (_, index) => QueueBoxUtilities.toResourceEntryFromMsg(createIndexedMessage(index), EnqueuedType.WS_OUTBOX, Temporal.Now.instant())
        );
        for (const entry of entries) {
            await stores.workQueue.enqueue(entry);
        }

        await fixture.engine.runOnce();

        await expect.poll(() => fixture.native.sent.length).toBe(AL_OUTBOUND_WORK_PAGE_SIZE);
        // Two rows at a time, each reading its admission, its proof and its supersedence in turn, took 24 rounds.
        // The group reads its admission facts and supersedence in one round, and its proofs in the next.
        expect(rounds.reads()).toBeGreaterThanOrEqual(2 * AL_OUTBOUND_WORK_PAGE_SIZE);
        expect(rounds.rounds()).toBe(2);
    });

    it('captures verified scoped unicast at the real dequeue boundary', async () => {
        const fixture = createFixture({ readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }) });
        const message = createMessage('unicast');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.native.sent.length).toBe(1);
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).toMatchObject({ admittedAudience: ['peer'], recipientScope: SCOPE });
    });

    it('publishes each row of a dequeued group under the policy its commit wrote, in row order, reading none back', async () => {
        const published: PublishedDequeuedRow[] = [];
        const fixture = createFixture({
            readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }),
            clusterPublisher: async ({ message, entry, committedPolicy }) => {
                published.push({ message, entry, committedPolicy });
            }
        });
        const storedReads = recordStoredPolicyReads(fixture.stores);
        const messages = [0, 1, 2].map(createIndexedMessage);
        for (const message of messages) {
            await fixture.stores.workQueue.enqueue(
                QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant())
            );
        }

        await fixture.engine.runOnce();

        await expect.poll(() => published.length).toBe(messages.length);
        expect(storedReads).toEqual([]);
        expect(published.map(({ message }) => message.id.msgId)).toEqual(messages.map((message) => message.id.msgId));
        for (const { message, entry, committedPolicy } of published) {
            expect(committedPolicy).toEqual(await fixture.service.readCapturedPolicy(message, entry, undefined));
        }
    });

    it('hands its cluster publisher no judgement when no re-check is wired, so the remote send re-checks', async () => {
        const handed: { readonly msgId: string; readonly judgedDrops: readonly string[] | undefined; }[] = [];
        const fixture = createFixture({
            readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }),
            clusterPublisher: async ({ message, judgedDrops }) => {
                handed.push({ msgId: message.id.msgId, judgedDrops });
            }
        });
        const message = createMessage('unicast');
        await fixture.stores.workQueue.enqueue(QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()));

        await fixture.engine.runOnce();

        await expect.poll(() => handed.length).toBe(1);
        console.log('handed cluster publisher', JSON.stringify(handed));
        expect(handed).toEqual([{ msgId: message.id.msgId, judgedDrops: undefined }]);
    });

    it('holds the awaited audience of an unpublished row under the policy its commit wrote, reading none back', async () => {
        const fixture = createFixture({ readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }) });
        fixture.socket.expectedConnections.expect({ id: 'awaited', generationId: 'generation', expiresAtEpochMs: Date.now() + 30_000 });
        const storedReads = recordStoredPolicyReads(fixture.stores);
        const heldAudiences: (readonly string[])[] = [];
        const holdForAudience = fixture.socket.expectedConnections.holdForAudience.bind(fixture.socket.expectedConnections);
        vi.spyOn(fixture.socket.expectedConnections, 'holdForAudience').mockImplementation((audience, send) => {
            heldAudiences.push(audience);
            return holdForAudience(audience, send);
        });
        const message = createMessage('unicast');
        await fixture.stores.workQueue.enqueue(QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()));

        await fixture.engine.runOnce();

        await expect.poll(() => heldAudiences).toEqual([['peer']]);
        expect(storedReads).toEqual([]);
        expect(fixture.native.sent).toHaveLength(1);
    });

    it('the held per-session rewrite keeps that session\'s generation', async () => {
        const rechecks: CapturedWsRecipientEligibilityInputDto[] = [];
        const fixture = createFixture({
            recheck: async (input) => {
                rechecks.push(input);
                return input.candidateSessionIds;
            }
        });
        fixture.socket.expectedConnections.expect({ id: 'awaited', generationId: 'generation', expiresAtEpochMs: Date.now() + 30_000 });
        const message = createMessage('broadcast');
        const generations = { peer: 'subscription-generation-peer', awaited: 'subscription-generation-awaited' };
        const admitted = await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['peer', 'awaited'],
            recipientScope: undefined,
            admittedConnectionGenerationIds: generations
        });

        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(admitted.entries[0]!.key))?.status)
            .toBe(EntityStatus.COMPLETED);
        fixture.socket.expectedConnections.open({ id: 'awaited', generationId: 'generation' });

        await expect.poll(() => rechecks.map(toRecheckedGenerations)).toEqual([
            { candidateSessionIds: ['peer', 'awaited'], capturedConnectionGenerationIds: generations },
            { candidateSessionIds: ['awaited'], capturedConnectionGenerationIds: { awaited: 'subscription-generation-awaited' } }
        ]);
    });

    it('re-checks an awaited session\'s two held rows, and a failing held send is logged while the next is still sent', async () => {
        const messages = [0, 1].map(createIndexedBroadcast);
        const heldRechecks: string[] = [];
        const failure = new Error('held recheck failed');
        const fixture = createFixture({
            recheck: async (input) => {
                if (input.candidateSessionIds.join() !== 'awaited') {
                    return input.candidateSessionIds;
                }
                heldRechecks.push(input.message.id.msgId);
                if (input.message.id.msgId === messages[0]!.id.msgId) {
                    throw failure;
                }
                return input.candidateSessionIds;
            }
        });
        const loggedErrors: (readonly [string, Error])[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation((message: string, error: Error) => {
            loggedErrors.push([message, error]);
        });
        onTestFinished(() => consoleError.mockRestore());
        fixture.socket.expectedConnections.expect({ id: 'awaited', generationId: 'generation', expiresAtEpochMs: Date.now() + 30_000 });
        const admitted = [];
        for (const message of messages) {
            admitted.push(
                await fixture.service.enqueueOutboxIfAbsent(message, {
                    admittedAudience: ['peer', 'awaited'],
                    recipientScope: undefined,
                    admittedConnectionGenerationIds: { peer: 'generation-peer', awaited: 'generation-awaited' }
                })
            );
        }

        await fixture.engine.runOnce();
        for (const { entries } of admitted) {
            await expect.poll(async () => (await fixture.stores.workQueue.getItem(entries[0]!.key))?.status)
                .toBe(EntityStatus.COMPLETED);
        }
        const awaitedNative = new TestWebSocket('ws://awaited');
        attachTestWebSocket(fixture.socket, new ConnectionContext({ id: 'awaited', socket: awaitedNative, generationId: 'generation' }));
        awaitedNative.open();

        await expect.poll(() => awaitedNative.sent.length).toBe(1);
        expect(heldRechecks).toEqual(messages.map((message) => message.id.msgId));
        expect(decodeSentALMessage(awaitedNative.sent[0]!).id.msgId).toBe(messages[1]!.id.msgId);
        expect(loggedErrors).toEqual([['Held WebSocket send failed:', failure]]);
    });

    it('refuses a handed policy that does not authorize the row as corruption, without reading the stored one', async () => {
        const fixture = createFixture();
        const storedReads = recordStoredPolicyReads(fixture.stores);
        const message = createMessage('unicast');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        const unscoped: ALOutboundCapturedPolicy = {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null,
            admittedAudience: ['peer']
        };

        await expect(fixture.service.readCapturedPolicy(message, entry, unscoped)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect(await fixture.service.readCapturedPolicy(message, entry, { ...unscoped, recipientScope: SCOPE }))
            .toEqual({ ...unscoped, recipientScope: SCOPE });
        expect(storedReads).toEqual([]);
    });

    it('refuses a raw group-addressed unicast even with producer provenance', async () => {
        const fixture = createFixture({ readProducerProvenance: async () => ({ admittedAudience: ['peer'], recipientScope: SCOPE }) });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'app.message', resourceId: 'resource', contextId: 'context' },
            toPeerId: 'peer',
            typeId: 'message.v1',
            resource: {},
            options: {
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } },
                groupRef: { ...SCOPE, groupId: 'room' }
            }
        });
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.NON_RETRYABLE);
        expect(fixture.native.sent).toEqual([]);
    });

    it('captures an explicitly empty frozen audience without widening it to the connected target', async () => {
        const fixture = createFixture({ readProducerProvenance: async () => ({ admittedAudience: [], recipientScope: SCOPE }) });
        const message = createMessage('unicast');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(async () => fixture.stores.admissionStore.hasSentMessageAdmission(message.id.msgId)).toBe(true);
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).toMatchObject({ admittedAudience: [], recipientScope: SCOPE });
        expect(fixture.native.sent).toEqual([]);
    });

    it.each([
        { named: 'a kept session', admittedConnections: { peer: { generationId: 'generation-peer', generationVersion: 2 } } },
        { named: 'a dropped session alone', admittedConnections: undefined }
    ])('captures a proof\'s admitted connections within the audience its re-check keeps: $named', async (kept) => {
        const gone = { generationId: 'generation-gone', generationVersion: 1 };
        const fixture = createFixture({
            readProducerProvenance: async () => ({
                admittedAudience: ['peer', 'gone'],
                recipientScope: undefined,
                admittedConnections: { ...kept.admittedConnections, gone }
            }),
            recheck: async (input) => input.candidateSessionIds.filter((sessionId) => sessionId !== 'gone')
        });
        const message = createMessage('broadcast');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await fixture.stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(() => fixture.native.sent.length).toBe(1);

        const policy = await fixture.service.readCapturedPolicy(message, entry, undefined);
        expect(policy?.admittedAudience).toEqual(['peer']);
        expect(policy?.admittedConnections).toStrictEqual(kept.admittedConnections);
        expect(Object.keys(policy!).includes('admittedConnections')).toBe(kept.admittedConnections !== undefined);
    });

    it('uses the captured policy of an admission that wins while the producer read is in flight', async () => {
        const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
        const fixture = createFixture({
            readProducerProvenance: async (message, entry) => {
                await writeCompetingAdmission(stores, message, entry);
                return { admittedAudience: ['peer'], recipientScope: SCOPE };
            },
            stores
        });
        const message = createMessage('unicast');
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant());
        await stores.workQueue.enqueue(entry);
        await fixture.engine.runOnce();
        await expect.poll(async () => (await stores.workQueue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(await fixture.service.readCapturedPolicy(message, entry, undefined)).toMatchObject({ admittedAudience: [], recipientScope: SCOPE });
        expect(fixture.native.sent).toEqual([]);
    });
});

function createIndexedMessage(index: number): ALMessage {
    const route = { topicId: 'app.message', resourceId: `resource-${index}`, contextId: 'context' };
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route,
        toPeerId: 'peer',
        typeId: 'message.v1',
        resource: {},
        options: { ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' } } }
    });
}

function createIndexedBroadcast(index: number): ALMessage {
    const route = { topicId: 'app.message', resourceId: `resource-${index}`, contextId: 'context' };
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route,
        scope: 'room',
        typeId: 'message.v1',
        resource: {},
        options: {
            ttlMs: 30_000,
            qos: { durability: { algo: 'local-outbox' } },
            groupRef: { ...SCOPE, groupId: 'room' }
        }
    });
}

function createMessage(mode: 'unicast' | 'broadcast'): ALMessage {
    const route = { topicId: 'app.message', resourceId: 'resource', contextId: 'context' };
    const options = { ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' as const } } };
    return mode === 'unicast'
        ? newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route,
            toPeerId: 'peer',
            typeId: 'message.v1',
            resource: {},
            options
        })
        : newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route,
            scope: 'room',
            typeId: 'message.v1',
            resource: {},
            options: {
                ...options,
                groupRef: { ...SCOPE, groupId: 'room' }
            }
        });
}

/** One row the server handed its cluster publisher, with the policy its commit wrote. */
interface PublishedDequeuedRow {
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
    readonly committedPolicy: ALOutboundCapturedPolicy | undefined;
}

interface DequeueAuthorityFixture {
    readonly socket: JsonWebSocketServer;
    readonly native: TestWebSocket;
    readonly engine: InboxOutboxEngine;
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly service: WsQueueBoxServerService;
}

function toRecheckedGenerations(input: CapturedWsRecipientEligibilityInputDto) {
    return { candidateSessionIds: input.candidateSessionIds, capturedConnectionGenerationIds: input.capturedConnectionGenerationIds };
}

/** With a re-check, every row reaches only its frozen audience, as a granted topic's row does. */
interface DequeueAuthorityFixtureInput {
    readonly readProducerProvenance?: WsQueueBoxServerService.Input['readProducerProvenance'];
    readonly stores?: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly recheck?: WsCapturedRecipientEligibilityFilter;
    readonly clusterPublisher?: WsQueueBoxServerService.Input['clusterPublisher'];
}

function createFixture(fixtureInput: DequeueAuthorityFixtureInput = {}): DequeueAuthorityFixture {
    const { readProducerProvenance, recheck, clusterPublisher } = fixtureInput;
    const stores = fixtureInput.stores ??
        createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const socket = new JsonWebSocketServer();
    const native = new TestWebSocket('ws://peer');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'peer', socket: native }));
    const engine = new InboxOutboxEngine();
    const input: WsQueueBoxServerService.Input = {
        name: 'server',
        inboundVolatileStores: undefined,
        socket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: {
            requiresFrozenAudience: () => recheck !== undefined,
            resolveBroadcastRecipients: () => [{ peerId: 'peer', connectionId: 'peer' }]
        },
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Date.now() + 30_000 }),
        readProducerProvenance,
        capturedRecipientEligibilityFilters: recheck === undefined
            ? undefined
            : {
                durable: recheck,
                local: recheck,
                socket: recheck,
                roomAudience: recheck,
                keptCopy: async ({ candidateSessionIds }) => candidateSessionIds
            },
        clusterPublisher
    };
    const service = createDefaultWsQueueBoxServerService(input);
    onTestFinished(async () => {
        const cleanup = await Promise.allSettled([service.dispose(), engine.stop()]);
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    return { socket, native, engine, stores, service };
}

async function writeCompetingAdmission(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    message: ALMessage,
    entry: ResourceEntry
): Promise<void> {
    const read = await stores.admissionStore.readOutgoingMessage({
        msg: message,
        observedCanonicalEntry: entry,
        intent: 'dequeue',
        stampsAppliedSupersedence: false,
        planner: () => ({
            msg: message,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            admittedAudience: [],
            recipientScope: SCOPE
        })
    });
    const computed = computeALOutboundDispatch({
        read,
        outboxEntry: entry,
        dispatchAtMs: Date.now(),
        intent: 'dequeue',
        phase: 'dequeue',
        options: { observedOutboxEntry: entry }
    });
    if (!computed.bundle || await stores.admissionStore.commitBundle(computed.bundle) !== 'committed') {
        throw new Error('Competing admission did not commit');
    }
}

/** Runs `moveStoreClock` once, just before the store answers the named read of the dequeue. */
function moveStoreClockToDeadlineBefore(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    read: 'readDequeueAdmissionFacts' | 'readCapturedPolicy',
    moveStoreClock: () => void
): void {
    const store = stores.admissionStore;
    if (read === 'readDequeueAdmissionFacts') {
        const readFacts = store.readDequeueAdmissionFacts.bind(store);
        vi.spyOn(store, 'readDequeueAdmissionFacts').mockImplementation(async (message, entry) => {
            moveStoreClock();
            return await readFacts(message, entry);
        });
        return;
    }
    const readPolicy = store.readCapturedPolicy.bind(store);
    vi.spyOn(store, 'readCapturedPolicy').mockImplementation(async (message, entry) => {
        moveStoreClock();
        return await readPolicy(message, entry);
    });
}

/** Every admission row the backend holds, expired or not, by key. */
function peekAdmissionRows(backend: InMemoryAdmissionBackend): ReadonlyMap<string, ALAdmissionStoredValue | undefined> {
    return new Map(backend.peekKeys().map((key) => [key, backend.peek(key)]));
}

/** The message of every `console.error` report, in order. */
function recordConsoleErrors(): readonly string[] {
    const messages: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((message: string) => {
        messages.push(message);
    });
    return messages;
}

/** The key and status of every row release the work queue is asked for, in order, whether it lands or not. */
function recordReleases(stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>): readonly (readonly [Key, EntityStatus])[] {
    const releases: (readonly [Key, EntityStatus])[] = [];
    const releaseEntries = stores.workQueue.releaseEntries.bind(stores.workQueue);
    vi.spyOn(stores.workQueue, 'releaseEntries').mockImplementation(async (batch) => {
        releases.push(...batch.map(({ entry, disposition }) => [entry.key, disposition.status] as const));
        return await releaseEntries(batch);
    });
    return releases;
}

/** The message id of every stored captured-policy read, as the store answers it. */
function recordStoredPolicyReads(stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>): readonly string[] {
    const reads: string[] = [];
    const store = stores.admissionStore;
    const readCapturedPolicy = store.readCapturedPolicy.bind(store);
    vi.spyOn(store, 'readCapturedPolicy').mockImplementation(async (message, entry) => {
        reads.push(message.id.msgId);
        return await readCapturedPolicy(message, entry);
    });
    return reads;
}

interface ReadRounds {
    enter(): Promise<void>;
    reads(): number;
    rounds(): number;
}

/**
 * Holds every read until the next macrotask, as a batching backend answers one round's reads together: a read
 * issued only after an earlier read answered starts the next round.
 */
function createReadRounds(): ReadRounds {
    let reads = 0;
    let rounds = 0;
    let open: Promise<void> | undefined;
    return {
        enter: () => {
            reads += 1;
            if (open === undefined) {
                rounds += 1;
                open = new Promise((resolve) => {
                    setTimeout(() => {
                        open = undefined;
                        resolve();
                    }, 0);
                });
            }
            return open;
        },
        reads: () => reads,
        rounds: () => rounds
    };
}

/** Holds every admission-store read of the dequeue read phase in its round, until the first commit. */
function recordGroupReadPhase(
    stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    rounds: ReadRounds
): ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage> {
    const store = stores.admissionStore;
    let committing = false;
    const hold = async (): Promise<void> => {
        if (!committing) {
            await rounds.enter();
        }
    };
    const readDequeueAdmissionFacts = store.readDequeueAdmissionFacts.bind(store);
    const readMessageSupersedence = store.readMessageSupersedence.bind(store);
    const readCapturedPolicy = store.readCapturedPolicy.bind(store);
    const commitBundle = store.commitBundle.bind(store);
    const commitBundles = store.commitBundles.bind(store);
    vi.spyOn(store, 'readDequeueAdmissionFacts').mockImplementation(async (message, entry) => {
        await hold();
        return await readDequeueAdmissionFacts(message, entry);
    });
    vi.spyOn(store, 'readMessageSupersedence').mockImplementation(async (messages) => {
        await hold();
        return await readMessageSupersedence(messages);
    });
    vi.spyOn(store, 'readCapturedPolicy').mockImplementation(async (message, entry) => {
        await hold();
        return await readCapturedPolicy(message, entry);
    });
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, observation) => {
        committing = true;
        return await commitBundle(bundle, observation);
    });
    vi.spyOn(store, 'commitBundles').mockImplementation(async (bundles) => {
        committing = true;
        return await commitBundles(bundles);
    });
    return stores;
}
