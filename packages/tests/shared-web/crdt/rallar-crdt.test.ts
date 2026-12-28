// @vitest-environment happy-dom

import '../../setup-browser-indexeddb.ts';

import { requireRallarCrdtUpdate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/crdt/require-rallar-crdt-update.ts';
import { DEFAULT_RALLAR_CRDT_DB_NAME, RALLAR_CRDT_LOCAL_STORE_NAMES } from '@shared-web/browser/crdt/browser-crdt-local-store.ts';
import { createRallarCrdtFacade } from '@shared-web/browser/rallar-crdt.ts';
import { createRallarDataFacade, type RallarDataScope } from '@shared-web/browser/rallar-data.ts';
import { createRallarFacade } from '@shared-web/browser/rallar.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    InMemoryRallarCrdtMetricsSink,
    isRallarCrdtEncryptedOperationBatch,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    rallarCrdtBatch,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentTypePolicy
} from '@shared/crdt/mod.ts';
import { afterEach, describe, expect, it } from 'vitest';

import {
    createHttpCatchUpResponse,
    createOneEditCatchUpPage,
    createOversizedRefusingCrdtTransport,
    createTransportDocument,
    FakeBroadcastChannel,
    FakeCrdtTransportNetwork,
    requireRefusal,
    testKeyring,
    UNCONNECTED_PAGE_LIMITS,
    waitFor,
    type CrdtTestDocument
} from './rallar-crdt-test-runtime.ts';

const roomRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    groupId: 'room-1'
};

const resolveTestDataScopeKey = (scope: RallarDataScope): string => String(scope);

