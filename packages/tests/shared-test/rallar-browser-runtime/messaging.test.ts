import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import type {
    BlackBoxRallarConnectDiagnostics,
    BlackBoxRallarEvent,
    BlackBoxRallarWsSendDiagnostics
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRuntime } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime-contract.ts';
import { BLACK_BOX_RALLAR_TRACK_BREAK_TOPIC } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-typed-channels.ts';
import {
    decodeBlackBoxRallarSendCommand,
    decodeBlackBoxRallarSendInput,
    decodeBlackBoxRallarWsSendInput
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/decode-black-box-rallar-send-input.ts';
import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import {
    events,
    facade,
    loadRuntime,
    resetFacade
} from './browser-rallar-runtime-test-harness.ts';
import { toRoomRosterSession } from './browser-runtime-facade-test-double.ts';

interface ChatMessagePayload {
    readonly text: string;
}

interface ConnectedMessageRuntime {
    readonly runtime: BlackBoxRallarRuntime;
    readonly connection: BlackBoxRallarConnectDiagnostics;
}

const roomRef: GroupRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-a',
    groupId: 'bb-group'
};

const account = {
    apiBaseUrl: 'https://api.example.test',
    username: 'alice',
    password: 'secret'
};

beforeEach(() => {
    resetFacade();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('preserves opaque application payloads while decoding the command envelope', () => {
    const payload = { nested: { arbitraryField: ['value', null] } };
    expect(decodeBlackBoxRallarSendCommand(payload).right).toEqual({ kind: 'envelope', envelope: payload });
    const realtime = decodeBlackBoxRallarSendInput({ kind: 'envelope', envelope: payload }, 'realtime');
    const rtc = decodeBlackBoxRallarSendInput({ kind: 'envelope', envelope: { payload, ttlMs: '1200' } }, 'messages.rtc');
    const ws = decodeBlackBoxRallarWsSendInput({ payload, ack: 'all-logical-recipients' });
    expect(realtime.right?.data).toBe(payload);
    expect(rtc.right).toMatchObject({ payload, ttlMs: 1200 });
    expect(ws.right).toMatchObject({ payload, ack: 'all-logical-recipients' });
});

it('rejects a send carrying no message payload at the page boundary', () => {
    expect(decodeBlackBoxRallarSendCommand(undefined).left).toEqual({ message: 'Rallar send requires a message payload.' });
    expect(decodeBlackBoxRallarWsSendInput(undefined).left).toEqual({ message: 'ws.send requires a message payload.' });
});

it('rejects incomplete room identity and unsupported acknowledgement modes at command ingress', () => {
    const envelope = { kind: 'envelope', envelope: { roomRef: { groupId: 'room-1' } } } as const;
    expect(decodeBlackBoxRallarSendInput(envelope, 'messages.rtc').left).toEqual({
        message: 'Rallar command roomRef requires applicationId and groupId.'
    });
    expect(decodeBlackBoxRallarWsSendInput({ ack: 'unsupported' }).left).toEqual({
        message: 'Rallar command ack mode is invalid.'
    });
});

it('applies scoped defaults and reports the connected room reference', async () => {
    const { connection } = await loadConnectedMessageRuntime('messages.rtc');

    const defaults = facade.records.defaultWrites.at(-1);
    expect(defaults).toMatchObject({
        applicationId: 'app-1',
        workspaceId: 'workspace-a',
        room: {
            roomId: 'bb-group',
            roomRef
        },
        realtime: {
            laneId: 'realtime'
        },
        rtc: {}
    });
    expect(defaults?.diagnosticsPorts?.submissionReadinessFaultPort).toBe(facade.rallar.diagnostics.faults);
    expect(defaults?.diagnosticsPorts?.transportFaultPort).toBe(facade.rallar.diagnostics.faults);
    expect(facade.records.roomJoins).toContainEqual(['bb-group', {
        timeoutMs: undefined,
        scope: {
            applicationId: 'app-1',
            workspaceId: 'workspace-a'
        }
    }]);
    expect(connection).toMatchObject({
        scope: {
            applicationId: 'app-1',
            workspaceId: 'workspace-a'
        },
        roomRef
    });
});

it('applies a command-injected hold through the configured readiness owner and releases the same fault', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.ws');
    const ports = facade.records.defaultWrites.at(-1)?.diagnosticsPorts;
    if (!ports?.submissionReadinessFaultPort || !ports.transportFaultPort) {
        throw new Error('Scoped connection must install both fault capabilities.');
    }
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: { topicId: 'topic', contextId: 'room', resourceId: 'one' },
        toPeerId: 'receiver',
        typeId: 'held',
        resource: {}
    });
    const serialized = JSON.stringify(message);
    const fault = { faultId: 'hold', carrier: 'ws', action: 'not-ready', match: { msgId: message.id.msgId }, remaining: 2 };
    await runtime.injectFault(fault);
    expect(ports.submissionReadinessFaultPort.decideSubmissionReadiness(serialized)).toBe('not-ready');
    expect(ports.transportFaultPort.decideSend('ws', serialized)).toEqual({ kind: 'pass' });
    expect(facade.rallar.diagnostics.faults.getObservations()).toEqual([{ faultId: 'hold', carrier: 'ws', decision: 'not-ready' }]);
    await runtime.injectFault({ ...fault, remaining: 0 });
    expect(ports.submissionReadinessFaultPort.decideSubmissionReadiness(serialized)).toBe('ready');
    await runtime.close();
});

