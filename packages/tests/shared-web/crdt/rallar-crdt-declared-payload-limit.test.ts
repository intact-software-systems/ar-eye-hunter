import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import {
    RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES,
    RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES,
    type RallarCrdtServerTopicBridgeOptions
} from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { requireRallarCrdtUpdate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/crdt/require-rallar-crdt-update.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { BrowserCrdtDocumentPersistence } from '@shared-web/browser/crdt/browser-crdt-document-persistence.ts';
import { createRallarCrdtMessageTransport } from '@shared-web/browser/crdt/create-rallar-crdt-message-transport.ts';
import type { RallarCrdtDocument, RallarCrdtOpenScope } from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
import type { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type { RallarMessage, RallarMessageListener } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import {
    normalizeRallarMessageSelector,
    type RallarMessageSelectorInput
} from '@shared-web/browser/messages/rallar-message-selectors.ts';
import { createRallarCrdtFacade } from '@shared-web/browser/rallar-crdt.ts';
import { createRallarDataFacade, type RallarDataScope } from '@shared-web/browser/rallar-data.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_SYNC_REQUEST_TYPE_ID,
    RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    rallarCrdtBatch,
    type RallarCrdtEncryptionKeyring,
    type RallarCrdtOperationBatch,
    type RallarCrdtSyncRequestEnvelope,
    type RallarCrdtTransportStrategy,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from '../messages/browser-message-sender-fixture.ts';
import { requireRefusal, testKeyring } from './rallar-crdt-test-runtime.ts';

/** The room the sender fixture resolves every room send to. */
const ROOM_REF: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const ROOM_SCOPE: RallarCrdtOpenScope = { kind: 'room', roomRef: ROOM_REF };
/** The page's own payload limit, which the sender fixture validates every send against. */
const PAGE_MAX_PAYLOAD_BYTES = 64 * 1024;
/** A register value that takes the update's serialized envelope past 16 KiB and keeps it under 64 KiB. */
const OVERSIZED_TITLE = 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES + 1024);
/** The dispatch's refusal detail, which the CRDT transport hands the document as its send's reason. */
const OVERSIZED_DETAIL = 'The payload is over its topic\'s declared limit.';
/** A WS server's own payload limit under the page's own, which binds a carried topic that declares none. */
const ROUTER_MAX_PAYLOAD_BYTES = 8 * 1024;
/** Every page's clock, so two fresh documents frame the same edit in envelopes of the same size. */
const PAGE_NOW_MS = 1_700_000_000_000;

/** One page: its own sender, dispatch and CRDT facade over the carriers' outbox doubles. */
interface DeclaredLimitFixture {
    /** Absent `scope`, the shared room document. */
    openDocument(
        strategy: RallarCrdtTransportStrategy,
        options?: DeclaredLimitDocumentOptions
    ): Promise<RallarCrdtDocument<TitleDocument>>;
    /** Every message a carrier's outbox admitted, in admission order. */
    readonly admitted: CarrierAdmission[];
    /** What the test changes about the page between calls. */
    readonly conditions: PageConditions;
    readonly receive: DeclaredLimitReceive;
}

interface DeclaredLimitDocumentOptions {
    readonly scope?: RallarCrdtOpenScope;
    readonly encryption?: RallarCrdtEncryptionKeyring;
}

/** Hands one page's receive handlers on one carrier a message of one CRDT type, as a peer's would arrive. */
type DeclaredLimitReceive = (carrier: ALDeliveryCarrier, typeId: string, payload: object) => Promise<void>;

interface PageConditions {
    /** While false, the page has no live CRDT transport at all. */
    live: boolean;
    /**
     * The topic policy the page read at its last connect, which a disconnect keeps and its CRDT documents measure each
     * edit against. While undefined, the page has read none and they know only the page's own limit. The dispatch
     * binds the policy the server advertises throughout.
     */
    readTopicPolicy: RallarServerWsTopicPolicy | undefined;
    /** While set, each carrier's outbox answers every send with a failed admission of this detail. */
    storageFailure: string | undefined;
    /**
     * The page's own message payload limit as its CRDT documents read it when they admit an edit. The dispatch's own
     * check binds `PAGE_MAX_PAYLOAD_BYTES` throughout, so a larger value here is the page's limit before it shrank.
     */
    maxMessagePayloadBytes: number;
}

interface CarrierAdmission {
    readonly carrier: ALDeliveryCarrier;
    readonly typeId: string;
    /** The payload resource a carrier's outbox took. */
    readonly resource: string;
}

interface CapturedHandler {
    readonly carrier: ALDeliveryCarrier;
    readonly typeId: string | undefined;
    deliver(payload: object): Promise<void>;
}

type TitleDocument = Readonly<{
    title?: string;
    summary?: string;
}>;

/**
 * The page refuses, at the origin and on every carrier, a CRDT update over the 16 KiB the server's update topic
 * declares, and CRDT measures each local edit against that limit, and against the page's own, before the edit enters
 * the document: an edit over the smaller one answers `Left` with both sizes and is never applied, stored or sent. An
 * edit made before the page read any topic policy is measured against the page's own limit alone; when it is applied
 * and a later send is refused, it stays pending and is listed failed for good. The ALM limits page and the CRDT guide
 * state the same. On a carried update topic that declares no limit, the router's advertised limit takes the declared
 * limit's place; on a topic the server does not carry, only the page's own limit binds. The CRDT document sends
 * through the real `createRallarCrdtMessageTransport` over a real `BrowserRallarMessageSender` and
 * `BrowserRallarMessageDispatch`, asking the policy a real router advertises; only the carriers' outbox admissions are
 * doubles, and they record what reached them.
 */
describe('a CRDT edit over the update topic\'s limit (A7)', () => {
    it.each<RallarCrdtTransportStrategy>(['ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback'])(
        'on %s: applyLocal answers Left with the sizes before applying the edit, and nothing of it is kept or sent',
        async (strategy) => {
            const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
            const document = await fixture.openDocument(strategy);
            let publishedSnapshots = 0;
            document.subscribe(() => {
                publishedSnapshots += 1;
            });
            const healthBefore = document.health();

            const refusal = requireRefusal(
                await document.applyLocal(toTitleEdit(OVERSIZED_TITLE, { operationGroupId: 'group-1' }))
            );

            expect(refusal).toEqual({
                kind: 'refused',
                reason: 'oversized',
                payloadBytes: expect.any(Number),
                maxPayloadBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES
            });
            expect(refusal.payloadBytes).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
            expect(refusal.payloadBytes).toBeLessThan(PAGE_MAX_PAYLOAD_BYTES);
            // Nothing of the edit entered the document: no value, no pending or failed update, no undo memory, no
            // snapshot, no send.
            expect(document.read()).toEqual({});
            expect(document.pendingUpdates()).toEqual([]);
            expect(document.failedPendingUpdates()).toEqual([]);
            expect(document.operationGroupUpdateIds('group-1')).toEqual([]);
            expect(publishedSnapshots).toBe(1);
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
            expect(document.health()).toEqual(healthBefore);

            const small = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit('short')));

            // The next edit is admitted, and names no parent: the refused edit is in no history.
            expect(small).toMatchObject({ replicaId: 'replica-a', lamport: 1, parents: [], payload: toTitleEdit('short') });
            expect(document.read()).toEqual({ title: 'short' });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(toAdmittingCarriers(strategy));
            expect(document.pendingUpdates()).toEqual([small]);
            expect(document.failedPendingUpdates()).toEqual([]);
            expect(document.health()).toMatchObject({ lastLiveSendStatus: 'sent', failedPendingUpdateCount: 0 });
        }
    );

    it('counts the bytes the dispatch counts: an edit exactly at the declared limit is applied and sent, one byte more is refused', async () => {
        const probe = requireRefusal(
            await (await createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy()).openDocument('ws'))
                .applyLocal(toTitleEdit(OVERSIZED_TITLE))
        );
        const envelopeBytes = probe.payloadBytes - OVERSIZED_TITLE.length;
        const atLimit = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const atLimitTitle = 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES - envelopeBytes);

        requireRallarCrdtUpdate(await (await atLimit.openDocument('ws')).applyLocal(toTitleEdit(atLimitTitle)));

        const [admitted] = atLimit.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_UPDATE_TYPE_ID);
        expect(computeUtf8ByteLength(admitted.resource)).toBe(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);

        const overLimit = await createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy()).openDocument('ws');
        expect(requireRefusal(await overLimit.applyLocal(toTitleEdit(`${atLimitTitle}x`)))).toEqual({
            kind: 'refused',
            reason: 'oversized',
            payloadBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES + 1,
            maxPayloadBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES
        });
    });

    it('measures the encrypted envelope, which is the one the page sends', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws', { encryption: testKeyring() });
        // The plaintext envelope of this edit is under the declared limit; encrypted, it is over it.
        const title = 'x'.repeat(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES - 1024);

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit(title)));

        expect(refusal.payloadBytes).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
    });

    it('an edit over the page\'s own payload limit, under a larger declared limit, is refused the same way with the page\'s limit', async () => {
        const fixture = createDeclaredLimitFixture(
            toAdvertisedCrdtTopicPolicy({ maxUpdateBytes: 2 * PAGE_MAX_PAYLOAD_BYTES })
        );
        const document = await fixture.openDocument('rtc-with-ws-fallback');

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES))));

        expect(refusal).toEqual({
            kind: 'refused',
            reason: 'oversized',
            payloadBytes: expect.any(Number),
            maxPayloadBytes: PAGE_MAX_PAYLOAD_BYTES
        });
        expect(refusal.payloadBytes).toBeGreaterThan(PAGE_MAX_PAYLOAD_BYTES);
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
    });

    it('on a carried update topic with no declared limit, an edit over the router\'s limit is refused with it', async () => {
        const policy = toCrdtlessTopicPolicy({ maxPayloadBytes: ROUTER_MAX_PAYLOAD_BYTES });
        const fixture = createDeclaredLimitFixture(policy);
        const document = await fixture.openDocument('rtc-with-ws-fallback');

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit('x'.repeat(ROUTER_MAX_PAYLOAD_BYTES))));

        expect(refusal).toEqual({
            kind: 'refused',
            reason: 'oversized',
            payloadBytes: expect.any(Number),
            maxPayloadBytes: ROUTER_MAX_PAYLOAD_BYTES
        });
        expect(refusal.payloadBytes).toBeLessThan(PAGE_MAX_PAYLOAD_BYTES);
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
    });

    it('on an update topic the server does not carry, an edit is measured against the page\'s own limit', async () => {
        const fixture = createDeclaredLimitFixture(
            toCrdtlessTopicPolicy({ maxPayloadBytes: ROUTER_MAX_PAYLOAD_BYTES, allowImplicitUserTopics: false })
        );
        const document = await fixture.openDocument('rtc');
        const title = 'x'.repeat(2 * ROUTER_MAX_PAYLOAD_BYTES);

        requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(title)));

        expect(document.read()).toEqual({ title });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(['rtc']);
        expect(requireRefusal(await document.applyLocal(toSummaryEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES)))))
            .toMatchObject({ maxPayloadBytes: PAGE_MAX_PAYLOAD_BYTES });
    });

    it('before the page read a topic policy, an edit is measured against the page\'s own limit only', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.readTopicPolicy = undefined;
        const document = await fixture.openDocument('ws');

        expect(requireRefusal(await document.applyLocal(toTitleEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES)))))
            .toMatchObject({ maxPayloadBytes: PAGE_MAX_PAYLOAD_BYTES });
        expect(document.read()).toEqual({});
    });

    it('after a disconnect, an edit is still measured against the policy the page read at its last connect', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        fixture.conditions.live = false;

        const refusal = requireRefusal(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(refusal).toMatchObject({ maxPayloadBytes: RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES });
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
        expect(document.failedPendingUpdates()).toEqual([]);
    });

    it('a custom-scope document, which no live carrier sends, is measured against the page\'s own limit only', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws', { scope: { kind: 'custom', customScope: 'drafts' } });

        requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(requireRefusal(await document.applyLocal(toSummaryEdit('x'.repeat(PAGE_MAX_PAYLOAD_BYTES)))))
            .toMatchObject({ maxPayloadBytes: PAGE_MAX_PAYLOAD_BYTES });
    });

    it('two edits started together are applied in order: the second names the first as its parent', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');

        const [first, refused, second] = await Promise.all([
            document.applyLocal(toTitleEdit('first')),
            document.applyLocal(toTitleEdit(OVERSIZED_TITLE)),
            document.applyLocal(toSummaryEdit('second'))
        ]);

        const firstUpdate = requireRallarCrdtUpdate(first);
        requireRefusal(refused);
        expect(requireRallarCrdtUpdate(second)).toMatchObject({ lamport: 2, parents: [firstUpdate.updateId] });
        expect(firstUpdate).toMatchObject({ lamport: 1, parents: [] });
        expect(document.read()).toEqual({ title: 'first', summary: 'second' });
    });
});

