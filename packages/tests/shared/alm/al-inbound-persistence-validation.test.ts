import {
    createTestALInboundControlAdmission,
    createTestALInboundWorkPort
} from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState,
    type ALAdmissionWriteContext
} from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { decodeALAdmissionControlValue } from '@shared/alm/al-admission-value-validation.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALInboundAdmissionStore,
    type ALInboundAdmissionObservations,
    type ALInboundAdmissionStore,
    type ALInboundCommitBundle,
    type ALInboundControlOwnerIndex,
    type ALInboundDurableEffect
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import {
    readALInboundStoredMessage,
    toALInboundMessageKey,
    type ALInboundMessageReference
} from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALStoredInboundBufferedSnapshot } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';
import { toALInboundPendingControlId } from '@shared/alm/inbound/al-inbound-pending-admission.ts';
import {
    computeALInboundWorkEntry,
    decodeALInboundWorkEntry,
    toALInboundWorkKey,
    toALInboundWorkType,
    validateALInboundWorkWrites,
    type ALPersistedInboundEffect
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { ALInboundControlAdmission } from '@shared/alm/inbound/control/al-inbound-control-admission.ts';
import type { ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import type { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../setup-browser-indexeddb.ts';
import { createInboundTestBackendStores } from './inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from './read-inbound-test-message-owner.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';

/** Every acknowledgement here reaches the WS runtime of a browser, which receives it from the server. */
const WS_ARRIVAL: ALInboundMessageRuntime.Source = { kind: 'trusted-server' };

const message: ALMessage = {
    id: { v: 4, msgId: 'message', senderId: 'sender:with:delimiter', ts: 1_800_000_000_000, traceId: 'trace-al-inbound-persistence-validation' },
    route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
    ordering: { orderingKey: 'chat', seq: 2 },
    payload: { typeId: 'chat', resource: '{"text":"hello"}' }
};

function planMessage(candidate: ALMessage) {
    return planALMessageHandling(candidate, { selfPeerId: 'receiver', nowMs: Date.now() });
}

interface InboundPersistenceFixture {
    readonly state: ALAdmissionMemoryState;
    readonly backend: InMemoryAdmissionBackend;
    readonly store: ALInboundAdmissionStore;
    readonly workQueue: InMemoryQueueBox;
    readonly port: ALWorkQueuePort;
    readonly control: ALInboundControlAdmission;
}

function createFixture(): InboundPersistenceFixture {
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const store = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'inbound',
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const stores = { admissionStore: store, workQueue: state.workQueue };
    return {
        state,
        backend,
        store,
        workQueue: state.workQueue,
        port: createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: Date.now }),
        control: createTestALInboundControlAdmission({
            carrier: 'ws',
            ...stores,
            nowMs: Date.now,
            newControlId: () => 'generated-control'
        })
    };
}

/** The provenance row the store wrote, read back under its own key and decoder. */
function readOwner(
    backend: InMemoryAdmissionBackend,
    namespace: string,
    candidate: ALMessage = message
) {
    return readInboundTestMessageOwner({
        backend,
        namespace,
        msgId: candidate.id.msgId,
        senderId: candidate.id.senderId
    });
}

function readIncoming(store: ALInboundAdmissionStore, candidate: ALMessage) {
    const source = { kind: 'ws-client' as const, peerId: candidate.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } };
    const nowMs = Date.now();
    return store.readIncomingMessage({ selfPeerId: 'receiver', orderingObserver: 'addressed', msg: candidate, source, nowMs, prePlan: planMessage(candidate) });
}

function createBufferedSnapshot(): ALStoredInboundBufferedSnapshot {
    return {
        trackKey: toALOrderingTrackKey(message)!,
        seq: 2,
        message: toMessageReference(message),
        plan: planMessage(message),
        carrier: 'ws' as const,
        copyCarriers: [{ carrier: 'ws' as const, ackToPeerId: message.id.senderId }],
        completesThrough: 2,
        gapReport: null
    };
}

