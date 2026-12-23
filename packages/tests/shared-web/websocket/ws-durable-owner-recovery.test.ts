// @vitest-environment happy-dom

import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import {
    newALBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { clearSession, writeSession } from '@shared/api/auth.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import {
    configureGroupStateSnapshotRepository,
    removeGroupStateSnapshotByRef,
    setGroupStateSnapshot
} from '@shared/repository/group-state-snapshots-repository.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import '../../setup-browser-indexeddb.ts';
import { GroupBarrierRepository } from '../../shared-server/rallar-system/group-state/group-barrier-repository.ts';
import { createTestAuthSession, createTestGroupStateRuntime } from '../../shared-server/rallar-system/group-state/group-state-test-runtime.ts';
import { convergeSummaryForTest } from '../../shared-server/rallar-system/group-state/presence/group-presence-test-runtime.ts';
import { createBrowserTestStorage } from '../../shared-test/browser-test-storage.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { openRecoveryOwner } from './ws-recovery-owner-fixture.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    // Advancing retry/TTL timers must advance epoch reads without replacing native Date values.
    vi.spyOn(Date, 'now').mockImplementation(() => vi.getMockedSystemTime()!.getTime());
    vi.stubGlobal('localStorage', createBrowserTestStorage());
    configureGroupStateSnapshotRepository({ ttlMs: 60_000 });

    onTestFinished(() => {
        clearSession();
        vi.clearAllTimers();
        vi.restoreAllMocks();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
});

it('a fresh WS owner recovers the same pending IndexedDB original with a fresh fault map and no second enqueue', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    const oldFaults = createScriptedTransportFaultPort();
    oldFaults.inject({
        faultId: 'until-document-ends',
        carrier: 'ws',
        action: 'not-ready',
        remaining: 'until-cleared',
        match: { typeId: 'reload.original', msgId: undefined, controlType: undefined }
    });
    const old = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: oldFaults,
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const original = {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'reload', contextId: 'room', resourceId: 'one' },
            toPeerId: 'receiver',
            typeId: 'reload.original',
            resource: { original: true },
            options: {
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } }
            }
        }),
        delivery: { reliability: 'at-least-once', ack: 'none' }
    } as const;
    expect((await old.service.enqueueOutboxIfAbsent(original)).verdict).toMatchObject({ kind: 'admitted', durable: true });
    await old.drain();
    expect(old.native.sent).toEqual([]);
    const retained = await Promise.all((await old.service.outbox.getAllKeys()).map((key) => old.service.outbox.getItem(key)));
    expect(retained.some((entry) => entry && (entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY))).toBe(true);
    const retiring = await Promise.allSettled([old.service.close(), old.engine.stop()]);
    const retirementFailure = retiring.find((outcome) => outcome.status === 'rejected');
    if (retirementFailure?.status === 'rejected') {
        throw retirementFailure.reason;
    }

    // Recreate both runtime store wrappers and transport owners while keeping the same real IndexedDB namespace/session.
    const freshFaults = createScriptedTransportFaultPort();
    const fresh = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: freshFaults,
        beforeOpenDelayMs: 100,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    await fresh.drain();
    await fresh.drain();
    expect(old.native.sent).toEqual([]);
    expect(fresh.native.sent.map((frame) => decodePersistedALMessage(frame).id.msgId)).toEqual([original.id.msgId]);
    expect(fresh.native.sent.map((frame) => decodePersistedALMessage(frame).id.senderId)).toEqual([sessionId]);
});