/**
 * A local edit's update is protected (encrypted, where the document is) between its build and its apply. Whatever the
 * page does meanwhile is settled before the edit is applied: an update from elsewhere is the edit's concurrent sibling,
 * and a close leaves the edit, and every edit queued behind it, unapplied.
 */
describe('a CRDT edit whose update is being protected', () => {
    it('applies a peer\'s update that arrives meanwhile as the edit\'s concurrent sibling, and the next edit names both', async () => {
        const room: DeclaredLimitReceive[] = [];
        const pageA = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-a', room);
        const pageB = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-b', room);
        const documentA = await pageA.openDocument('ws');
        const documentB = await pageB.openDocument('ws');
        const protection = holdNextProtection();

        const mineCall = documentA.applyLocal(toTitleEdit('mine'));
        await protection.entered;
        const theirs = requireRallarCrdtUpdate(await documentB.applyLocal(toSummaryEdit('theirs')));
        expect(documentA.read()).toEqual({ summary: 'theirs' });
        protection.release();
        const mine = requireRallarCrdtUpdate(await mineCall);

        expect(mine.parents).toEqual([]);
        expect(documentA.read()).toEqual({ title: 'mine', summary: 'theirs' });
        const next = requireRallarCrdtUpdate(await documentA.applyLocal(toTitleEdit('next')));
        expect(next.parents).toEqual([mine.updateId, theirs.updateId].sort());
    });

    it('a close during the protection leaves the held edit, and the one queued behind it, unapplied', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        const protection = holdNextProtection();

        const held = document.applyLocal(toTitleEdit('held'));
        const queued = document.applyLocal(toSummaryEdit('queued'));
        await protection.entered;
        await document.close();
        protection.release();

        await expect(held).rejects.toThrow('CRDT document is closed.');
        await expect(queued).rejects.toThrow('CRDT document is closed.');
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
    });

    it('an edit whose protection ends while close() is still flushing is not applied', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        const protection = holdNextProtection();
        const flushing = Promise.withResolvers<void>();
        const flush = vi.spyOn(BrowserCrdtDocumentPersistence.prototype, 'flush').mockImplementationOnce(
            async () => await flushing.promise
        );
        onTestFinished(() => flush.mockRestore());

        const edit = document.applyLocal(toTitleEdit('late'));
        await protection.entered;
        const closing = document.close();
        protection.release();

        await expect(edit).rejects.toThrow('CRDT document is closed.');
        flushing.resolve();
        await closing;
        expect(document.read()).toEqual({});
        expect(document.pendingUpdates()).toEqual([]);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
    });
});