it('answers from a transport fault injection what that fault has acted on so far', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.ws');
    const message = newALUnicastMessage({
        senderId: 'sender',
        createdAtEpochMs: 1000,
        route: { topicId: 'topic', contextId: 'room', resourceId: 'one' },
        toPeerId: 'receiver',
        typeId: 'lost',
        resource: {}
    });
    const serialized = JSON.stringify(message);
    const fault = { faultId: 'lose-two', carrier: 'ws', action: 'drop', match: { typeId: 'lost' }, remaining: 2 };
    const nothingActedOn = { drop: 0, delay: 0, rewrite: 0, 'not-ready': 0, backpressure: 0 };

    const armed = await runtime.injectFault(fault);
    for (let frame = 0; frame < 3; frame += 1) {
        facade.rallar.diagnostics.faults.decideSend('ws', serialized);
    }
    const released = await runtime.injectFault({ ...fault, remaining: 0 });
    const releasedAgain = await runtime.injectFault({ ...fault, remaining: 0 });
    const neverActed = await runtime.injectFault({ ...fault, faultId: 'idle', remaining: 0 });

    expect(armed).toEqual(nothingActedOn);
    expect(released).toEqual({ ...nothingActedOn, drop: 2 });
    expect(releasedAgain).toEqual({ ...nothingActedOn, drop: 2 });
    expect(neverActed).toEqual(nothingActedOn);
    await runtime.close();
});

it('answers null from a storage or product-socket fault injection, which act on no frame', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.ws');

    const storage = await runtime.injectFault({
        faultId: 'quota',
        carrier: 'storage',
        match: { owner: 'al-admission', kind: 'write' },
        action: 'quota',
        remaining: 1
    });
    const productSocket = await runtime.injectFault({ faultId: 'drop-socket', carrier: 'product-socket', action: 'close' });

    expect(storage).toBeNull();
    expect(productSocket).toBeNull();
    await runtime.close();
});