/** The release read of a buffered slot stored as `slot` at seq 2, beside its message and owner rows. */
async function readStoredBufferedSlot(slot: object, storage: 'memory' | 'indexeddb' = 'memory') {
    const { backend, store } = storage === 'memory' ? createFixture() : toIndexedDbFixture();
    const trackKey = toALOrderingTrackKey(message)!;
    await backend.write(async (transaction) => {
        await writeCanonicalMessage(transaction);
        await transaction.set(`inbound:delivered:${trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
        await transaction.set(`inbound:buffered:${trackKey}:2`, slot);
        await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
            msgId: message.id.msgId,
            senderId: message.id.senderId,
            source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
            supersedenceKey: null,
            deliveredLocally: true
        });
    });
    return store.readBufferedRelease({ trackKey, seq: 2, nowMs: Date.now() });
}

/** An IndexedDB backend and its admission store, in the namespace the memory fixture's rows use. */
function toIndexedDbFixture(): { readonly backend: ALAdmissionWorkBackend; readonly store: ALInboundAdmissionStore; } {
    const { backend, stores } = createInboundTestBackendStores({
        namespace: 'inbound',
        storage: 'indexeddb',
        observer: createCountingIndexedDbOperationObserver()
    });
    return { backend, store: stores.admissionStore };
}

function toMessageReference(candidate: ALMessage): ALInboundMessageReference {
    return { senderId: candidate.id.senderId, msgId: candidate.id.msgId };
}

async function writeCanonicalMessage(transaction: ALAdmissionWriteContext, candidate: ALMessage = message): Promise<void> {
    const retainUntilMs = Date.now() + 60_000;
    await transaction.set(
        `inbound:message:${encodeURIComponent(candidate.id.senderId)}:${encodeURIComponent(candidate.id.msgId)}`,
        { msgId: candidate.id.msgId, senderId: candidate.id.senderId, msg: candidate, retainUntilMs },
        retainUntilMs
    );
}

function createWork(effectId = 'effect', payload: ALInboundDurableEffect = { kind: 'release-buffered', trackKey: 'track', seq: 2 }) {
    return computeALInboundWorkEntry({
        signsForRecipient: false,
        carrier: 'ws',
        namespace: 'inbound',
        effectId,
        payload,
        observedAtMs: Date.now(),
        expireAtTimestamp: Date.now() + 60_000
    });
}

/** The claim step of the worker: the port reserves what the page observed, corruption is released as observed. */
async function claimWork(port: ALWorkQueuePort, namespace: string) {
    const page = await port.readPage({ status: EntityStatus.NEW, maxToRead: 10, cursor: null });
    const claimed: ALPersistedInboundEffect[] = [];
    for (const claim of await port.claim({ maxCount: 10, observedEntries: page.entries, heldTypes: new Set() })) {
        try {
            claimed.push(decodeALInboundWorkEntry(claim.entry, namespace));
        }
        catch (error) {
            if (!(error instanceof ALAdmissionCorruptionError)) {
                throw error;
            }
            await port.releaseAll([{ claim: claim, outcome: { status: 'non-retryable' } }]);
        }
    }
    return claimed;
}

interface PendingAdmissionBundleInput {
    readonly senderId: string;
    readonly observations: ALInboundAdmissionObservations;
    readonly nextIndex: ALInboundControlOwnerIndex;
    readonly expireAtTimestamp: number;
}

function createPendingAdmissionBundle(input: PendingAdmissionBundleInput): ALInboundCommitBundle {
    return {
        admissionExpiresAtMs: null,
        senderId: input.senderId,
        observations: input.observations,
        mutations: [{
            kind: 'set-msg-owner',
            value: {
                msgId: message.id.msgId,
                senderId: input.senderId,
                source: { kind: 'ws-client', peerId: input.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                supersedenceKey: null,
                deliveredLocally: true
            },
            expireAtTimestamp: input.expireAtTimestamp
        }, {
            kind: 'set-control-pending',
            msgId: message.id.msgId,
            senderId: input.senderId,
            value: {
                kind: 'pending',
                value: {
                    toPeerId: 'upstream',
                    status: 'subtree-complete',
                    localReady: true,
                    expectedFromPeerIds: ['receiver'],
                    ackedFromPeerIds: [],
                    outsideAudiencePeerIds: [],
                    expireAtTimestamp: input.expireAtTimestamp,
                    carrier: 'ws'
                }
            },
            expireAtTimestamp: input.expireAtTimestamp
        }, {
            kind: 'set-control-owners',
            msgId: message.id.msgId,
            value: input.nextIndex,
            expireAtTimestamp: input.expireAtTimestamp
        }],
        durableEffects: []
    };
}

describe('inbound admission persisted values', () => {
    it('reads back a complete authenticated WS scope from the message owner', async () => {
        const { backend, store } = createFixture();
        const authenticatedScope = { applicationId: 'app', workspaceId: 'workspace' };
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).resolves.toMatchObject({
            source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope }
        });
    });

    it.each<[string, boolean | string | undefined, boolean | 'corrupt']>([
        ['that states no local delivery', undefined, 'corrupt'],
        ['that delivered nothing', false, false],
        ['whose local delivery is no boolean', 'no', 'corrupt']
    ])('reads a message owner %s', async (_name, deliveredLocally, expected) => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'rtc-peer', peerId: message.id.senderId },
                supersedenceKey: null,
                ...(deliveredLocally === undefined ? {} : { deliveredLocally })
            });
        });

        const read = readOwner(backend, store.namespace);

        await (expected === 'corrupt'
            ? expect(read).rejects.toBeInstanceOf(ALAdmissionCorruptionError)
            : expect(read).resolves.toMatchObject({ deliveredLocally: expected }));
    });

    it('refuses a message owner row that carries the origin-authentication mark an older build wrote', async () => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'trusted-server' },
                supersedenceKey: null,
                deliveredLocally: true,
                originAuthenticated: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each([
        { applicationId: 'app' },
        { applicationId: '', workspaceId: 'workspace' },
        { applicationId: 'app', workspaceId: 'workspace', extra: 'untrusted' },
        null
    ])('rejects malformed stored authenticated WS scope %j', async (authenticatedScope) => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects a stored WS client source that carries no authenticated scope', async () => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'ws-client', peerId: message.id.senderId },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects a delimiter-containing message owner mismatch before admission planning', async () => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: 'delimiter',
                source: { kind: 'ws-client', peerId: 'delimiter', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readIncoming(store, message)).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            key: 'inbound:msg-owner:message:sender%3Awith%3Adelimiter'
        });
    });

    it.each([
        { kind: 'trusted-server', groupRecipientPeerIds: ['receiver'] },
        { kind: 'rtc-peer', peerId: message.id.senderId, groupRecipientPeerIds: ['receiver'] }
    ])('rejects room recipient metadata on persisted $kind provenance', async (source) => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source,
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each([
        { kind: 'rtc-peer', peerId: message.id.senderId, snapshotVersion: 4 },
        { kind: 'rtc-peer', peerId: message.id.senderId, groupRecipientPeerIds: ['receiver'], snapshotVersion: 0 },
        {
            kind: 'ws-client',
            peerId: message.id.senderId,
            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
            groupRecipientPeerIds: ['receiver'],
            snapshotVersion: 4
        }
    ])('rejects a snapshot version without a valid RTC frozen audience beside it on $kind provenance', async (source) => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source,
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('retains the frozen audience and its snapshot version on RTC provenance', async () => {
        const { backend, store } = createFixture();
        const source = { kind: 'rtc-peer', peerId: 'relay', groupRecipientPeerIds: ['receiver', 'other'], snapshotVersion: 4 };
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source,
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).resolves.toMatchObject({ source });
    });

    it('refuses an RTC frozen audience over the provenance byte limit', async () => {
        const { backend, store } = createFixture();
        const groupRecipientPeerIds = Array.from({ length: 80_000 }, (_, index) => `room-peer-${index}`);
        await backend.write(async (transaction) => {
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'rtc-peer', peerId: 'relay', groupRecipientPeerIds, snapshotVersion: 4 },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        await expect(readOwner(backend, store.namespace)).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            cause: expect.objectContaining({ message: 'Stored frozen group audience exceeds the provenance byte limit' })
        });
    });

    it('retains a frozen group audience larger than the wire collection limit', async () => {
        const { backend, store } = createFixture();
        const groupRecipientPeerIds = Array.from({ length: 1_500 }, (_, index) => `room-peer-${index}`);
        const expireAtTimestamp = Date.now() + 60_000;
        expect(
            await store.commitBundle({
                admissionExpiresAtMs: null,
                senderId: message.id.senderId,
                observations: (await readIncoming(store, message)).observations,
                mutations: [{
                    kind: 'set-msg-owner',
                    value: {
                        msgId: message.id.msgId,
                        senderId: message.id.senderId,
                        source: {
                            kind: 'ws-client',
                            peerId: message.id.senderId,
                            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                            groupRecipientPeerIds
                        },
                        supersedenceKey: null,
                        deliveredLocally: true
                    },
                    expireAtTimestamp
                }],
                durableEffects: []
            })
        ).toBe('committed');

        await expect(readOwner(backend, store.namespace)).resolves.toMatchObject({
            source: {
                kind: 'ws-client',
                peerId: message.id.senderId,
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds
            }
        });
    });

    it.each([
        { lastContiguousSeq: 1, bufferedSeqs: ['2'], updatedAtMs: 1 },
        { lastContiguousSeq: 1, bufferedSeqs: [2, 2], updatedAtMs: 1 },
        { lastContiguousSeq: 1, bufferedSeqs: [1], updatedAtMs: 1 },
        { lastContiguousSeq: 1, bufferedSeqs: [2], updatedAtMs: Number.NaN }
    ])('rejects malformed ordering snapshots instead of treating them as expired', async (value) => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set(`inbound:ordering:${toALOrderingTrackKey(message)}`, value);
        });

        await expect(readIncoming(store, message)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects malformed pending acknowledgement state', async () => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:control:pending:message:sender%3Awith%3Adelimiter', {
                kind: 'pending',
                value: { msgId: 'different', upstreamPeerId: 'sender', expectedPeerIds: [], ackedPeerIds: [], localDelivered: false }
            });
        });

        await expect(readIncoming(store, message)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    // A slot the previous build wrote carries no `copyCarriers`: it is refused as corrupt, with no fallback.
    it.each([
        { shape: 'names no copy carriers', copyCarriers: undefined },
        {
            shape: 'names another carrier than its own first',
            copyCarriers: [{ carrier: 'rtc', ackToPeerId: message.id.senderId }, { carrier: 'ws', ackToPeerId: message.id.senderId }]
        },
        {
            shape: 'names its own pair twice',
            copyCarriers: [{ carrier: 'ws', ackToPeerId: message.id.senderId }, { carrier: 'ws', ackToPeerId: message.id.senderId }]
        }
    ])('refuses a stored buffered slot that $shape, and reads the same slot back once it names its own', async ({ copyCarriers }) => {
        const snapshot = createBufferedSnapshot();
        const { copyCarriers: recorded, ...withoutCopyCarriers } = snapshot;

        const stored = copyCarriers === undefined ? withoutCopyCarriers : { ...withoutCopyCarriers, copyCarriers };

        await expect(readStoredBufferedSlot(stored)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect((await readStoredBufferedSlot(snapshot))?.snapshot.copyCarriers).toEqual(recorded);
    });

    // A reshape gives the slot a second parent on its own carrier, which the release answers too.
    it('reads back a stored buffered slot that names a second peer on its own carrier', async () => {
        const copyCarriers = [{ carrier: 'ws', ackToPeerId: message.id.senderId }, { carrier: 'ws', ackToPeerId: 'relay' }];

        expect((await readStoredBufferedSlot({ ...createBufferedSnapshot(), copyCarriers }))?.snapshot.copyCarriers)
            .toEqual(copyCarriers);
    });

    it('rejects malformed nested plans in direct buffered reads', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, {
                ...snapshot,
                plan: { ...snapshot.plan, effective: { ...snapshot.plan.effective, ack: { algo: 'hop', opts: {} } } }
            });
        });

        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() })).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each([
        { requested: { ack: { algo: 'unknown' } } },
        { notes: [{ aspect: 'unknown', kind: 'defaulted', reason: 'default' }] },
        { unmetRequirements: [1] },
        { dedupKey: 1 },
        { dropReason: false },
        { localDelivery: { enabled: 'yes', persist: false, deferred: false } },
        { forwarding: { enabled: true, persist: false, nextHopPeerIds: [1] } },
        { ack: { enabled: true, algo: 'hop', deferred: 1 } },
        { nack: { enabled: false, missingRanges: [{ from: 1, to: 0 }] } },
        { repair: { enabled: true, algo: 'unknown' } },
        { supersedence: { enabled: true, algo: 'latest-wins', status: 'unknown' } },
        { congestion: { overloaded: false, action: 'none', priority: Number.NaN } },
        { congestion: { overloaded: true, action: 'drop-low', priority: 0, cause: 'busy' } },
        { ownership: { algo: 'shared', exclusive: 1 } },
        { orderingRuntime: { status: 'gap', missingRanges: [{ from: 1, to: 1 }], releasableSeqs: ['2'] } }
    ])('rejects malformed persisted handling-plan sections before buffered release', async (corruption) => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, {
                ...snapshot,
                plan: { ...snapshot.plan, ...corruption }
            });
        });

        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() })).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each([
        // A plan without congestion retains its absent cause.
        { label: 'no cause', congestion: { overloaded: false, action: 'none', priority: 0 } },
        { label: 'the backpressured cause', congestion: { overloaded: false, action: 'drop-low', priority: 0, cause: 'backpressured' } }
    ])('reads back a stored congestion plan with $label before buffered release', async ({ congestion }) => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, { ...snapshot, plan: { ...snapshot.plan, congestion } });
            await transaction.set('inbound:msg-owner:message:sender%3Awith%3Adelimiter', {
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                supersedenceKey: null,
                deliveredLocally: true
            });
        });

        const read = await store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() });

        expect(read?.snapshot.plan.congestion).toEqual(congestion);
    });

    it('rejects a buffered snapshot whose sequence disagrees with its storage slot on direct and list reads', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:3`, snapshot);
        });

        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 3, nowMs: Date.now() })).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(readIncoming(store, message)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    // D1101, ruling "Add a field to the row (Recommended)": no migration; an older slot reads as no chain running.
    it.each<[string, 'memory' | 'indexeddb', Partial<Pick<ALStoredInboundBufferedSnapshot, 'gapReport'>>, ALStoredInboundBufferedSnapshot['gapReport']]>(
        (['memory', 'indexeddb'] as const).flatMap((storage) =>
            [
                ['a slot written before the gap report was recorded', storage, {}, null],
                ['a slot whose arrival reported nothing', storage, { gapReport: null }, null],
                [
                    'a slot whose arrival reported a gap',
                    storage,
                    { gapReport: { missingRanges: [{ from: 1, to: 1 }], chainEndsAtMs: 10_500 } },
                    { missingRanges: [{ from: 1, to: 1 }], chainEndsAtMs: 10_500 }
                ]
            ] as const
        )
    )('reads %s, on %s, with the gap report it holds', async (_name, storage, report, expected) => {
        const { gapReport: _gapReport, ...unreported } = createBufferedSnapshot();

        const read = await readStoredBufferedSlot({ ...unreported, ...report }, storage);

        expect(read?.snapshot.gapReport).toEqual(expected);
    });

    it('rejects a buffered snapshot whose gap report names no missing range, at its own slot', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        const key = `inbound:buffered:${snapshot.trackKey}:2`;
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(key, { ...snapshot, gapReport: { missingRanges: [], chainEndsAtMs: 10_500 } });
        });

        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() }))
            .rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key });
    });

    it.each<[string, Readonly<{ completesThrough?: number; }>]>([
        ['names no reach for its completion', {}],
        ['completes through a sequence below its own', { completesThrough: 1 }]
    ])('rejects a buffered snapshot that %s, at its own slot', async (_name, reach) => {
        const { backend, store } = createFixture();
        const { completesThrough: _completesThrough, ...unsaid } = createBufferedSnapshot();
        const key = `inbound:buffered:${unsaid.trackKey}:2`;
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(key, { ...unsaid, ...reach });
        });

        await expect(store.readBufferedRelease({ trackKey: unsaid.trackKey, seq: 2, nowMs: Date.now() }))
            .rejects.toMatchObject({ name: 'ALAdmissionCorruptionError', key });
    });

    it.each(
        [
            ['reads the predecessor\'s own slot by its key and lists nothing', true, 0],
            ['lists the track\'s slots only when no slot holds the predecessor', false, 1]
        ] as const
    )('%s', async (_name, predecessorBuffered, lists) => {
        const observer = createCountingIndexedDbOperationObserver();
        const { backend, stores } = createInboundTestBackendStores({ namespace: 'predecessor-read', storage: 'indexeddb', observer });
        const namespace = stores.admissionStore.namespace;
        const trackKey = toALOrderingTrackKey(message)!;
        const copies = [3, 4].map((seq) => ({ ...message, id: { ...message.id, msgId: `copy-${seq}` }, ordering: { orderingKey: 'chat', seq } }));
        const retainUntilMs = Date.now() + 60_000;
        await backend.write(async (transaction) => {
            await transaction.set(`${namespace}:delivered:${trackKey}`, { completedThrough: 1, expireAtTimestamp: retainUntilMs });
            for (const copy of copies.filter((candidate) => predecessorBuffered || candidate.ordering.seq === 4)) {
                const reference = toMessageReference(copy);
                await transaction.set(toALInboundMessageKey(namespace, reference), { ...reference, msg: copy, retainUntilMs }, retainUntilMs);
                await transaction.set(`${namespace}:buffered:${trackKey}:${copy.ordering.seq}`, {
                    trackKey,
                    seq: copy.ordering.seq,
                    message: reference,
                    plan: planMessage(copy),
                    carrier: 'ws',
                    copyCarriers: [{ carrier: 'ws', ackToPeerId: copy.id.senderId }],
                    completesThrough: copy.ordering.seq
                }, retainUntilMs);
            }
        });
        observer.reset();

        await stores.admissionStore.readOrderedDelivery(trackKey, 4);

        expect(observer.getCounts().byKind.list ?? 0).toBe(lists);
    });

    it('rejects a buffered snapshot whose canonical message belongs to another ordering track', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        const other: ALMessage = {
            ...message,
            id: { ...message.id, msgId: 'other-track-message' },
            ordering: { orderingKey: 'other-track', seq: 2 }
        };
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction, other);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, {
                ...snapshot,
                message: toMessageReference(other)
            });
        });

        await expect(store.readOrderedDelivery(snapshot.trackKey, 4)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() }))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects a buffered snapshot whose canonical message row is gone on every ordering read', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, { ...snapshot, delivery: { effectId: 'owner' } });
        });

        await expect(store.readOrderedDelivery(snapshot.trackKey, 4)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('rejects a buffered snapshot whose canonical message row is gone', async () => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, snapshot);
        });

        await expect(store.readBufferedRelease({ trackKey: snapshot.trackKey, seq: 2, nowMs: Date.now() }))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('marks malformed work NON_RETRYABLE while reserving valid siblings', async () => {
        const { store, workQueue, port } = createFixture();
        const valid = createWork('valid').entry;
        const malformed = { ...createWork('malformed').entry, resource: '{invalid-json' };
        await workQueue.enqueue(valid);
        await workQueue.enqueue(malformed);

        expect((await claimWork(port, store.namespace)).map((effect) => effect.effectId)).toEqual(['valid']);
        expect(await workQueue.getItem(valid.key)).toMatchObject({ status: EntityStatus.RESERVED, dequeueAudit: { attempts: 1 } });
        expect(await workQueue.getItem(malformed.key)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 1, nextTs: undefined }
        });
    });

    it.each([
        { effectId: 'owner', inboxKey: { topicId: 'chat', resourceId: 'wrong', contextId: 'room' } },
        { effectId: 'owner', inboxKey: { topicId: 'chat', resourceId: 'resource', contextId: 1 } },
        { effectId: 1 }
    ])('rejects malformed buffered delivery ownership before resolving predecessors', async (delivery) => {
        const { backend, store } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, { ...snapshot, delivery });
        });

        await expect(store.readOrderedDelivery(snapshot.trackKey, 4)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each([
        { kind: 'forward-message', message: { senderId: 'sender:with:delimiter', msgId: 'message' }, fromPeerId: 'sender', plan: {} },
        { kind: 'forward-message', message: { senderId: 'sender:with:delimiter', msgId: 'message' }, fromPeerId: 'sender', retryPeerIds: [''] },
        { kind: 'send-control', msg: message },
        { kind: 'unknown' },
        { kind: 'send-control', msg: { ...message, payload: { typeId: 'al.control.ack.v3', resource: '{}' } } }
    ])('terminalizes corrupt work payloads at observed reservation', async (payload) => {
        const { store, workQueue, port } = createFixture();
        const entry = {
            ...createWork().entry,
            resource: JSON.stringify({ namespace: 'inbound', effectId: 'effect', payload })
        };
        await workQueue.enqueue(entry);
        expect(await claimWork(port, store.namespace)).toEqual([]);
        expect(await workQueue.getItem(entry.key)).toMatchObject({ status: EntityStatus.NON_RETRYABLE });
    });

    it.each(
        [
            { name: 'track', payload: { kind: 'release-buffered', trackKey: 'another-track', seq: 2 } },
            { name: 'sequence', payload: { kind: 'release-buffered', trackKey: toALOrderingTrackKey(message)!, seq: 50 } },
            {
                name: 'message',
                payload: {
                    kind: 'dispatch-local',
                    message: { senderId: message.id.senderId, msgId: 'another-message' }
                }
            },
            {
                name: 'non-delivery',
                payload: {
                    kind: 'forward-message',
                    message: toMessageReference(message),
                    fromPeerId: 'sender'
                }
            }
        ] satisfies readonly { name: string; payload: ALInboundDurableEffect; }[]
    )(
        'rejects a structurally valid effect with a mismatched $name delivery owner',
        async ({ payload }) => {
            const { backend, store, workQueue } = createFixture();
            const snapshot = createBufferedSnapshot();
            await backend.write(async (transaction) => {
                await writeCanonicalMessage(transaction);
                await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
                await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, { ...snapshot, delivery: { effectId: 'owner' } });
            });

            await workQueue.enqueue(createWork('owner', payload).entry);
            await expect(store.readOrderedDelivery(snapshot.trackKey, 3)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        }
    );

    it('requires durable delivery progress before a cleaned-up work owner can be skipped', async () => {
        const { backend, store, workQueue, port } = createFixture();
        const snapshot = createBufferedSnapshot();
        await backend.write(async (transaction) => {
            await writeCanonicalMessage(transaction);
            await transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 1, expireAtTimestamp: Date.now() + 60_000 });
            await transaction.set(`inbound:buffered:${snapshot.trackKey}:2`, { ...snapshot, delivery: { effectId: 'owner' } });
        });
        const work = createWork('owner', { kind: 'release-buffered', trackKey: snapshot.trackKey, seq: 2 });
        await workQueue.enqueue(work.entry);
        expect(await store.readOrderedDelivery(snapshot.trackKey, 3)).toEqual({ completedThrough: 1, predecessor: { kind: 'effect' } });
        const [reservation] = await claimWork(port, store.namespace);
        await workQueue.releaseEntries([{ entry: reservation!.entry, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);
        await workQueue.removeItem(work.entry.key);
        expect(await store.readOrderedDelivery(snapshot.trackKey, 3)).toEqual({ completedThrough: 1, predecessor: { kind: 'resync-required' } });
        await backend.write((transaction) =>
            transaction.set(`inbound:delivered:${snapshot.trackKey}`, { completedThrough: 2, expireAtTimestamp: Date.now() + 60_000 })
        );
        expect(await store.readOrderedDelivery(snapshot.trackKey, 3)).toEqual({ completedThrough: 2, predecessor: undefined });
    });

    it('refuses a control history the previous build stored, never reading it as unsigned', () => {
        const { proof: _proof, ...previousAck } = toTestALAckPayload({
            ackedMsgId: 'message',
            fromPeerId: 'downstream',
            toPeerId: 'receiver'
        });
        const { originPeerId: _origin, proof: _nackProof, ...previousNack } = toTestALNackPayload({
            msgId: 'message',
            fromPeerId: 'downstream',
            toPeerId: 'receiver',
            reason: 'not-subscribed'
        });

        expect(() => decodeALAdmissionControlValue({ kind: 'acks', values: [previousAck] }, 'message', 'acks'))
            .toThrow(TypeError);
        expect(() => decodeALAdmissionControlValue({ kind: 'nacks', values: [previousNack] }, 'message', 'nacks'))
            .toThrow(TypeError);
    });

    it('rejects control history whose message ID differs from the trusted requested slot', async () => {
        const { backend, store } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:control:acks:message:sender%3Awith%3Adelimiter', {
                kind: 'acks',
                values: [toTestALAckPayload({
                    ackedMsgId: 'different',
                    originPeerId: message.id.senderId,
                    logicalRecipientPeerId: 'downstream',
                    fromPeerId: 'downstream',
                    toPeerId: 'receiver',
                    status: 'delivered',
                    observedAtEpochMs: 1,
                    carrier: 'rtc'
                })]
            });
        });

        // A complete entry, so the refusal is the message-ID guard and not a missing field.
        const read = readIncoming(store, message);
        await expect(read).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        await expect(read).rejects.toMatchObject({
            cause: new TypeError('Stored admission control belongs to another message')
        });
    });

    it.each([
        { senderId: 'sender:with:delimiter' },
        { senderId: 1, msgId: 'message' },
        { senderId: 'sender:with:delimiter', msgId: 1 },
        { senderId: 'sender:with:delimiter', msgId: 'message', route: 'chat' }
    ])('marks malformed embedded message references as NON_RETRYABLE', async (reference) => {
        const { store, workQueue, port } = createFixture();
        const entry = {
            ...createWork().entry,
            resource: JSON.stringify({
                namespace: 'inbound',
                effectId: 'effect',
                payload: { kind: 'dispatch-local', message: reference }
            })
        };
        await workQueue.enqueue(entry);
        expect(await claimWork(port, store.namespace)).toEqual([]);
        expect(await workQueue.getItem(entry.key)).toMatchObject({ status: EntityStatus.NON_RETRYABLE });
    });

    it.each([
        { namespace: 'wrong-scope', effectId: 'effect' },
        { namespace: 'inbound', effectId: 'prefix:effect' }
    ])('rejects queued work whose stored identity differs from its slot', async (identity) => {
        const { store, workQueue, port } = createFixture();
        const work = createWork();
        const entry = { ...work.entry, resource: JSON.stringify({ ...identity, payload: work.payload }) };
        expect(() => decodeALInboundWorkEntry(entry, 'inbound')).toThrow(ALAdmissionCorruptionError);
        await workQueue.enqueue(entry);
        expect(await claimWork(port, store.namespace)).toEqual([]);
        expect(await workQueue.getItem(entry.key)).toMatchObject({ status: EntityStatus.NON_RETRYABLE });
    });

    it('rejects queued work whose type names no carrier of its namespace', () => {
        const entry = { ...createWork().entry, typeId: toALInboundWorkType('other-scope', 'ws') };

        expect(() => decodeALInboundWorkEntry(entry, 'inbound')).toThrow(ALAdmissionCorruptionError);
    });

    it.each([
        { named: 'names no carrier', carrier: undefined },
        { named: 'names a carrier other than its row type', carrier: 'rtc' }
    ])('rejects a retained control admission that $named', ({ carrier }) => {
        const ack = createAcknowledgement('receiver');
        const expiresAtMs = Date.now() + 60_000;
        const retained = computeALInboundWorkEntry({
            signsForRecipient: false,
            namespace: 'inbound',
            effectId: toALInboundPendingControlId(ack),
            payload: { kind: 'admit-control', msg: ack, carrier: 'ws', expiresAtMs },
            observedAtMs: Date.now(),
            expireAtTimestamp: expiresAtMs,
            carrier: 'ws'
        });
        const entry = {
            ...retained.entry,
            resource: JSON.stringify({
                namespace: 'inbound',
                effectId: retained.effectId,
                payload: { kind: 'admit-control', msg: ack, carrier, expiresAtMs }
            })
        };

        expect(decodeALInboundWorkEntry(retained.entry, 'inbound').payload).toMatchObject({ carrier: 'ws' });
        expect(() => decodeALInboundWorkEntry(entry, 'inbound')).toThrow(ALAdmissionCorruptionError);
    });

    it('refuses a durable effect write whose carrier differs from the type its entry names', () => {
        const work = createWork();

        expect(validateALInboundWorkWrites([work], 'inbound').right).toEqual([work]);
        expect(validateALInboundWorkWrites([{ ...work, carrier: 'rtc' }], 'inbound').left).toEqual({
            code: 'malformed',
            message: 'Inbound admission work differs from its computed value'
        });
    });

    it('rolls back earlier admission writes when the existing durable effect is corrupt', async () => {
        const { state, store, workQueue } = createFixture();
        const work = createWork();
        await workQueue.enqueue({ ...work.entry, resource: '{invalid-json' });

        await expect(store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: message.id.msgId,
                    senderId: message.id.senderId,
                    source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp: work.expireAtTimestamp
            }],
            durableEffects: [work]
        })).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
        expect([...state.data.keys()]).toEqual([]);
        expect((await workQueue.getItem(work.entry.key))?.resource).toBe('{invalid-json');
    });

    it('rejects a durable effect identity reused for different payload ownership', async () => {
        const { store } = createFixture();
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [],
            durableEffects: [createWork()]
        });

        await expect(store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [],
            durableEffects: [createWork('effect', { kind: 'release-buffered', trackKey: 'other-track', seq: 2 })]
        })).rejects.toMatchObject({
            name: 'ALAdmissionCorruptionError',
            key: JSON.stringify(toALInboundWorkKey('inbound', 'effect'))
        });
    });

    it('retains independent provenance for the same message id from distinct senders', async () => {
        const { backend, state, store } = createFixture();
        const secondMessage = {
            ...message,
            id: { ...message.id, senderId: 'second-sender' }
        };
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: message.id.msgId,
                    senderId: message.id.senderId,
                    source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp: Date.now() + 60_000
            }],
            durableEffects: []
        });
        expect(
            await store.commitBundle({
                admissionExpiresAtMs: null,
                senderId: secondMessage.id.senderId,
                observations: (await readIncoming(store, secondMessage)).observations,
                mutations: [{
                    kind: 'set-msg-owner',
                    value: {
                        msgId: secondMessage.id.msgId,
                        senderId: secondMessage.id.senderId,
                        source: {
                            kind: 'ws-client',
                            peerId: secondMessage.id.senderId,
                            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
                        },
                        supersedenceKey: null,
                        deliveredLocally: true
                    },
                    expireAtTimestamp: Date.now() + 60_000
                }],
                durableEffects: []
            })
        ).toBe('committed');

        expect((await readOwner(backend, store.namespace))?.source)
            .toEqual({ kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } });
        expect((await readOwner(backend, store.namespace, secondMessage))?.source)
            .toEqual({ kind: 'ws-client', peerId: secondMessage.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } });
        expect([...state.data.keys()].filter((key) => key.startsWith('inbound:msg-owner:')).sort()).toEqual([
            'inbound:msg-owner:message:second-sender',
            'inbound:msg-owner:message:sender%3Awith%3Adelimiter'
        ]);
    });

    it('rejects an ambiguous acknowledgement without narrowing same-ID message admission', async () => {
        const { state, store, control } = createFixture();
        const expireAtTimestamp = Date.now() + 60_000;
        const firstIndex = {
            ambiguous: false,
            values: [{ peerId: 'receiver', senderId: message.id.senderId }]
        } as const;
        expect(
            await store.commitBundle(createPendingAdmissionBundle({
                senderId: message.id.senderId,
                observations: (await readIncoming(store, message)).observations,
                nextIndex: firstIndex,
                expireAtTimestamp
            }))
        ).toBe('committed');
        expect(
            await store.commitBundle(createPendingAdmissionBundle({
                senderId: 'second-sender',
                observations: (await readIncoming(store, { ...message, id: { ...message.id, senderId: 'second-sender' } })).observations,
                nextIndex: { ambiguous: false, values: [{ peerId: 'receiver', senderId: null }] },
                expireAtTimestamp
            }))
        ).toBe('committed');

        expect(await control.admit(createAcknowledgement('receiver'), WS_ARRIVAL)).toEqual({ kind: 'not-handled' });
        expect([...state.data.keys()].filter((key) => key.startsWith('inbound:control:pending:')).sort())
            .toEqual([
                'inbound:control:pending:message:second-sender',
                'inbound:control:pending:message:sender%3Awith%3Adelimiter'
            ]);
    });

    it('retains admit-control work when pending receipt progress changes after an ACK read', async () => {
        const { state, backend, store, port, control } = createFixture();
        await seedPendingAcknowledgement(store, ['receiver']);
        const write = backend.write.bind(backend);
        vi.spyOn(backend, 'write').mockImplementationOnce(async (operation) => {
            await write(async (transaction) => {
                await transaction.set(
                    'inbound:control:pending:message:sender%3Awith%3Adelimiter',
                    {
                        kind: 'pending',
                        value: {
                            toPeerId: 'upstream',
                            status: 'subtree-complete',
                            localReady: false,
                            expectedFromPeerIds: ['receiver'],
                            ackedFromPeerIds: [],
                            outsideAudiencePeerIds: [],
                            expireAtTimestamp: Date.now() + 60_000,
                            carrier: 'ws'
                        }
                    },
                    Date.now() + 60_000
                );
            });
            return await write(operation);
        });

        expect(await control.admit(createAcknowledgement('receiver'), WS_ARRIVAL)).toEqual({ kind: 'pending-control' });
        expect(state.data.has('inbound:control:acks:message:sender%3Awith%3Adelimiter')).toBe(false);
        expect((await claimWork(port, store.namespace)).map((effect) => effect.payload.kind)).toEqual(['admit-control']);
    });

    it('retains admit-control work when another sender makes ACK ownership ambiguous after the read', async () => {
        const { state, backend, store, port, control } = createFixture();
        await seedPendingAcknowledgement(store, ['receiver']);
        const write = backend.write.bind(backend);
        vi.spyOn(backend, 'write').mockImplementationOnce(async (operation) => {
            await write((transaction) =>
                transaction.set(
                    'inbound:control:owners:message',
                    { ambiguous: false, values: [{ peerId: 'receiver', senderId: null }] },
                    Date.now() + 60_000
                )
            );
            return await write(operation);
        });

        expect(await control.admit(createAcknowledgement('receiver'), WS_ARRIVAL)).toEqual({ kind: 'pending-control' });
        expect(state.data.has('inbound:control:acks:message:sender%3Awith%3Adelimiter')).toBe(false);
        expect(state.data.get('inbound:control:pending:message:sender%3Awith%3Adelimiter')).toBeDefined();
        expect((await claimWork(port, store.namespace)).map((effect) => effect.payload.kind)).toEqual(['admit-control']);
    });

    it('treats retained ACK state without provenance as typed corruption', async () => {
        const { backend, control } = createFixture();
        await backend.write(async (transaction) => {
            await transaction.set('inbound:control:owners:message', {
                ambiguous: false,
                values: [{ peerId: 'receiver', senderId: message.id.senderId }]
            });
            await transaction.set('inbound:control:pending:message:sender%3Awith%3Adelimiter', {
                kind: 'pending',
                value: {
                    toPeerId: 'upstream',
                    status: 'subtree-complete',
                    localReady: false,
                    expectedFromPeerIds: ['receiver'],
                    ackedFromPeerIds: [],
                    outsideAudiencePeerIds: []
                }
            });
        });

        await expect(control.admit(createAcknowledgement('receiver'), WS_ARRIVAL))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it('caps ACK diagnostics while completing the independent frozen audience snapshot', async () => {
        const { state, backend, store, control } = createFixture();
        const expectedPeerIds = Array.from({ length: 256 }, (_, index) => `receiver-${index}`);
        await seedPendingAcknowledgement(store, expectedPeerIds, expectedPeerIds.slice(0, -1));
        const values = [
            ...expectedPeerIds.slice(0, -1).map((fromPeerId, observedAtEpochMs) => (toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                originPeerId: message.id.senderId,
                logicalRecipientPeerId: fromPeerId,
                fromPeerId,
                toPeerId: 'self',
                status: 'accepted' as const,
                observedAtEpochMs,
                carrier: 'ws' as const
            }))),
            toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                originPeerId: message.id.senderId,
                logicalRecipientPeerId: expectedPeerIds[0]!,
                fromPeerId: expectedPeerIds[0]!,
                toPeerId: 'self',
                status: 'delivered' as const,
                observedAtEpochMs: 256,
                carrier: 'ws' as const
            })
        ];
        await backend.write((transaction) =>
            transaction.set(
                'inbound:control:acks:message:sender%3Awith%3Adelimiter',
                { kind: 'acks', values },
                Date.now() + 60_000
            )
        );

        expect(await control.admit(createAcknowledgement('receiver-255'), WS_ARRIVAL)).toMatchObject({
            kind: 'committed',
            acceptance: { handled: true }
        });
        // The completed row stays until it expires, so a child ACK that arrives after completion is still relayed.
        expect(state.data.has('inbound:control:pending:message:sender%3Awith%3Adelimiter')).toBe(true);
        const incoming = await readIncoming(store, message);
        expect(incoming.pendingAck?.ackedFromPeerIds).toHaveLength(256);
        expect(incoming.acks).toHaveLength(256);
    });

    it('round-trips the local-delivery reference and retains the message once', async () => {
        const { backend, state, store, port } = createFixture();
        const retainUntilMs = Date.now() + 120_000;
        const work = createWork('dispatch', { kind: 'dispatch-local', message: toMessageReference(message) });
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [{
                kind: 'set-inbound-message',
                value: { msgId: message.id.msgId, senderId: message.id.senderId, msg: message, retainUntilMs },
                expireAtTimestamp: retainUntilMs
            }],
            durableEffects: [work]
        });
        const [claimed] = await claimWork(port, store.namespace);
        expect(claimed?.payload).toEqual({ kind: 'dispatch-local', message: toMessageReference(message) });
        expect(
            (await readALInboundStoredMessage({
                database: backend,
                namespace: store.namespace,
                reference: toMessageReference(message)
            }))?.msg
        ).toEqual(message);
        expect([...state.data.keys()].filter((key) => key.startsWith('inbound:message:'))).toEqual([
            'inbound:message:sender%3Awith%3Adelimiter:message'
        ]);
    });
});