describe('a CRDT edit applied before the page knew the declared limit (A7)', () => {
    it.each<RallarCrdtTransportStrategy>(['ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback'])(
        'on %s: applyLocal answers Right, and the send the page refuses keeps the update pending and lists it failed for good',
        async (strategy) => {
            const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
            fixture.conditions.readTopicPolicy = undefined;
            const document = await fixture.openDocument(strategy);
            const sentBefore = document.health().liveSentUpdateCount;

            const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

            expect(applied).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit(OVERSIZED_TITLE) });
            expect(computeUtf8ByteLength(JSON.stringify(applied))).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
            // The edit is in the local document; no carrier took it.
            expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
            expect(document.pendingUpdates()).toEqual([applied]);
            expect(document.failedPendingUpdates()).toEqual([
                { update: applied, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
            ]);
            expect(document.health()).toMatchObject({
                pendingUpdateCount: 1,
                updateLogLag: 1,
                failedPendingUpdateCount: 1,
                lastLiveSendStatus: 'failed',
                lastSyncError: OVERSIZED_DETAIL,
                liveSentUpdateCount: sentBefore
            });

            fixture.conditions.readTopicPolicy = toAdvertisedCrdtTopicPolicy();
            const small = requireRallarCrdtUpdate(await document.applyLocal(toSummaryEdit('short')));

            // The applied update is in this page's history, so the next edit names it.
            expect(small).toMatchObject({ parents: [applied.updateId] });
            expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(toAdmittingCarriers(strategy));
            expect(document.pendingUpdates().map((update) => update.updateId)).toEqual([applied.updateId, small.updateId]);
            expect(document.failedPendingUpdates().map((failed) => failed.update.updateId)).toEqual([applied.updateId]);
            // An admitted send replaces the send status; it does not clear the error the refused send stated.
            expect(document.health()).toMatchObject({
                lastLiveSendStatus: 'sent',
                lastSyncError: OVERSIZED_DETAIL,
                failedPendingUpdateCount: 1
            });
        }
    );

    it('the failed entry states the refusal\'s own text when an earlier carrier failed for another reason', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.readTopicPolicy = undefined;
        // RTC carries room documents only, so the RTC leg of an app document's send fails before the WS leg is refused.
        const document = await fixture.openDocument('rtc-with-ws-fallback', { scope: { kind: 'app' } });

        const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(document.failedPendingUpdates()).toEqual([
            { update: applied, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
    });

    it('a manual sync sends the pending update again, which is refused again: it ends deferred and leaves the failed entry as it was', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.readTopicPolicy = undefined;
        const document = await fixture.openDocument('ws');
        const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));
        const [listed] = document.failedPendingUpdates();

        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            sentUpdateCount: 0,
            pendingUpdateCount: 1,
            reason: OVERSIZED_DETAIL,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([applied]);
        expect(document.failedPendingUpdates()).toHaveLength(1);
        expect(document.failedPendingUpdates()[0]).toBe(listed);
        // The deferred sync clears the error the refused send stated.
        expect(document.health()).toMatchObject({
            lastSyncError: undefined,
            liveRetriedUpdateCount: 1,
            failedPendingUpdateCount: 1
        });
    });

    it('a peer\'s sync request is answered with the refused update inside a sync response, which the 64 KiB sync limit admits', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.readTopicPolicy = undefined;
        const document = await fixture.openDocument('ws');
        const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        await fixture.receive('ws', RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, toPeerSyncRequest(document.ref));

        const responses = fixture.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID);
        expect(responses.map((admission) => admission.carrier)).toEqual(['ws']);
        expect(JSON.parse(responses[0].resource)).toMatchObject({ updates: [toWireUpdateMatch(applied)] });
        expect(computeUtf8ByteLength(responses[0].resource)).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
        expect(computeUtf8ByteLength(responses[0].resource)).toBeLessThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES);
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([applied]);
    });

    it('a peer that holds a later edit blocked on the refused update receives it in the sync response its own sync() asks for', async () => {
        const room: DeclaredLimitReceive[] = [];
        const pageA = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-a', room);
        const pageB = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy(), 'replica-b', room);
        pageA.conditions.readTopicPolicy = undefined;
        const documentA = await pageA.openDocument('ws');
        const documentB = await pageB.openDocument('ws');

        const applied = requireRallarCrdtUpdate(await documentA.applyLocal(toTitleEdit(OVERSIZED_TITLE)));
        const small = requireRallarCrdtUpdate(await documentA.applyLocal(toSummaryEdit('short')));

        // The admitted edit names the refused update as its parent, so page B holds it and applies nothing.
        expect(small.parents).toEqual([applied.updateId]);
        expect(toAdmittedCarriers(pageA, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(['ws']);
        expect(documentB.read()).toEqual({});
        expect(documentB.health()).toMatchObject({ liveDependencyBlockedUpdateCount: 1, liveReceivedUpdateCount: 0 });

        await documentB.sync();

        const responses = pageA.admitted.filter((admission) => admission.typeId === RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID);
        expect(responses.at(-1)).toMatchObject({ carrier: 'ws' });
        expect(JSON.parse(responses.at(-1)?.resource ?? '{}')).toMatchObject({ updates: [toWireUpdateMatch(applied)] });
        expect(documentB.read()).toEqual({ title: OVERSIZED_TITLE, summary: 'short' });
        expect(documentB.dependencyBlockedUpdates()).toEqual([]);
        expect(documentB.health()).toMatchObject({ seenUpdateCount: 2 });
        // Page A still holds the refused update pending and failed: the server stores neither copy of it.
        expect(documentA.pendingUpdates().map((update) => update.updateId)).toEqual([applied.updateId, small.updateId]);
        expect(documentA.failedPendingUpdates().map((failed) => failed.update.updateId)).toEqual([applied.updateId]);
    });

    it('an update applied before the page\'s own limit shrank is refused at the send with that limit\'s text', async () => {
        const fixture = createDeclaredLimitFixture(
            toAdvertisedCrdtTopicPolicy({ maxUpdateBytes: 4 * PAGE_MAX_PAYLOAD_BYTES })
        );
        fixture.conditions.live = false;
        fixture.conditions.maxMessagePayloadBytes = 2 * PAGE_MAX_PAYLOAD_BYTES;
        const document = await fixture.openDocument('ws');
        const title = 'x'.repeat(PAGE_MAX_PAYLOAD_BYTES);

        const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(title)));

        fixture.conditions.maxMessagePayloadBytes = PAGE_MAX_PAYLOAD_BYTES;
        fixture.conditions.live = true;
        const pageLimitText = `Payload exceeds ${PAGE_MAX_PAYLOAD_BYTES} bytes.`;
        expect(await document.sync()).toMatchObject({ status: 'deferred', sentUpdateCount: 0, reason: pageLimitText });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([applied]);
        expect(document.failedPendingUpdates()).toEqual([
            { update: applied, failedAtEpochMs: expect.any(Number), retryable: false, reason: pageLimitText }
        ]);
        expect(document.read()).toEqual({ title });
    });

    it('an update applied under the larger limit read before a reconnect is refused at the send once the reconnect read a smaller one', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.readTopicPolicy = toAdvertisedCrdtTopicPolicy({
            maxUpdateBytes: 2 * RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES
        });
        fixture.conditions.live = false;
        const document = await fixture.openDocument('ws');

        const applied = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        fixture.conditions.readTopicPolicy = toAdvertisedCrdtTopicPolicy();
        fixture.conditions.live = true;
        expect(await document.sync()).toMatchObject({ status: 'deferred', sentUpdateCount: 0, reason: OVERSIZED_DETAIL });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([applied]);
        expect(document.failedPendingUpdates()).toEqual([
            { update: applied, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
    });

    it('an update made while no carrier is up answers Right and stays pending; a later sync that the page refuses lists it failed, once', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        fixture.conditions.live = false;
        fixture.conditions.readTopicPolicy = undefined;
        const document = await fixture.openDocument('ws');

        const oversized = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit(OVERSIZED_TITLE)));

        expect(oversized).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit(OVERSIZED_TITLE) });
        expect(document.pendingUpdates()).toEqual([oversized]);
        expect(document.failedPendingUpdates()).toEqual([]);

        fixture.conditions.live = true;

        // The sync result's type is unchanged: it ends deferred with the refusal's text, and still counts the update pending.
        expect(await document.sync()).toMatchObject({
            status: 'deferred',
            sentUpdateCount: 0,
            pendingUpdateCount: 1,
            reason: OVERSIZED_DETAIL,
            error: undefined
        });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual([]);
        expect(document.pendingUpdates()).toEqual([oversized]);
        expect(document.failedPendingUpdates()).toEqual([
            { update: oversized, failedAtEpochMs: expect.any(Number), retryable: false, reason: OVERSIZED_DETAIL }
        ]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 1,
            failedPendingUpdateCount: 1,
            liveRetriedUpdateCount: 1
        });
        expect(document.read()).toEqual({ title: OVERSIZED_TITLE });
        const [listed] = document.failedPendingUpdates();

        // A second sync sends the pending update again and is refused again; the entry is the one already listed.
        await document.sync();
        expect(document.health()).toMatchObject({ liveRetriedUpdateCount: 2, failedPendingUpdateCount: 1 });
        expect(document.failedPendingUpdates()[0]).toBe(listed);
    });

    it('a send that fails for a reason that can pass answers Right and stays pending, and a later sync sends it', async () => {
        const fixture = createDeclaredLimitFixture(toAdvertisedCrdtTopicPolicy());
        const document = await fixture.openDocument('ws');
        fixture.conditions.storageFailure = 'Storage failed';

        const update = requireRallarCrdtUpdate(await document.applyLocal(toTitleEdit('short')));

        expect(update).toMatchObject({ replicaId: 'replica-a', payload: toTitleEdit('short') });
        expect(document.pendingUpdates()).toEqual([update]);
        expect(document.failedPendingUpdates()).toEqual([]);
        expect(document.health()).toMatchObject({
            pendingUpdateCount: 1,
            failedPendingUpdateCount: 0,
            lastLiveSendStatus: 'failed',
            lastSyncError: 'Storage failed'
        });

        fixture.conditions.storageFailure = undefined;

        expect(await document.sync()).toMatchObject({ status: 'synced', sentUpdateCount: 1 });
        expect(toAdmittedCarriers(fixture, RALLAR_CRDT_UPDATE_TYPE_ID)).toEqual(['ws']);
        expect(document.failedPendingUpdates()).toEqual([]);
    });
});