it('resolves a forged sender in the room, rejects missing principals and releases after departure', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.rtc');
    const charlie = {
        ...toRoomRosterSession('charlie-session', { principalId: 'principal-charlie' }),
        publicationKey: { keyId: 'charlie-key-id', publicJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }
    } as const;
    const room = createGroupSnapshotFixture({ ...roomRef, sessionIds: [] });
    facade.behavior.getRoomSnapshot.mockReturnValue({ ...room, activeSessions: [charlie] });
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: { topicId: 'room.granted', contextId: 'bb-group', resourceId: 'one' },
        toPeerId: 'receiver',
        typeId: 'granted',
        resource: {}
    });
    const frame = JSON.stringify({ ...message, proof: { alg: 'ES256', keyId: 'sender-key', signature: 'signature' } });
    const fault = {
        faultId: 'forge',
        carrier: 'rtc',
        match: { typeId: 'granted' },
        action: { rewrite: { forgeSender: { principal: 'principal-charlie' } } },
        remaining: 'until-cleared'
    };

    await runtime.injectFault(fault);

    const decision = facade.rallar.diagnostics.faults.decideSend('rtc', frame);
    expect(facade.behavior.getRoomSnapshot).toHaveBeenCalledWith(roomRef);
    expect(decision.kind === 'rewrite' && JSON.parse(decision.serialized)).toMatchObject({
        id: { senderId: 'charlie-session' },
        proof: { keyId: 'charlie-key-id', signature: 'signature' }
    });
    // Charlie has left: resolving the principal again would fail the release.
    facade.behavior.getRoomSnapshot.mockReturnValue({ ...room, activeSessions: [] });
    await runtime.injectFault({ ...fault, remaining: 0 });
    expect(facade.rallar.diagnostics.faults.decideSend('rtc', frame)).toEqual({ kind: 'pass' });

    await expect(runtime.injectFault({
        ...fault,
        faultId: 'forge-dana',
        action: { rewrite: { forgeSender: { principal: 'principal-dana' } } }
    })).rejects.toThrow(
        'fault.inject forge-dana names no forged sender: the room holds 0 live sessions of principal-dana, not exactly one.'
    );

    await runtime.close();
});

it('closes and reopens the product socket of the connection, withholds what it receives, and refuses any other product-socket action', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.ws');

    await runtime.injectFault({ faultId: 'drop-socket', carrier: 'product-socket', action: 'close' });
    await runtime.injectFault({ faultId: 'drop-socket', carrier: 'product-socket', action: 'reopen' });

    await runtime.injectFault({ faultId: 'lose', carrier: 'product-socket', action: { withholdReceived: 'lost-1' } });
    await runtime.injectFault({ faultId: 'lose', carrier: 'product-socket', action: 'receive-all' });

    expect(facade.records.productSocketActions).toEqual(['close', 'reopen', { withholdReceived: 'lost-1' }, 'receive-all']);
    await expect(runtime.injectFault({ faultId: 'drop-socket', carrier: 'product-socket', action: 'drop' })).rejects
        .toThrow('fault.inject.action must be close, reopen, receive-all or an object naming withholdReceived on the product-socket carrier.');
    expect(facade.rallar.diagnostics.faults.getObservations()).toEqual([]);
    await runtime.close();
});

// The storage counters count the operation the fault then fails, so a counted window still sees it.
it('routes a storage fault to the IndexedDB interceptor after the counting observer', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.ws');
    const observer = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.indexedDbOperationObserver;
    if (!observer) {
        throw new Error('Scoped connection must install the IndexedDB operation observer.');
    }
    const fault = {
        faultId: 'quota',
        carrier: 'storage',
        match: { owner: 'al-admission', kind: 'write' },
        action: 'quota',
        remaining: 'until-cleared'
    };

    await runtime.injectFault(fault);

    await expect(observer.observe({ owner: 'al-admission', kind: 'write' })).rejects.toMatchObject({
        name: 'QuotaExceededError'
    });
    expect(observer.observe({ owner: 'al-admission', kind: 'read' })).toBeUndefined();
    expect(facade.rallar.diagnostics.storage.getCounts().byOwner['al-admission']).toBe(2);
    expect(facade.rallar.diagnostics.faults.getObservations()).toEqual([]);
    await runtime.injectFault({ ...fault, remaining: 0 });
    expect(observer.observe({ owner: 'al-admission', kind: 'write' })).toBeUndefined();
    await runtime.close();
});