it('retains the restored room original until actual scoped presence authorizes its sender', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    const principalId = 'reload-sender';
    const scope = { applicationId: 'reload-app', workspaceId: 'reload-workspace' };
    const roomRef = { ...scope, groupId: crypto.randomUUID() };
    writeSession(createTestAuthSession(principalId, sessionId));
    configureGroupStateSnapshotRepository({ ttlMs: 60_000 });
    const runtimeRepository = new GroupBarrierRepository();
    const authority = createTestGroupStateRuntime({
        runtimeRepository,
        now: () => Date.now(),
        serviceId: 'reload-authority'
    });
    const created = await authority.service.createGroup(scope, {
        groupId: roomRef.groupId,
        displayName: 'Reload room',
        kind: 'room',
        joinMode: 'open',
        createdByPrincipalId: principalId,
        actorSessionId: sessionId,
        requestId: 'create-reload-room'
    });
    if (!created.result) {
        throw new Error('Room creation must return its real snapshot');
    }
    let snapshot = created.result.snapshot;
    validateAuthoritativeGroupSnapshot(snapshot);
    setGroupStateSnapshot(snapshot);
    const authorize = createGroupRoomWsAuthorizer({
        readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
        readGroupSnapshot: () => snapshot,
        readPreActivationAppData: () => 'allowed',
        nowEpochMs: () => Date.now()
    });
    const oldFaults = createScriptedTransportFaultPort();
    oldFaults.inject({
        faultId: 'old-document',
        carrier: 'ws',
        action: 'not-ready',
        remaining: 'until-cleared',
        match: { typeId: 'reload.room-original', msgId: undefined, controlType: undefined }
    });
    const old = await openRecoveryOwner({
        sessionId,
        principalId,
        faults: oldFaults,
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const original: ALMessage = {
        ...newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'room.reload', contextId: roomRef.groupId, resourceId: 'one' },
            scope: 'room',
            typeId: 'reload.room-original',
            resource: {
                original: true
            },
            options: { groupRef: roomRef, ttlMs: 30_000, qos: { durability: { algo: 'local-outbox' } } }
        }),
        delivery: { reliability: 'at-least-once', ack: 'none' }
    };
    expect((await old.service.enqueueOutboxIfAbsent(original)).verdict).toMatchObject({ kind: 'admitted', durable: true });
    await old.drain();
    expect(old.native.sent).toEqual([]);
    const retiring = await Promise.allSettled([old.service.close(), old.engine.stop()]);
    const retirementFailure = retiring.find((outcome) => outcome.status === 'rejected');
    if (retirementFailure?.status === 'rejected') {
        throw retirementFailure.reason;
    }
    const fresh = await openRecoveryOwner({
        sessionId,
        principalId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => 'ws-fresh-document' }
    });
    const authorizationInput = {
        message: original,
        topic: { participation: 'members' } as const,
        roomId: roomRef.groupId,
        roomRef,
        senderId: sessionId,
        topicId: original.route.topicId,
        typeId: original.payload.typeId
    };
    expect(await authorize(authorizationInput)).toMatchObject({
        authorized: false,
        reason: 'membership-fenced',
        logMessage: expect.stringContaining('member-not-active')
    });
    await vi.advanceTimersByTimeAsync(100);
    await fresh.drain();
    expect(fresh.native.sent).toEqual([]);
    const retained = await Promise.all((await fresh.service.outbox.getAllKeys()).map((key) => fresh.service.outbox.getItem(key)));
    expect(retained.some((entry) => entry && (entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY))).toBe(true);
    const joined = await authority.service.connectPresenceSession(scope, roomRef.groupId, sessionId, {
        principalId,
        generationId: 'fresh-document',
        publicationKey: null,
        connectionGenerationId: 'ws-fresh-document',
        connectedAtEpochMs: Date.now(),
        lastHeartbeatAtEpochMs: Date.now(),
        expiresAtEpochMs: Date.now() + 60_000,
        actorPrincipalId: principalId,
        actorSessionId: sessionId,
        requestId: 'join-reload-presence'
    });
    if (!joined.result) {
        throw new Error('Presence mutation must return its real snapshot');
    }
    await convergeSummaryForTest({
        work: new GroupPresenceSummaryWork({
            outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
            recomputeDebounceMs: 0,
            recomputeMaxWaitMs: 0,
            runtimeRepository,
            now: () => Date.now(),
            serviceId: 'reload-presence',
            senderPeerId: 'ws-server'
        }),
        runtime: runtimeRepository,
        ref: roomRef,
        commandId: 'reload-presence',
        nowEpochMs: Date.now()
    });
    const refreshed = await authority.durable.readSnapshot(roomRef);
    if (!refreshed) {
        throw new Error('Presence materialization must preserve the group');
    }
    snapshot = refreshed;
    validateAuthoritativeGroupSnapshot(snapshot);
    setGroupStateSnapshot(snapshot);
    expect(await authorize(authorizationInput)).toEqual(expect.objectContaining({ authorized: true }));
    await vi.advanceTimersByTimeAsync(2_000);
    await fresh.drain();
    await fresh.drain();
    expect(fresh.native.sent.map((frame) => decodePersistedALMessage(frame))).toEqual([
        expect.objectContaining({
            id: original.id,
            targets: original.targets,
            payload: original.payload,
            constraints: original.constraints,
            delivery: original.delivery
        })
    ]);
    expect(old.native.sent).toEqual([]);
});