/** Holds the next local update's protection until released; `entered` settles once the edit reaches it. */
function holdNextProtection(): { readonly entered: Promise<void>; release(): void; } {
    const entered = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const protection = vi.spyOn(BrowserCrdtDocumentPersistence.prototype, 'protectUpdate').mockImplementationOnce(
        async (update) => {
            entered.resolve();
            await released.promise;
            return update;
        }
    );
    onTestFinished(() => protection.mockRestore());
    return { entered: entered.promise, release: () => released.resolve() };
}

function toAdmittedCarriers(fixture: DeclaredLimitFixture, typeId: string): ALDeliveryCarrier[] {
    return fixture.admitted.filter((admission) => admission.typeId === typeId).map((admission) => admission.carrier);
}

/** The carriers a CRDT update reaches when the first one admits it: `ws-then-rtc` sends it on both. */
function toAdmittingCarriers(strategy: RallarCrdtTransportStrategy): ALDeliveryCarrier[] {
    switch (strategy) {
        case 'ws':
            return ['ws'];
        case 'ws-then-rtc':
            return ['ws', 'rtc'];
        default:
            return ['rtc'];
    }
}

function toTitleEdit(title: string, options: Pick<RallarCrdtOperationBatch, 'operationGroupId'> = {}): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: title }], options);
}