it('passes the connected room reference through RTC message sends', async () => {
    const { runtime } = await loadConnectedMessageRuntime('messages.rtc');

    await runtime.send({
        payload: { text: 'hello scoped room' },
        minSnapshotVersion: 42
    });

    expect(facade.records.rtcMessageSends[0]?.[0]).toEqual(expect.objectContaining({
        roomId: 'bb-group',
        roomRef,
        minSnapshotVersion: 42,
        payload: { text: 'hello scoped room' }
    }));
});

it.each([
    {
        override: { roomRef: { ...roomRef, workspaceId: 'workspace-b', groupId: 'other' }, laneId: 'updates' },
        peerIds: ['bob-session'],
        status: 'sent'
    },
    { override: { roomRef: { ...roomRef, groupId: 'empty' }, laneId: 'quiet' }, peerIds: [], status: 'no-peers' },
    { override: {}, peerIds: [], status: 'no-peers' }
])('reports $status for only the ready neighbors of the effective room and lane', async ({ override, peerIds, status }) => {
    mockGlobalReadyPeers();
    const { runtime } = await loadConnectedMessageRuntime();
    const target = override.roomRef ?? roomRef;
    const laneId = override.laneId ?? 'realtime';
    const idle = facade.rallar.rtc.roomStatus(roomRef);
    facade.behavior.rtcRoomStatus.mockImplementation((room, options) => {
        if (typeof room === 'string' || !isSameGroupRef(room, target) || options?.laneId !== laneId) {
            return idle;
        }
        return {
            ...idle,
            roomRef: target,
            rtc: {
                ...idle.rtc,
                laneId,
                desired: true,
                mode: 'lazy',
                state: 'partial',
                desiredPeerIds: [...peerIds, 'pending-session'],
                knownPeerIds: peerIds,
                activePeerIds: peerIds,
                readyPeerIds: peerIds
            }
        };
    });
    const health = peerIds.map((peerId) => ({ peerId, laneId }));
    const results = health.map((entry) => ({ ...entry, result: { status: 'sent' as const, bufferedAmount: 0 } }));
    facade.behavior.realtimeSend.mockResolvedValue(results);
    facade.behavior.realtimeHealth.mockImplementation((options) =>
        (options?.peerIds ?? ['charlie-session']).map((peerId) => ({ peerId, laneId: options?.laneIds?.[0] ?? 'realtime' }))
    );
    const data = { text: 'hello ready peers' };

    const result = await runtime.send({ ...override, data });

    const destination = { roomId: target.groupId, roomRef: target, laneId };
    expect(facade.records.realtimeSends[0]?.[0]).toMatchObject({ ...destination, peerIds, data });
    const scope = { applicationId: target.applicationId, workspaceId: target.workspaceId };
    const envelope = { ...scope, scope, ...destination };
    const details = { ...envelope, peerIds };
    expect.soft(events.find((event) => event.topic === 'rallar.browser.realtime.send_started')).toMatchObject({ ...envelope, data: details });
    expect.soft(result).toMatchObject({ ...details, status, results, health });
    expect.soft(events.find((event) => event.topic === 'rallar.browser.realtime.send_completed')).toMatchObject({ ...envelope, data: result });
    if (status === 'no-peers') {
        expect(events.find((event) => event.topic === 'rallar.browser.realtime.peer_not_found')).toMatchObject({ ...envelope, data: details });
    }
    await runtime.close();
});

it('uses global readiness only when neither a room reference nor a bare room ID is present', async () => {
    mockGlobalReadyPeers();
    const runtime = await loadRuntime();
    await runtime.connect({ connection: 'aliceRtc', rallar: account });
    const idle = facade.rallar.rtc.roomStatus(roomRef);
    facade.behavior.rtcRoomStatus.mockImplementation((room, options) =>
        room === 'bb-group' && options?.laneId === 'updates'
            ? { ...idle, rtc: { ...idle.rtc, readyPeerIds: ['charlie-session'] } }
            : idle
    );

    await runtime.send({ data: 'unscoped' });
    await runtime.send({ data: 'scoped', roomId: 'bb-group', laneId: 'updates' });

    expect(facade.records.realtimeSends.map(([send]) => send.peerIds)).toEqual([['bob-session', 'charlie-session'], ['charlie-session']]);
    await runtime.close();
});