it('keeps another scoped room and canonical bootstrap/control traffic moving while one room waits', async () => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    writeSession(createTestAuthSession(sessionId, sessionId));
    const roomA = { applicationId: 'app', workspaceId: 'A', groupId: 'same-id' };
    const roomB = { ...roomA, workspaceId: 'B' };
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...roomB, sessionIds: [sessionId] }));
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const held = createRoomOriginal(sessionId, roomA);
    const ready = createRoomOriginal(sessionId, roomB);
    const signaling = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: sessionId,
        route: { topicId: AppTopics.rtcSignaling, contextId: 'bootstrap', resourceId: 'signal' },
        toPeerId: 'peer',
        typeId: 'signal',
        resource: {}
    });
    const control = newALNackControlMessage(
        {
            v: 4,
            msgId: crypto.randomUUID(),
            senderId: sessionId,
            ts: Date.now(),
            traceId: 'trace-ws-durable-owner-recovery'
        },
        toTestALNackPayload({
            fromPeerId: sessionId,
            logicalRecipientPeerId: sessionId,
            toPeerId: 'peer',
            msgId: 'missing',
            reason: 'not-yet-in-sync',
            observedAtEpochMs: Date.now()
        })
    );
    const roomControl: ALMessage = { ...control, route: held.route, targets: held.targets };
    for (const message of [held, ready, signaling, roomControl]) {
        await owner.service.enqueueOutboxIfAbsent(message);
    }
    await owner.drain();
    const sentIds = owner.native.sent.map((frame) => decodePersistedALMessage(frame).id.msgId);
    expect(sentIds).not.toContain(held.id.msgId);
    expect(sentIds).toEqual(expect.arrayContaining([ready.id.msgId, signaling.id.msgId, roomControl.id.msgId]));
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...roomA, sessionIds: [sessionId] }));
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(owner.native.sent.map((frame) => decodePersistedALMessage(frame).id.msgId).filter((id) => id === held.id.msgId)).toEqual([held.id.msgId]);
});

it('rechecks current room presence and auth after same-document reopen without latching old readiness', async () => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    const auth = createTestAuthSession(sessionId, sessionId);
    writeSession(auth);
    const ref = { applicationId: 'app', workspaceId: 'A', groupId: 'reopen' };
    const snapshot = createGroupSnapshotFixture({ ...ref, sessionIds: [sessionId] });
    setGroupStateSnapshot(snapshot);
    const faults = createScriptedTransportFaultPort();
    const fault = {
        faultId: 'held',
        carrier: 'ws',
        action: 'not-ready',
        remaining: 'until-cleared',
        match: { typeId: 'reload.original', msgId: undefined, controlType: undefined }
    } as const;
    faults.inject(fault);
    let openGeneration = `ws-generation-${sessionId}`;
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults,
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => openGeneration }
    });
    const original = createRoomOriginal(sessionId, ref);
    await owner.service.enqueueOutboxIfAbsent(original);
    await owner.drain();
    expect(owner.native.sent).toEqual([]);
    owner.service.disableReconnect();
    owner.native.disconnect(1006, 'network-loss');
    removeGroupStateSnapshotByRef(ref);
    const connecting = owner.service.socket.connect();
    await vi.advanceTimersByTimeAsync(0);
    const reopened = TestWebSocket.instances.at(-1);
    if (!reopened || reopened === owner.native) {
        throw new Error('Reconnect must open a new native socket');
    }
    openGeneration = 'ws-generation-reopened';
    reopened.open();
    await connecting;
    faults.inject({ ...fault, remaining: 0 });
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent).toEqual([]);
    setGroupStateSnapshot({
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, connectionGenerationId: openGeneration }))
    });
    writeSession(createTestAuthSession(sessionId, 'successor-session'));
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent).toEqual([]);
    writeSession(auth);
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent.map((frame) => decodePersistedALMessage(frame).id.msgId)).toEqual([original.id.msgId]);
});

it.each([
    { name: 'the page never learns its connection\'s generation', openGeneration: undefined },
    { name: 'the room never shows the page\'s open connection', openGeneration: 'ws-generation-open' }
])('ends a held room send as expired at its time to live when $name', async ({ openGeneration }) => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    writeSession(createTestAuthSession(sessionId, sessionId));
    const ref = { applicationId: 'app', workspaceId: 'A', groupId: 'never-restored' };
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...ref, sessionIds: [sessionId] }));
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => openGeneration }
    });
    const original = createRoomOriginal(sessionId, ref);
    await owner.service.enqueueOutboxIfAbsent(original);

    await vi.advanceTimersByTimeAsync(29_000);
    await owner.drain();
    expect(owner.settlements.filter((settlement) => settlement.kind === 'expired')).toEqual([]);

    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(owner.settlements.filter((settlement) => settlement.kind === 'expired')).toMatchObject([{ msgId: original.id.msgId }]);
    expect(owner.native.sent).toEqual([]);
});