function toSummaryEdit(summary: string): RallarCrdtOperationBatch {
    return rallarCrdtBatch([{ kind: 'register.set', path: ['summary'], policy: 'lww', value: summary }]);
}

/** What identifies one update inside a serialized frame, which drops the envelope's absent fields. */
function toWireUpdateMatch(update: RallarCrdtUpdateEnvelope): Pick<RallarCrdtUpdateEnvelope, 'updateId' | 'payload'> {
    return { updateId: update.updateId, payload: update.payload };
}

function toPeerSyncRequest(document: RallarCrdtSyncRequestEnvelope['document']): RallarCrdtSyncRequestEnvelope {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document,
        requestId: 'peer-sync-request-1',
        replicaId: 'replica-b',
        createdAtEpochMs: 1,
        knownUpdateIds: [],
        maxUpdateCount: 100
    };
}

/** What a WS server that installs the CRDT topics, and declares nothing else, advertises at connect. */
function toAdvertisedCrdtTopicPolicy(options: RallarCrdtServerTopicBridgeOptions = {}): RallarServerWsTopicPolicy {
    const router = createTopicPolicyRouter({ grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES });
    installRallarCrdtWsTopics(router, options);
    return router.getTopicPolicy();
}

/**
 * What a WS server that installs no CRDT topic advertises at connect: the CRDT topics are then implicit user topics,
 * which the server carries under its own `maxPayloadBytes`, unless it turns implicit topics off.
 */