it('preserves explicit connection and send targets even when room readiness differs', async () => {
    const runtime = await loadRuntime();
    await runtime.connect({ connection: 'aliceRtc', roomRef, rallar: { ...account, peerIds: ['configured'] } });

    await runtime.send({ data: 'default' });
    await runtime.send({ data: 'single', remotePeerId: 'chosen' });
    await runtime.send({ data: 'list', peerIds: ['named'] });
    await runtime.send({ data: 'none', peerIds: [], remotePeerId: 'ignored' });

    expect(facade.records.realtimeSends.map(([send]) => send.peerIds)).toEqual([['configured'], ['chosen'], ['named'], []]);
    await runtime.close();
});

it('subscribes before WebSocket sends and preserves message metadata', async () => {
    const { runtime } = await loadConnectedMessageRuntime();

    const result = await sendWebSocketMessage(runtime);

    expect(result).toMatchObject({
        status: 'sent',
        transport: 'ws',
        roomId: 'bb-group',
        scope: 'room',
        typeId: 'room.manual.message',
        topicId: 'room.manual.message',
        contextId: 'bb-group'
    });
    expect(result).not.toHaveProperty('message');
    expect(facade.records.wsMessageSubscriptions[0]?.[0]).toEqual({
        typeId: 'room.manual.message',
        topicId: 'room.manual.message'
    });
    expect(facade.records.wsMessageSends[0]?.[0]).toEqual(expect.objectContaining({
        roomId: 'bb-group',
        roomRef,
        scope: 'room',
        payload: { text: 'hello over ws' }
    }));
});

it('normalizes a transport failure before publishing its structured error', async () => {
    const { runtime } = await loadConnectedMessageRuntime();
    facade.behavior.realtimeSend.mockRejectedValue('transport rejected the send');
    const target = { ...roomRef, groupId: 'other' };
    await expect(runtime.send({ data: { text: 'hello' }, roomRef: target, laneId: 'updates' })).rejects.toThrow('transport rejected the send');
    const destination = { roomRef: target, roomId: 'other', laneId: 'updates' };
    expect(events.find((event) => event.topic === 'rallar.browser.realtime.send_failed')).toMatchObject({
        ...destination,
        data: { ...destination, transport: 'realtime' },
        error: { name: 'Error', message: 'transport rejected the send' }
    });
});

it('keeps explicit workspace routing in WebSocket diagnostics and delivery', async () => {
    const { runtime } = await loadConnectedMessageRuntime();
    const alternateRoom = { ...roomRef, applicationId: 'app-2', workspaceId: 'workspace-b' };
    const result = await runtime.sendWs({
        applicationId: 'app-2',
        workspaceId: 'workspace-b',
        roomRef: alternateRoom,
        scope: 'room',
        payload: { text: 'scoped' },
        ack: 'receiver'
    });
    expect(result).toMatchObject({ applicationId: 'app-2', workspaceId: 'workspace-b', roomRef: alternateRoom });
    expect(facade.records.wsMessageSends.at(-1)?.[0]).toMatchObject({ roomRef: alternateRoom, ack: 'receiver' });
});

it('emits received WebSocket payloads and releases their subscription on close', async () => {
    const { runtime } = await loadConnectedMessageRuntime();
    await sendWebSocketMessage(runtime);
    const listener = facade.records.wsMessageSubscriptions[0]?.[1];
    if (listener === undefined) {
        throw new Error('The WebSocket message subscription was not recorded.');
    }

    await listener(inboundMessage());

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.ws.subscribed',
            connection: 'aliceRtc',
            roomId: 'bb-group',
            typeId: 'room.manual.message',
            topicId: 'room.manual.message'
        }),
        expect.objectContaining({
            kind: 'message',
            topic: 'rallar.browser.ws.message',
            senderId: 'bob-session',
            data: { text: 'received over ws' }
        })
    ]));

    await runtime.close();
    expect(facade.records.wsMessageUnsubscribeCount).toBe(1);
});