it('holds a room send after a reconnect until the room shows the new connection', async () => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    writeSession(createTestAuthSession(sessionId, sessionId));
    const ref = { applicationId: 'app', workspaceId: 'A', groupId: 'reconnect' };
    const closedConnectionSnapshot = createGroupSnapshotFixture({ ...ref, sessionIds: [sessionId] });
    setGroupStateSnapshot(closedConnectionSnapshot);
    let openGeneration: string | undefined = `ws-generation-${sessionId}`;
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => openGeneration }
    });
    owner.service.disableReconnect();
    owner.native.disconnect(1006, 'network-loss');
    openGeneration = undefined;
    const original = createRoomOriginal(sessionId, ref);
    await owner.service.enqueueOutboxIfAbsent(original);

    const connecting = owner.service.socket.connect();
    await vi.advanceTimersByTimeAsync(0);
    const reopened = TestWebSocket.instances.at(-1);
    if (!reopened || reopened === owner.native) {
        throw new Error('Reconnect must open a new native socket');
    }
    reopened.open();
    await connecting;
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent).toEqual([]);

    openGeneration = 'ws-generation-reopened';
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent).toEqual([]);

    setGroupStateSnapshot({
        ...closedConnectionSnapshot,
        causalRevision: { ...closedConnectionSnapshot.causalRevision, presenceRevision: closedConnectionSnapshot.causalRevision.presenceRevision + 1 },
        activeSessions: closedConnectionSnapshot.activeSessions.map((session) => ({
            ...session,
            connectionGenerationId: 'ws-generation-reopened'
        }))
    });
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(reopened.sent.map((frame) => decodePersistedALMessage(frame).id.msgId)).toEqual([original.id.msgId]);
});

it.each(['expiry', 'cancel', 'dispose'] as const)('never resurrects room work after %s while authority is missing', async (ending) => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    writeSession(createTestAuthSession(sessionId, sessionId));
    const ref = { applicationId: 'app', workspaceId: 'A', groupId: ending };
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const original = createRoomOriginal(sessionId, ref);
    await owner.service.enqueueOutboxIfAbsent(original);
    await owner.drain();
    expect(owner.native.sent).toEqual([]);
    if (ending === 'cancel') {
        owner.service.cancelOutbox(original.id.msgId, original.id.traceId);
    }
    if (ending === 'dispose') {
        await owner.service.close();
    }
    await vi.advanceTimersByTimeAsync(ending === 'expiry' ? 30_001 : 2_000);
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...ref, sessionIds: [sessionId] }));
    await owner.drain();
    expect(owner.native.sent).toEqual([]);
    if (ending === 'expiry') {
        expect(original.constraints?.expiresAtMs).toBeLessThan(Date.now());
    }
});

it('does not invent an unsubmitted refusal after the default callback writes and a later observer removes authority', async () => {
    vi.setSystemTime(1_000);
    vi.stubGlobal('WebSocket', TestWebSocket);
    const sessionId = crypto.randomUUID();
    writeSession(createTestAuthSession(sessionId, sessionId));
    const ref = { applicationId: 'app', workspaceId: 'A', groupId: 'callbacks' };
    setGroupStateSnapshot(createGroupSnapshotFixture({ ...ref, sessionIds: [sessionId] }));
    const owner = await openRecoveryOwner({
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const observed: string[] = [];
    owner.service.onOutboxMessageDo('remove-authority', {
        onMessage: async () => {
            removeGroupStateSnapshotByRef(ref);
            await Promise.resolve();
            observed.push('removed');
        }
    });
    owner.service.onOutboxMessageDo('second-observer', {
        onMessage: async () => {
            observed.push('second');
        }
    });
    const original = createRoomOriginal(sessionId, ref);
    await owner.service.enqueueOutboxIfAbsent(original);
    await owner.drain();
    await vi.advanceTimersByTimeAsync(2_000);
    await owner.drain();
    expect(observed).toEqual(['removed', 'second']);
    expect(owner.native.sent.map((frame) => decodePersistedALMessage(frame).id.msgId)).toEqual([original.id.msgId]);
    expect(owner.settlements.filter((event) => event.kind === 'attempt-settled')).toEqual([
        expect.objectContaining({ outcome: 'sent', submissionAttempted: true, willRetry: false })
    ]);
});

function createRoomOriginal(sessionId: string, ref: GroupRef): ALMessage {
    return {
        ...newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: sessionId,
                route: { topicId: 'room.reload', contextId: ref.groupId, resourceId: crypto.randomUUID() },
                scope: 'room',
                typeId: 'reload.original',
                resource: {},
                options: { groupRef: ref, ttlMs: 30_000 }
            }
        ),
        delivery: { reliability: 'at-least-once', ack: 'none' }
    };
}