describe('Rallar CRDT browser facade', () => {
    const originalBroadcastChannel = globalThis.BroadcastChannel;

    afterEach(() => {
        globalThis.BroadcastChannel = originalBroadcastChannel;
        FakeBroadcastChannel.clear();
    });

    it('is exposed on the main Rallar facade as a local-only document API', async () => {
        const facade = createRallarFacade();
        facade.setDefaults({
            applicationId: 'rallar-test',
            workspaceId: 'main'
        });
        const document = await facade.crdt.open<CrdtTestDocument>(
            'mission-notes',
            {
                persist: false,
                tabSync: false
            }
        );

        await document.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'register.set',
                    path: ['title'],
                    policy: 'lww',
                    value: 'North entrance'
                }
            ])
        );

        expect(document.read()).toEqual({
            title: 'North entrance'
        });
        expect(await document.sync()).toMatchObject({
            status: 'local-only',
            transport: 'local-only'
        });
    });

    it('offers ordered-list helpers and actor-scoped undo/redo metadata', async () => {
        const document = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            })
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'checklist',
            documentId: roomRef.groupId,
            scope: {
                kind: 'room',
                roomRef
            },
            persist: false,
            tabSync: false,
            replicaId: 'replica-sequence',
            actorId: 'actor-a'
        });

        const insert = requireRallarCrdtUpdate(
            await document.sequenceInsert(
                {
                    path: ['items'],
                    elementId: 'item-a',
                    positionId: 'a',
                    value: { text: 'Alpha' }
                },
                {
                    operationGroupId: 'actor-a:add-alpha'
                }
            )
        );
        const beta = requireRallarCrdtUpdate(
            await document.sequenceInsert({
                path: ['items'],
                elementId: 'item-b',
                positionId: 'b',
                value: { text: 'Beta' }
            })
        );
        await document.sequenceMove({
            path: ['items'],
            elementId: 'item-b',
            positionId: '0',
            observedUpdateIds: [beta.updateId]
        });

        expect(document.read()).toEqual({
            items: [{ text: 'Beta' }, { text: 'Alpha' }]
        });
        expect(document.operationGroupUpdateIds('actor-a:add-alpha')).toEqual([
            insert.updateId
        ]);

        const undo = requireRallarCrdtUpdate(
            await document.undoOperationGroup({
                targetOperationGroupId: 'actor-a:add-alpha',
                operations: [
                    {
                        kind: 'sequence.delete',
                        path: ['items'],
                        elementId: 'item-a',
                        observedUpdateIds: [insert.updateId]
                    }
                ]
            })
        );

        expect(undo.payload.undo).toMatchObject({
            actorId: 'actor-a',
            targetOperationGroupId: 'actor-a:add-alpha',
            targetUpdateIds: [insert.updateId]
        });
        expect(document.read()).toEqual({
            items: [{ text: 'Beta' }]
        });

        const redo = requireRallarCrdtUpdate(
            await document.redoOperationGroup({
                targetOperationGroupId: 'undo:actor-a:add-alpha',
                operations: [
                    {
                        kind: 'sequence.insert',
                        path: ['items'],
                        elementId: 'item-a-redo',
                        positionId: 'z',
                        value: { text: 'Alpha' }
                    }
                ]
            })
        );

        expect(redo.payload.redo).toMatchObject({
            actorId: 'actor-a',
            targetOperationGroupId: 'undo:actor-a:add-alpha',
            targetUpdateIds: [undo.updateId]
        });
        expect(document.read()).toEqual({
            items: [{ text: 'Beta' }, { text: 'Alpha' }]
        });
    });

    it('offers numeric counter and min/max helpers', async () => {
        const document = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            })
        }).open<CrdtTestDocument>('room-metrics', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'metrics',
            documentId: roomRef.groupId,
            scope: {
                kind: 'room',
                roomRef
            },
            persist: false,
            tabSync: false,
            replicaId: 'replica-numeric'
        });

        await document.counterIncrement(['votes']);
        await document.counterAdd({
            path: ['votes'],
            delta: 4
        });
        await document.counterDecrement(['votes']);
        await document.numberMin({
            path: ['latencyMs'],
            value: 42
        });
        await document.numberMin({
            path: ['latencyMs'],
            value: 21
        });
        await document.numberMax({
            path: ['score'],
            value: 7
        });
        await document.numberMax({
            path: ['score'],
            value: 11
        });

        expect(document.read()).toEqual({
            votes: 4,
            latencyMs: 21,
            score: 11
        });
    });

    it('persists snapshots, pending updates, and seen updates through close/reopen', async () => {
        globalThis.BroadcastChannel = FakeBroadcastChannel as never;

        const dbName = `rallar-crdt-${crypto.randomUUID()}`;
        const firstFacade = createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            }),
            readDefaults: () => ({
                applicationId: 'rallar-test',
                workspaceId: 'main'
            })
        });
        const first = await firstFacade.open<CrdtTestDocument>(
            'mission-notes',
            {
                dbName,
                tabSync: false
            }
        );

        const update = requireRallarCrdtUpdate(
            await first.applyLocal(
                rallarCrdtBatch([
                    {
                        kind: 'map.set',
                        path: [],
                        key: 'title',
                        value: 'Persisted title'
                    }
                ])
            )
        );

        expect(first.pendingUpdates().map((entry) => entry.updateId)).toEqual([
            update.updateId
        ]);
        expect(first.health()).toMatchObject({
            pendingUpdateCount: 1,
            seenUpdateCount: 1
        });
        await first.close();

        expect(
            FakeBroadcastChannel.names().some((name) => name.startsWith('rallar-data:'))
        ).toBe(false);

        const secondFacade = createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            }),
            readDefaults: () => ({
                applicationId: 'rallar-test',
                workspaceId: 'main'
            })
        });
        const second = await secondFacade.open<CrdtTestDocument>(
            'mission-notes',
            {
                dbName,
                tabSync: false
            }
        );

        expect(second.read()).toEqual({
            title: 'Persisted title'
        });
        expect(second.pendingUpdates().map((entry) => entry.updateId)).toEqual([
            update.updateId
        ]);
        expect(second.health()).toMatchObject({
            pendingUpdateCount: 1,
            seenUpdateCount: 1
        });
        await second.destroy();
    });

    it('keeps an update applied before the page knew its limit, then refused as oversized, pending and listed failed for good, with its edit, through close/reopen', async () => {
        const dbName = `rallar-crdt-${crypto.randomUUID()}`;
        const refusal = 'The payload is over its topic\'s declared limit.';
        const metrics = new InMemoryRallarCrdtMetricsSink();
        const openDocument = async () =>
            await createRallarCrdtFacade({
                ...UNCONNECTED_PAGE_LIMITS,
                data: createRallarDataFacade({
                    manager: new RepositoryManager(),
                    resolveScopeKey: resolveTestDataScopeKey
                }),
                readTransport: () => createOversizedRefusingCrdtTransport(refusal)
            }).open<CrdtTestDocument>('room-notes', {
                applicationId: roomRef.applicationId,
                workspaceId: roomRef.workspaceId,
                documentId: roomRef.groupId,
                scope: { kind: 'room', roomRef },
                transport: 'ws',
                dbName,
                tabSync: false,
                metrics
            });
        const first = await openDocument();

        const applied = requireRallarCrdtUpdate(
            await first.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Refused title' }]))
        );

        expect(metrics.events().filter((event) => event.name === 'crdt.pending.failed.count').map((event) => event.value))
            .toEqual([0, 1]);
        await first.close();

        const second = await openDocument();

        expect(second.read()).toEqual({ title: 'Refused title' });
        expect(second.pendingUpdates()).toEqual([applied]);
        expect(second.failedPendingUpdates()).toEqual([
            { update: applied, failedAtEpochMs: expect.any(Number), retryable: false, reason: refusal }
        ]);
        expect(second.health()).toMatchObject({ pendingUpdateCount: 1, failedPendingUpdateCount: 1, updateLogLag: 1 });
        await second.destroy();
    });

    it('stores nothing of an edit refused before it was applied, and sends nothing of it to other tabs', async () => {
        globalThis.BroadcastChannel = FakeBroadcastChannel as never;
        const dbName = `rallar-crdt-${crypto.randomUUID()}`;
        const openTab = async (replicaId: string) =>
            await createRallarCrdtFacade({
                data: createRallarDataFacade({
                    manager: new RepositoryManager(),
                    resolveScopeKey: resolveTestDataScopeKey
                }),
                readWsTopicPolicy: () => undefined,
                readMessageMaxPayloadBytes: () => 1024
            }).open<CrdtTestDocument>('room-notes', {
                applicationId: roomRef.applicationId,
                workspaceId: roomRef.workspaceId,
                documentId: roomRef.groupId,
                scope: { kind: 'room', roomRef },
                dbName,
                replicaId
            });
        const first = await openTab('tab-a');
        const second = await openTab('tab-b');

        const refusal = requireRefusal(
            await first.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'x'.repeat(1024) }]))
        );
        await first.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'summary', value: 'Kept' }]));

        expect(refusal).toMatchObject({ kind: 'refused', reason: 'oversized', maxPayloadBytes: 1024 });
        // The later edit reaches the other tab, and the refused one never did.
        await waitFor(() => JSON.stringify(second.read()) === '{"summary":"Kept"}');
        expect(second.read()).toEqual({ summary: 'Kept' });
        await first.close();
        const reopened = await openTab('tab-a');
        expect(reopened.read()).toEqual({ summary: 'Kept' });
        expect(reopened.pendingUpdates().map((update) => update.payload)).toEqual([
            rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'summary', value: 'Kept' }])
        ]);
        await reopened.destroy();
        await second.destroy();
    });

    it('quarantines corrupt local artifacts during hydration', async () => {
        const data = createRallarDataFacade({
            manager: new RepositoryManager(),
            resolveScopeKey: resolveTestDataScopeKey
        });
        const ref = {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            scope: 'room' as const,
            documentType: 'checklist',
            documentId: roomRef.groupId,
            roomRef
        };
        const documentKey = toRallarCrdtDocumentKey(ref);
        const snapshotStore = await data.open<object>(
            RALLAR_CRDT_LOCAL_STORE_NAMES.snapshots,
            {
                dbName: DEFAULT_RALLAR_CRDT_DB_NAME,
                scope: 'app',
                sync: false
            }
        );
        const pendingStore = await data.open<object>(
            RALLAR_CRDT_LOCAL_STORE_NAMES.pendingUpdates,
            {
                dbName: DEFAULT_RALLAR_CRDT_DB_NAME,
                scope: 'app',
                sync: false
            }
        );
        await snapshotStore.set(encodeURIComponent(documentKey), {
            protocolVersion: 99
        });
        await pendingStore.set(`${encodeURIComponent(documentKey)}/bad`, {
            bad: true
        });
        const failedPendingStore = await data.open<string>(
            RALLAR_CRDT_LOCAL_STORE_NAMES.failedPendingUpdates,
            {
                dbName: DEFAULT_RALLAR_CRDT_DB_NAME,
                scope: 'app',
                sync: false
            }
        );
        const dependencyBlockedStore = await data.open<object>(
            RALLAR_CRDT_LOCAL_STORE_NAMES.dependencyBlockedUpdates,
            {
                dbName: DEFAULT_RALLAR_CRDT_DB_NAME,
                scope: 'app',
                sync: false
            }
        );
        await failedPendingStore.set(`${encodeURIComponent(documentKey)}/not-a-record`, 'corrupt');
        await dependencyBlockedStore.set(`${encodeURIComponent(documentKey)}/no-update`, { blockedAtEpochMs: 1 });

        const document = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: ref.applicationId,
            workspaceId: ref.workspaceId,
            documentType: ref.documentType,
            documentId: ref.documentId,
            scope: {
                kind: 'room',
                roomRef
            },
            replicaId: 'replica-corrupt',
            transport: 'local-only'
        });

        expect(document.health()).toMatchObject({
            corruptLocalArtifactCount: 4,
            pendingUpdateCount: 0
        });
        expect(document.read()).toEqual({});
        await document.destroy();
    });

    it('syncs same-origin tabs through CRDT update BroadcastChannel messages', async () => {
        globalThis.BroadcastChannel = FakeBroadcastChannel as never;

        const dbName = `rallar-crdt-${crypto.randomUUID()}`;
        const first = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            })
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'checklist',
            documentId: roomRef.groupId,
            scope: {
                kind: 'room',
                roomRef
            },
            dbName,
            replicaId: 'tab-a'
        });
        const second = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            })
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'checklist',
            documentId: roomRef.groupId,
            scope: {
                kind: 'room',
                roomRef
            },
            dbName,
            replicaId: 'tab-b'
        });

        await first.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'orset.add',
                    path: ['items'],
                    elementId: 'a',
                    value: { text: 'Inspect north entrance', done: false }
                }
            ])
        );
        await second.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'orset.add',
                    path: ['items'],
                    elementId: 'b',
                    value: { text: 'Check supply cache', done: false }
                }
            ])
        );

        await waitFor(
            () => JSON.stringify(first.read()) === JSON.stringify(second.read())
        );

        expect(first.read()).toEqual({
            items: [
                { text: 'Inspect north entrance', done: false },
                { text: 'Check supply cache', done: false }
            ]
        });
        expect(
            FakeBroadcastChannel.names().some((name) => name.startsWith('rallar-crdt:'))
        ).toBe(true);
        expect(
            FakeBroadcastChannel.names().some((name) => name.startsWith('rallar-data:'))
        ).toBe(false);

        await first.destroy();
        await second.destroy();
    });

    it('accepts WS and RTC transport choices while reporting live sync as deferred', async () => {
        const metrics = new InMemoryRallarCrdtMetricsSink();
        const facade = createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            }),
            readDefaults: () => ({
                applicationId: 'rallar-test',
                workspaceId: 'main'
            })
        });
        const document = await facade.open<CrdtTestDocument>(
            'mission-notes',
            {
                persist: false,
                tabSync: false,
                transport: 'ws-then-rtc',
                metrics
            }
        );

        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            transport: 'ws-then-rtc'
        });
        expect(metrics.count('crdt.merge.replay.ms')).toBe(1);
        expect(metrics.count('crdt.sync.bytes')).toBe(1);
    });

    it('converges over mocked WS when the WS strategy is selected', async () => {
        const network = new FakeCrdtTransportNetwork();
        const first = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });
        const second = await createTransportDocument({ replicaId: 'tab-b', network, transport: 'ws' });

        await first.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'WS title'
                }
            ])
        );

        await waitFor(
            () => JSON.stringify(second.read()) === '{"title":"WS title"}'
        );

        expect(second.health()).toMatchObject({
            liveReceivedUpdateCount: 1,
            lastLiveTransport: 'ws'
        });
        expect(network.sentUpdateTransports()).toEqual(['ws']);
    });

    it('encrypts live updates and decrypts them before browser merge', async () => {
        const network = new FakeCrdtTransportNetwork();
        const encryption = testKeyring();
        const first = await createTransportDocument({
            replicaId: 'tab-a',
            network,
            transport: 'ws',
            options: { encryption }
        });
        const second = await createTransportDocument({
            replicaId: 'tab-b',
            network,
            transport: 'ws',
            options: { encryption }
        });

        const update = requireRallarCrdtUpdate(
            await first.applyLocal(
                rallarCrdtBatch([
                    {
                        kind: 'map.set',
                        path: [],
                        key: 'title',
                        value: 'Encrypted WS title'
                    }
                ])
            )
        );

        expect(isRallarCrdtEncryptedOperationBatch(update.payload)).toBe(true);
        expect(JSON.stringify(update)).not.toContain('Encrypted WS title');
        await waitFor(
            () => JSON.stringify(second.read()) === '{"title":"Encrypted WS title"}'
        );
        expect(second.health()).toMatchObject({
            liveReceivedUpdateCount: 1,
            lastLiveTransport: 'ws'
        });
    });

    it('converges over mocked RTC when the RTC strategy is selected', async () => {
        const network = new FakeCrdtTransportNetwork();
        const first = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'rtc' });
        const second = await createTransportDocument({ replicaId: 'tab-b', network, transport: 'rtc' });

        await first.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'RTC title'
                }
            ])
        );

        await waitFor(
            () => JSON.stringify(second.read()) === '{"title":"RTC title"}'
        );

        expect(second.health()).toMatchObject({
            liveReceivedUpdateCount: 1,
            lastLiveTransport: 'rtc'
        });
        expect(network.sentUpdateTransports()).toEqual(['rtc']);
    });

    it('uses configured combined and fallback transport order', async () => {
        const combined = new FakeCrdtTransportNetwork();
        const combinedDoc = await createTransportDocument({
            replicaId: 'tab-a',
            network: combined,
            transport: 'ws-then-rtc'
        });
        await createTransportDocument({
            replicaId: 'tab-b',
            network: combined,
            transport: 'ws-then-rtc'
        });

        await combinedDoc.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'Combined title'
                }
            ])
        );

        expect(combined.sentUpdateTransports()).toEqual(['ws', 'rtc']);

        const fallback = new FakeCrdtTransportNetwork({
            rtcStatuses: ['sent', 'sent', 'sent', 'no-route']
        });
        const fallbackDoc = await createTransportDocument({
            replicaId: 'tab-a',
            network: fallback,
            transport: 'rtc-with-ws-fallback'
        });
        const receiver = await createTransportDocument({
            replicaId: 'tab-b',
            network: fallback,
            transport: 'rtc-with-ws-fallback'
        });

        await fallbackDoc.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'Fallback title'
                }
            ])
        );

        await waitFor(
            () => JSON.stringify(receiver.read()) === '{"title":"Fallback title"}'
        );
        expect(fallback.sentUpdateTransports()).toEqual(['rtc', 'ws']);
    });

    // A counter shows a second application, which setting a value would hide.
    it('applies an edit that reaches a peer over WS and over RTC once', async () => {
        const network = new FakeCrdtTransportNetwork();
        const sender = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws-then-rtc' });
        const receiver = await createTransportDocument({ replicaId: 'tab-b', network, transport: 'ws-then-rtc' });

        await sender.counterAdd({ path: ['score'], delta: 3 });
        await waitFor(() => {
            const { liveReceivedUpdateCount = 0, liveDuplicateUpdateCount = 0 } = receiver.health();
            return liveReceivedUpdateCount + liveDuplicateUpdateCount === 2;
        });

        expect(network.sentUpdateTransports()).toEqual(['ws', 'rtc']);
        expect(receiver.read()).toEqual({ score: 3 });
        expect(receiver.health()).toMatchObject({ liveReceivedUpdateCount: 1, liveDuplicateUpdateCount: 1 });
    });

    it('can disable RTC while WS transport continues', async () => {
        const network = new FakeCrdtTransportNetwork();
        const policies: readonly RallarCrdtDocumentTypePolicy[] = [
            {
                documentType: 'checklist',
                rollout: 'durable-beta',
                flags: {
                    rtc: false
                }
            }
        ];
        const sender = await createTransportDocument({
            replicaId: 'tab-a',
            network,
            transport: 'ws-then-rtc',
            options: { policies }
        });
        const receiver = await createTransportDocument({
            replicaId: 'tab-b',
            network,
            transport: 'ws-then-rtc',
            options: { policies }
        });

        await sender.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'WS only title'
                }
            ])
        );

        await waitFor(
            () => JSON.stringify(receiver.read()) === '{"title":"WS only title"}'
        );
        expect(network.sentUpdateTransports()).toEqual(['ws']);
        expect(sender.health()).toMatchObject({
            lastLiveTransport: 'rtc',
            lastLiveSendStatus: 'rtc-disabled'
        });
    });

    it('catches up from a peer when a browser opens after missing live updates', async () => {
        const network = new FakeCrdtTransportNetwork();
        const first = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });

        await first.applyLocal(
            rallarCrdtBatch([
                {
                    kind: 'map.set',
                    path: [],
                    key: 'title',
                    value: 'Catch-up title'
                }
            ])
        );

        const second = await createTransportDocument({ replicaId: 'tab-b', network, transport: 'ws' });

        await waitFor(
            () => JSON.stringify(second.read()) === '{"title":"Catch-up title"}'
        );

        expect(second.health()).toMatchObject({
            liveSyncRequestCount: 1,
            liveSyncResponseCount: 1,
            liveReceivedUpdateCount: 1
        });
    });

    it('clears pending updates after a durable append acceptance response', async () => {
        const network = new FakeCrdtTransportNetwork({
            appendResponses: 'accepted'
        });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });

        const update = requireRallarCrdtUpdate(
            await document.applyLocal(
                rallarCrdtBatch([
                    {
                        kind: 'map.set',
                        path: [],
                        key: 'title',
                        value: 'Durable title'
                    }
                ])
            )
        );

        await waitFor(() => document.pendingUpdates().length === 0);

        expect(document.pendingUpdates()).toEqual([]);
        expect(document.failedPendingUpdates()).toEqual([]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 0,
            lastServerAppendSequence: 1,
            lastServerAckAtEpochMs: 5_000
        });
        expect(update.updateId).toBeTruthy();
    });

    it('moves pending updates to failed pending after a durable append rejection response', async () => {
        const network = new FakeCrdtTransportNetwork({
            appendResponses: 'rejected'
        });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });

        const update = requireRallarCrdtUpdate(
            await document.applyLocal(
                rallarCrdtBatch([
                    {
                        kind: 'map.set',
                        path: [],
                        key: 'title',
                        value: 'Rejected title'
                    }
                ])
            )
        );

        await waitFor(() => document.failedPendingUpdates().length === 1);

        expect(document.pendingUpdates()).toEqual([]);
        expect(document.failedPendingUpdates()).toEqual([
            expect.objectContaining({
                update,
                retryable: false,
                reason: 'Document is archived.'
            })
        ]);
    });

    it.each(
        [
            { refusal: 'unauthorized', reason: 'Not allowed now.' },
            { refusal: 'rate-limited', reason: 'Not possible now.' },
            { refusal: 'storage-failed', reason: 'Not possible now.' }
        ] as const
    )('lists an edit refused as $refusal as failed, keeps it pending, and sends it again on sync', async ({ refusal, reason }) => {
        const network = new FakeCrdtTransportNetwork({ appendResponses: refusal });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });

        const update = requireRallarCrdtUpdate(
            await document.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Early title' }]))
        );

        await waitFor(() => document.failedPendingUpdates().length === 1);
        expect(document.pendingUpdates()).toEqual([update]);
        expect(document.failedPendingUpdates()).toEqual([
            { update, failedAtEpochMs: expect.any(Number), retryable: true, reason }
        ]);

        network.appendResponses = 'accepted';
        await document.sync();

        await waitFor(() => document.pendingUpdates().length === 0);
        expect(document.failedPendingUpdates()).toEqual([]);
    });

    it('ignores a refusal that arrives after the edit was accepted', async () => {
        const network = new FakeCrdtTransportNetwork({ appendResponses: 'accepted' });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });
        const update = requireRallarCrdtUpdate(
            await document.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Title' }]))
        );
        await waitFor(() => document.pendingUpdates().length === 0);

        network.appendResponses = 'unauthorized';
        await network.send('tab-a', 'ws', {
            topicId: RALLAR_CRDT_ROOM_TOPIC_ID,
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            contextId: roomRef.groupId,
            payload: update,
            scope: 'room'
        });
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(document.failedPendingUpdates()).toEqual([]);
    });

    it('forgets a stored refusal once the edit is accepted', async () => {
        const dbName = `rallar-crdt-${crypto.randomUUID()}`;
        const network = new FakeCrdtTransportNetwork({ appendResponses: 'unauthorized' });
        const endpoint = network.createEndpoint('tab-a');
        const openDocument = async () =>
            await createRallarCrdtFacade({
                ...UNCONNECTED_PAGE_LIMITS,
                data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: resolveTestDataScopeKey }),
                readTransport: () => endpoint
            }).open<CrdtTestDocument>('room-checklist', {
                ...roomRef,
                documentType: 'checklist',
                documentId: roomRef.groupId,
                scope: { kind: 'room', roomRef },
                dbName,
                tabSync: false,
                transport: 'ws'
            });
        const first = await openDocument();
        await first.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Early title' }]));
        await waitFor(() => first.failedPendingUpdates().length === 1);
        network.appendResponses = 'accepted';
        await first.sync();
        await waitFor(() => first.pendingUpdates().length === 0);
        await first.close();

        const second = await openDocument();

        expect(second.pendingUpdates()).toEqual([]);
        expect(second.failedPendingUpdates()).toEqual([]);
        await second.destroy();
    });

    it.each([
        { clientId: 'client-a', named: 'client-a' },
        { clientId: undefined, named: 'replica-a' }
    ])('names $named in an undo and a redo when client $clientId is signed in', async ({ clientId, named }) => {
        const document = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: resolveTestDataScopeKey }),
            readClientId: () => clientId
        }).open<CrdtTestDocument>('room-checklist', {
            ...roomRef,
            scope: { kind: 'room', roomRef },
            persist: false,
            tabSync: false,
            replicaId: 'replica-a'
        });
        const operations = [{ kind: 'map.set', path: [], key: 'title', value: 'Title' }] as const;
        await document.applyLocal(rallarCrdtBatch(operations, { operationGroupId: 'group' }));

        const undo = requireRallarCrdtUpdate(await document.undoOperationGroup({ targetOperationGroupId: 'group', operations }));
        const redo = requireRallarCrdtUpdate(
            await document.redoOperationGroup({ targetOperationGroupId: 'undo:group', operations })
        );

        expect([undo.payload.undo?.actorId, redo.payload.redo?.actorId]).toEqual([named, named]);
    });

    it('uses HTTP durable catch-up when no live transport is configured', async () => {
        const document = await createRallarCrdtFacade({
            ...UNCONNECTED_PAGE_LIMITS,
            data: createRallarDataFacade({
                manager: new RepositoryManager(),
                resolveScopeKey: resolveTestDataScopeKey
            })
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'checklist',
            documentId: roomRef.groupId,
            scope: {
                kind: 'room',
                roomRef
            },
            persist: false,
            tabSync: false,
            transport: 'ws',
            durableCatchUp: async (request) => createHttpCatchUpResponse(request)
        });

        expect(document.read()).toEqual({
            title: 'HTTP durable title'
        });
        expect(await document.sync()).toMatchObject({
            status: 'synced',
            transport: 'ws'
        });
        expect(document.health()).toMatchObject({
            lastServerAppendSequence: 1
        });
    });

    it('asks after its own first edit once that is the next stored one', async () => {
        const network = new FakeCrdtTransportNetwork({ appendResponses: 'accepted' });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });
        await document.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Mine' }]));
        await waitFor(() => document.pendingUpdates().length === 0);

        await document.sync();

        expect(network.sentCatchUpPositions().at(-1)).toBe(1);
    });

    it('reads an edit stored before its own acknowledged edit', async () => {
        let answers = false;
        const network = new FakeCrdtTransportNetwork({
            appendResponses: 'accepted',
            storedBefore: 1,
            answerCatchUp: (request) => createOneEditCatchUpPage(request, answers ? 1 : 0)
        });
        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });
        await document.applyLocal(rallarCrdtBatch([{ kind: 'map.set', path: [], key: 'title', value: 'Mine' }]));
        await waitFor(() => document.pendingUpdates().length === 0);
        expect(document.health()).toMatchObject({ lastServerAppendSequence: 2 });

        answers = true;
        await document.sync();

        await waitFor(() => 'edit-1' in document.read());
        expect(document.read()).toEqual({ title: 'Mine', 'edit-1': 'stored' });
    });

    it('reads every page of stored edits over WS', async () => {
        const network = new FakeCrdtTransportNetwork({ answerCatchUp: (request) => createOneEditCatchUpPage(request, 3) });

        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });

        await waitFor(() => 'edit-3' in document.read());
        expect(document.read()).toEqual({ 'edit-1': 'stored', 'edit-2': 'stored', 'edit-3': 'stored' });
        expect(network.sentCatchUpPositions()).toEqual([undefined, 1, 2]);
    });

    it('stops at a page that claims more but moves no further', async () => {
        const network = new FakeCrdtTransportNetwork({
            answerCatchUp: (request) => {
                const response = createOneEditCatchUpPage(request, 0);
                return { ...response, page: { ...response.page, hasMore: true } };
            }
        });

        const document = await createTransportDocument({ replicaId: 'tab-a', network, transport: 'ws' });
        await document.sync();

        expect(network.sentCatchUpPositions()).toEqual([undefined, undefined]);
    });

    it('reads every page of stored edits over HTTP', async () => {
        const document = await createRallarCrdtFacade({
            data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: resolveTestDataScopeKey }),
            ...UNCONNECTED_PAGE_LIMITS
        }).open<CrdtTestDocument>('room-checklist', {
            applicationId: 'rallar-test',
            workspaceId: 'main',
            documentType: 'checklist',
            documentId: roomRef.groupId,
            scope: { kind: 'room', roomRef },
            persist: false,
            tabSync: false,
            transport: 'ws',
            durableCatchUp: async (request) => createOneEditCatchUpPage(request, 3)
        });

        await document.sync();

        expect(document.read()).toEqual({ 'edit-1': 'stored', 'edit-2': 'stored', 'edit-3': 'stored' });
    });
});