it('states each ordering skip its app is told of as a diagnostic when the connect records them, and stops listening on close', async () => {
    const page = listenForTrackBreaks();
    const runtime = await loadRuntime();
    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'bb-group',
        roomRef,
        rallar: {
            ...account,
            applicationId: 'app-1',
            workspaceId: 'workspace-a',
            scope: { applicationId: 'app-1', workspaceId: 'workspace-a' },
            roomRef,
            transport: 'messages.rtc',
            typeId: 'chat.message',
            topicId: 'chat',
            trackBreakListener: 'record'
        }
    });

    page.tell(GAVE_UP_SKIP);

    expect(readTrackBreakDiagnostics()).toEqual([
        expect.objectContaining({ kind: 'diagnostic', connection: 'aliceRtc', data: GAVE_UP_SKIP })
    ]);
    await runtime.close();
    page.tell(GAVE_UP_SKIP);
    expect(readTrackBreakDiagnostics()).toHaveLength(1);
});

it('states no ordering skip when the connect records none', async () => {
    const page = listenForTrackBreaks();
    await loadConnectedMessageRuntime('messages.rtc');

    page.tell(GAVE_UP_SKIP);

    expect(readTrackBreakDiagnostics()).toEqual([]);
});

it('emits typed channel deliveries once per selector, with the roster a room send carried, and releases their subscription on close', async () => {
    const { runtime } = await loadConnectedMessageRuntime();

    await sendTypedMessage(runtime, 'handle-1');
    await sendTypedMessage(runtime, 'handle-2');

    expect(facade.records.typedChannelOpens).toHaveLength(2);
    expect(facade.records.typedWsListeners).toHaveLength(1);
    expect(facade.records.typedRtcListeners).toHaveLength(1);
    const wsListener = facade.records.typedWsListeners[0];
    const rtcListener = facade.records.typedRtcListeners[0];
    if (wsListener === undefined || rtcListener === undefined) {
        throw new Error('The typed channel subscriptions were not recorded.');
    }

    const deliveredOverWs = typedInboundMessage();
    const deliveredOverRtc: RallarMessage<ChatMessagePayload> = {
        ...deliveredOverWs,
        transport: 'rtc',
        raw: { ...deliveredOverWs.raw, targets: { mode: 'multicast', groupRef: roomRef, rosterVersion: 4 } }
    };
    await wsListener(deliveredOverWs.payload, deliveredOverWs);
    await rtcListener(deliveredOverRtc.payload, deliveredOverRtc);

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'message',
            topic: 'rallar.browser.ws.message',
            transport: 'ws',
            typeId: 'alm.conformance',
            data: {
                msgId: 'ws-message-1',
                typeId: 'alm.conformance',
                topicId: 'alm',
                transport: 'ws',
                payload: { text: 'received over ws' },
                traceId: deliveredOverWs.traceId,
                corrId: 'ws-message-1'
            }
        }),
        expect.objectContaining({
            kind: 'message',
            topic: 'rallar.browser.messages.rtc.message',
            transport: 'messages.rtc',
            typeId: 'alm.conformance',
            data: {
                msgId: 'ws-message-1',
                typeId: 'alm.conformance',
                rosterVersion: 4,
                topicId: 'alm',
                transport: 'rtc',
                payload: { text: 'received over ws' },
                traceId: deliveredOverWs.traceId,
                corrId: 'ws-message-1'
            }
        })
    ]));

    const rtcEvent = events.find((event) => event.topic === 'rallar.browser.messages.rtc.message');
    const serialized = JSON.stringify(rtcEvent?.data);
    expect(serialized.startsWith('{"msgId":"ws-message-1","typeId":"alm.conformance","rosterVersion":4,')).toBe(true);
    expect(serialized.endsWith(`,"traceId":"${deliveredOverWs.traceId}","corrId":"ws-message-1"}`)).toBe(true);

    await runtime.close();
    expect(facade.records.typedUnsubscribeCount).toBe(2);
});