function toCrdtlessTopicPolicy(options: Omit<RallarServerWsRouterOptions, 'grantedTopics' | 'fastMessages'>): RallarServerWsTopicPolicy {
    return createTopicPolicyRouter({ ...options, grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES }).getTopicPolicy();
}

function createTopicPolicyRouter(options: RallarServerWsRouterOptions): RallarServerWsRouter {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        outbox: new InMemoryQueueBox(),
        socket: new JsonWebSocketServer(),
        name: 'server-1'
    });
    onTestFinished(() => service.dispose());
    return new RallarServerWsRouter(service, options);
}

/**
 * `room` holds the receive of every page of one room: what one page's carrier admits, every other page of the room
 * receives on that carrier before the admission is answered. Absent, the page is alone.
 */
function createDeclaredLimitFixture(
    wsTopicPolicy: RallarServerWsTopicPolicy,
    replicaId = 'replica-a',
    room: DeclaredLimitReceive[] = []
): DeclaredLimitFixture {
    const admitted: CarrierAdmission[] = [];
    const handlers: CapturedHandler[] = [];
    const conditions: PageConditions = {
        live: true,
        readTopicPolicy: wsTopicPolicy,
        storageFailure: undefined,
        maxMessagePayloadBytes: PAGE_MAX_PAYLOAD_BYTES
    };
    const receive: DeclaredLimitReceive = async (carrier, typeId, payload) => {
        const selected = handlers.filter((captured) => captured.carrier === carrier && captured.typeId === typeId);
        for (const captured of selected) {
            await captured.deliver(payload);
        }
    };
    room.push(receive);
    const admit = (carrier: ALDeliveryCarrier) => ({
        enqueueOutboxIfAbsent: async (message: ALMessage) => {
            if (conditions.storageFailure !== undefined) {
                return await Promise.resolve(toFailedMessageAdmission(message, conditions.storageFailure));
            }
            const { typeId, resource } = message.payload;
            admitted.push({ carrier, typeId, resource });
            for (const peerReceive of room.filter((pageReceive) => pageReceive !== receive)) {
                await peerReceive(carrier, typeId, JSON.parse(resource) as object);
            }
            return toQueuedMessageAdmission(message);
        }
    });
    const middleware = createDefaultApiMiddlewareTestDouble({
        middleware: { webSocketQueueBox: admit('ws'), rtcRxStreamer: admit('rtc'), wsTopicPolicy }
    });
    const { sender } = createBrowserMessageSenderFixture(PAGE_MAX_PAYLOAD_BYTES, undefined, middleware);
    const transport = createRallarCrdtMessageTransport(toCapturingMessagesOperations(sender, handlers));
    const facade = createRallarCrdtFacade({
        data: createRallarDataFacade({
            manager: new RepositoryManager(),
            resolveScopeKey: (scope: RallarDataScope) => String(scope)
        }),
        readTransport: () => conditions.live ? transport : undefined,
        readWsTopicPolicy: () => conditions.readTopicPolicy,
        readMessageMaxPayloadBytes: () => conditions.maxMessagePayloadBytes,
        now: () => PAGE_NOW_MS
    });
    return {
        admitted,
        conditions,
        receive,
        openDocument: async (strategy, { scope = ROOM_SCOPE, encryption } = {}) =>
            await facade.open<TitleDocument>('room-notes', {
                applicationId: ROOM_REF.applicationId,
                workspaceId: ROOM_REF.workspaceId,
                documentType: 'notes',
                documentId: ROOM_REF.groupId,
                scope,
                persist: false,
                tabSync: false,
                replicaId,
                transport: strategy,
                encryption
            })
    };
}