async function seedPendingAcknowledgement(
    store: ALInboundAdmissionStore,
    expectedFromPeerIds: readonly string[],
    ackedFromPeerIds: readonly string[] = []
): Promise<void> {
    const expireAtTimestamp = Date.now() + 60_000;
    expect(
        await store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: message.id.senderId,
            observations: (await readIncoming(store, message)).observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: message.id.msgId,
                    senderId: message.id.senderId,
                    source: { kind: 'ws-client', peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-pending',
                msgId: message.id.msgId,
                senderId: message.id.senderId,
                value: {
                    kind: 'pending',
                    value: {
                        toPeerId: 'upstream',
                        status: 'subtree-complete',
                        localReady: true,
                        expectedFromPeerIds,
                        ackedFromPeerIds,
                        outsideAudiencePeerIds: [],
                        expireAtTimestamp,
                        carrier: 'ws'
                    }
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-owners',
                msgId: message.id.msgId,
                value: {
                    ambiguous: false,
                    values: expectedFromPeerIds.map((peerId) => ({ peerId, senderId: message.id.senderId }))
                },
                expireAtTimestamp
            }],
            durableEffects: []
        })
    ).toBe('committed');
}

function createAcknowledgement(fromPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${fromPeerId}`, ts: 1, senderId: fromPeerId, traceId: 'trace-al-inbound-persistence-validation' },
        toTestALAckPayload({
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: fromPeerId,
            fromPeerId,
            toPeerId: 'self',
            status: 'delivered',
            observedAtEpochMs: 1,
            carrier: 'ws'
        })
    );
}