it('states an ordered delivery\'s sequence on its message event, before the trace pair', async () => {
    const { runtime } = await loadConnectedMessageRuntime();
    await sendTypedMessage(runtime, 'handle-1');
    const wsListener = facade.records.typedWsListeners[0];
    if (wsListener === undefined) {
        throw new Error('The typed channel subscription was not recorded.');
    }
    const delivered = typedInboundMessage();
    const ordered = { ...delivered, raw: { ...delivered.raw, ordering: { orderingKey: 'chat', seq: 2 } } };

    await wsListener(ordered.payload, ordered);

    const data = events.find((event) => event.topic === 'rallar.browser.ws.message')?.data;
    expect(JSON.stringify(data)).toContain(`"seq":2,"traceId":"${delivered.traceId}","corrId":"ws-message-1"}`);
    await runtime.close();
});

it('states a delivery\'s own deadline on its message event, before the trace pair, and none for a message without one', async () => {
    const { runtime } = await loadConnectedMessageRuntime();
    await sendTypedMessage(runtime, 'handle-1');
    const wsListener = facade.records.typedWsListeners[0];
    if (wsListener === undefined) {
        throw new Error('The typed channel subscription was not recorded.');
    }
    const delivered = typedInboundMessage();
    const expiring = { ...delivered, raw: { ...delivered.raw, constraints: { ttlHops: 0, expiresAtMs: 1_900_000 } } };

    await wsListener(expiring.payload, expiring);
    await wsListener(delivered.payload, delivered);

    const [withDeadline, without] = events.filter((event) => event.topic === 'rallar.browser.ws.message')
        .map((event) => JSON.stringify(event.data));
    expect(withDeadline).toContain(
        `"expiresAtMs":1900000,"traceId":"${delivered.traceId}","corrId":"ws-message-1"}`
    );
    expect(without).not.toContain('expiresAtMs');
    await runtime.close();
});

it.each(['messages.rtc', 'messages.ws'] as const)(
    'subscribes the typed inbound channel at connect over %s so a receiver never has to send',
    async (transport) => {
        const { runtime } = await loadConnectedMessageRuntime(transport);

        expect(facade.records.typedChannelOpens).toEqual([{
            typeId: 'chat.message',
            topicId: 'chat',
            roomId: 'bb-group',
            roomRef,
            purpose: 'notification',
            access: 'members'
        }]);
        const wsListener = facade.records.typedWsListeners[0];
        const rtcListener = facade.records.typedRtcListeners[0];
        if (wsListener === undefined || rtcListener === undefined) {
            throw new Error('The connect-time typed channel subscriptions were not recorded.');
        }

        const deliveredOverWs = connectedTypedInboundMessage();
        const deliveredOverRtc: RallarMessage<ChatMessagePayload> = { ...deliveredOverWs, transport: 'rtc' };
        await wsListener(deliveredOverWs.payload, deliveredOverWs);
        await rtcListener(deliveredOverRtc.payload, deliveredOverRtc);

        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                kind: 'message',
                topic: 'rallar.browser.ws.message',
                data: expect.objectContaining({ typeId: 'chat.message', payload: { text: 'received over ws' } })
            }),
            expect.objectContaining({
                kind: 'message',
                topic: 'rallar.browser.messages.rtc.message',
                data: expect.objectContaining({ typeId: 'chat.message', payload: { text: 'received over ws' } })
            })
        ]));

        await runtime.close();
        expect(facade.records.typedUnsubscribeCount).toBe(2);
    }
);

it('leaves a realtime connection without any typed inbound subscription', async () => {
    await loadConnectedMessageRuntime();

    expect(facade.records.typedChannelOpens).toEqual([]);
    expect(facade.records.typedWsListeners).toEqual([]);
    expect(facade.records.typedRtcListeners).toEqual([]);
});

function mockGlobalReadyPeers(): void {
    const readyPeerIds = ['bob-session', 'charlie-session'];
    facade.behavior.rtcStatus.mockReturnValue({
        ...facade.rallar.rtc.status(),
        knownPeerIds: readyPeerIds,
        activePeerIds: readyPeerIds,
        readyPeerIds
    });
}