/** The page's message operations: sends go through the real sender, and each subscription is captured in `handlers`. */
function toCapturingMessagesOperations(
    sender: BrowserRallarMessageSender,
    handlers: CapturedHandler[]
): RallarMessagesOperations {
    const capture = (carrier: ALDeliveryCarrier) => <T>(selector: RallarMessageSelectorInput, listener: RallarMessageListener<T>) => {
        const { typeId } = normalizeRallarMessageSelector(selector);
        const captured: CapturedHandler = {
            carrier,
            typeId,
            // The CRDT transport subscribes each type with the envelope type it decodes; the test hands it that envelope.
            deliver: async (payload) => await listener(toPeerMessage(carrier, typeId ?? '', payload as T))
        };
        handlers.push(captured);
        return () => {
            handlers.splice(handlers.indexOf(captured), 1);
        };
    };
    return {
        ws: { send: async (input) => await sender.sendWs(input, undefined), onMessage: capture('ws') },
        rtc: { send: async (input) => await sender.sendRtc(input, undefined), onMessage: capture('rtc') },
        channel: () => {
            throw new Error('Not a typed channel test');
        },
        room: () => {
            throw new Error('Not a room test');
        },
        onOrderingTrackBreak: () => () => undefined,
        readUsage: () => {
            throw new Error('Not a ledger test');
        },
        readLinkEstimateDiagnostics: () => {
            throw new Error('Not a link estimate test');
        }
    };
}

/** What a carrier's outbox answers when its storage cannot take the message: a failure a later send can pass. */
function toFailedMessageAdmission(message: ALMessage, detail: string): ALOutboundEnqueueResult {
    return { ...toQueuedMessageAdmission(message), verdict: { kind: 'failed', detail } };
}

/** The CRDT transport reads only the payload, topic and type of what arrives. */
function toPeerMessage<T>(carrier: ALDeliveryCarrier, typeId: string, payload: T): RallarMessage<T> {
    const route = { topicId: RALLAR_CRDT_ROOM_TOPIC_ID, contextId: ROOM_REF.groupId, resourceId: 'peer' };
    return {
        transport: carrier,
        typeId,
        ...route,
        senderId: 'peer-session',
        traceId: 'trace-peer',
        receivedAtEpochMs: 1,
        payload,
        raw: {
            id: { v: 4, msgId: 'peer-message', senderId: 'peer-session', ts: 1, traceId: 'trace-peer' },
            route,
            payload: { typeId, contentType: 'application/json', resource: JSON.stringify(payload) }
        },
        reply: () => Promise.reject(new Error('Not a reply test'))
    };
}