/** A skip of 2 and 3 on bob's `chat` conversation, given up, as the page's track break listener is told it. */
const GAVE_UP_SKIP: ALInboundOrderingSkip = {
    orderingKey: 'chat',
    senderId: 'bob-session',
    epoch: 0,
    fromSeq: 2,
    throughSeq: 3,
    reason: 'gave-up',
    carrier: 'rtc'
};

/** The page's track break listeners, as the product keeps them: each one told every skip until it unsubscribes. */
function listenForTrackBreaks(): { readonly tell: (skip: ALInboundOrderingSkip) => void; } {
    const listeners = new Set<(skip: ALInboundOrderingSkip) => void>();
    facade.behavior.onOrderingTrackBreak.mockImplementation((listener) => {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    });
    return {
        tell: (skip) => {
            for (const listener of [...listeners]) {
                listener(skip);
            }
        }
    };
}

function readTrackBreakDiagnostics(): readonly BlackBoxRallarEvent[] {
    return events.filter((event) => event.topic === BLACK_BOX_RALLAR_TRACK_BREAK_TOPIC);
}

async function loadConnectedMessageRuntime(
    transport?: 'messages.rtc' | 'messages.ws'
): Promise<ConnectedMessageRuntime> {
    const runtime = await loadRuntime();
    const connection = await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'bb-group',
        roomRef,
        rallar: {
            ...account,
            applicationId: 'app-1',
            workspaceId: 'workspace-a',
            scope: { applicationId: 'app-1', workspaceId: 'workspace-a' },
            roomRef,
            transport,
            typeId: 'chat.message',
            topicId: 'chat'
        }
    });
    return { runtime, connection };
}

async function sendWebSocketMessage(runtime: BlackBoxRallarRuntime): Promise<BlackBoxRallarWsSendDiagnostics> {
    return await runtime.sendWs({
        applicationId: 'app-1',
        workspaceId: 'workspace-a',
        scope: 'room',
        roomId: 'bb-group',
        groupId: 'bb-group',
        typeId: 'room.manual.message',
        topicId: 'room.manual.message',
        contextId: 'bb-group',
        payload: { text: 'hello over ws' }
    });
}

async function sendTypedMessage(runtime: BlackBoxRallarRuntime, handleId: string): Promise<void> {
    await runtime.sendMessage({
        connection: 'aliceRtc',
        carrier: 'rtc-with-ws-fallback',
        typeId: 'alm.conformance',
        topicId: 'alm',
        payload: { text: 'hello alm' },
        handleId,
        timeoutMs: 100
    });
}

function typedInboundMessage(): RallarMessage<ChatMessagePayload> {
    return {
        ...inboundMessage(),
        typeId: 'alm.conformance',
        topicId: 'alm'
    };
}

function connectedTypedInboundMessage(): RallarMessage<ChatMessagePayload> {
    return {
        ...inboundMessage(),
        typeId: 'chat.message',
        topicId: 'chat'
    };
}

function inboundMessage(): RallarMessage<ChatMessagePayload> {
    const raw = outboundMessage();
    return {
        transport: 'ws',
        roomId: 'bb-group',
        senderId: 'bob-session',
        traceId: raw.id.traceId,
        typeId: 'room.manual.message',
        topicId: 'room.manual.message',
        contextId: 'bb-group',
        resourceId: 'message-1',
        payload: { text: 'received over ws' },
        raw,
        receivedAtEpochMs: 1_000,
        reply: vi.fn()
    };
}

function outboundMessage(): ALMessage {
    return {
        id: {
            v: 4,
            msgId: 'ws-message-1',
            ts: 999,
            senderId: 'bob-session',
            traceId: 'trace-messaging'
        },
        route: {
            topicId: 'room.manual.message',
            contextId: 'bb-group',
            resourceId: 'message-1'
        },
        payload: {
            typeId: 'room.manual.message',
            contentType: 'application/json',
            resource: '{"text":"received over ws"}'
        }
    };
}
