import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALInboundAdmittedDelivery } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import type { ALInboundConsumerInvocation, ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

interface ConsumerFixture {
    readonly service: WsQueueBoxClientService;
    readonly events: readonly ALInboundRuntimeDiagnosticsEvent[];
}

interface ConsumerFixtureInput {
    readonly sinkThrows: boolean;
}

const signal: ALMessage = {
    id: { traceId: 'trace-ws-inbox-consumer-observation', v: AL_MESSAGE_ENVELOPE_VERSION, msgId: 'signal', ts: 1, senderId: 'sender' },
    route: { topicId: 'rtc-signaling', resourceId: 'signal', contextId: 'context' },
    targets: { mode: 'unicast', toPeerId: 'receiver' },
    payload: { typeId: 'rtc-signaling', contentType: 'application/json', resource: '{}' }
};

function createConsumerFixture(input: ConsumerFixtureInput): ConsumerFixture {
    const events: ALInboundRuntimeDiagnosticsEvent[] = [];
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket: new JsonWebSocketClient('ws://unused', createPassThroughTransportFaultPort()),
        sessionId: 'receiver',
        serverPeerId: 'server',
        queueEngine: new InboxOutboxEngine(),
        inboundDiagnostics: (event) => {
            events.push(event);
            if (input.sinkThrows && event.kind === 'consumer-invocation') {
                throw new Error('private sink failure');
            }
        }
    });
    onTestFinished(() => service.close());
    return { service, events };
}

function toConsumerInvocations(events: readonly ALInboundRuntimeDiagnosticsEvent[]): readonly ALInboundConsumerInvocation[] {
    return events.filter((event) => event.kind === 'consumer-invocation');
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

it.each(['returned', 'threw'] as const)('names the callback of a direct message that %s, even with a failing sink', async (outcome) => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fixture = createConsumerFixture({ sinkThrows: true });
    let calls = 0;
    fixture.service.onDirectMessageDo('rtc-signaling', {
        onMessage: async () => {
            calls += 1;
            if (outcome === 'threw') {
                throw new Error('private callback error');
            }
        }
    });
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await expect.poll(() => toConsumerInvocations(fixture.events).length).toBe(1);
    expect(calls).toBe(1);
    expect(toConsumerInvocations(fixture.events)).toEqual([{
        kind: 'consumer-invocation',
        msgId: 'signal',
        typeId: 'rtc-signaling',
        carrier: 'ws',
        selection: 'exact-type',
        outcome,
        beganAtMs: 100,
        settledAtMs: 100,
        traceId: 'trace-ws-inbox-consumer-observation',
        corrId: 'signal'
    }]);
    expect(JSON.stringify(toConsumerInvocations(fixture.events))).not.toContain('private');
});

it.each(['asks for a retry', 'throws'] as const)('hands a message to no listener when the consumer of all messages %s', async (ending) => {
    const fixture = createConsumerFixture({ sinkThrows: false });
    const calls: string[] = [];
    fixture.service.onAllInboxMessagesDo({
        onMessage: async () => {
            calls.push('all');
            if (ending === 'throws') {
                throw new Error('callback error');
            }
            return 'retry';
        }
    });
    fixture.service.onAnyInboxMessageDo('observer', {
        onMessage: async () => {
            calls.push('any');
        }
    });
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await expect.poll(() => fixture.events).toContainEqual(
        expect.objectContaining({ kind: 'dispatch-decision', disposition: ending === 'throws' ? 'port-threw' : 'port-retry' })
    );
    expect(calls).toEqual(['all']);
});

it.each(['all-in', 'on-any'] as const)('does not label %s-only delivery as exact-type consumer invocation', async (selection) => {
    const fixture = createConsumerFixture({ sinkThrows: false });
    const calls: string[] = [];
    const callback = {
        onMessage: async () => {
            calls.push(selection);
        }
    };
    if (selection === 'all-in') {
        fixture.service.onAllInboxMessagesDo(callback);
    }
    else {
        fixture.service.onAnyInboxMessageDo('observer', callback);
    }
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await expect.poll(() => calls).toEqual([selection]);
    expect(toConsumerInvocations(fixture.events)).toMatchObject([{ selection: 'absent', outcome: 'not-invoked' }]);
});

it('does not report the callback of a direct message returned until it settles', async () => {
    const fixture = createConsumerFixture({ sinkThrows: false });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    let calls = 0;
    fixture.service.onDirectMessageDo('rtc-signaling', {
        onMessage: async () => {
            calls += 1;
            entered.resolve();
            await release.promise;
        }
    });
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await entered.promise;
    expect(calls).toBe(1);
    expect(toConsumerInvocations(fixture.events)).toEqual([]);
    release.resolve();
    await expect.poll(() => toConsumerInvocations(fixture.events)).toMatchObject([{ selection: 'exact-type', outcome: 'returned' }]);
});

it('calls no listener after the consumer of all messages when the client closed meanwhile', async () => {
    const fixture = createConsumerFixture({ sinkThrows: false });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const calls: string[] = [];
    onTestFinished(() => release.resolve());
    fixture.service.onAllInboxMessagesDo({
        onMessage: async () => {
            calls.push('all');
            entered.resolve();
            await release.promise;
        }
    });
    fixture.service.onAnyInboxMessageDo('observer', {
        onMessage: async () => {
            calls.push('any');
        }
    });
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await entered.promise;
    const closing = fixture.service.close();
    release.resolve();
    await closing;
    expect(calls).toEqual(['all']);
    expect(fixture.events).toContainEqual(expect.objectContaining({ kind: 'dispatch-decision', disposition: 'port-retry' }));
});

it('calls no listener after the consumer of all messages when the message expired meanwhile', async () => {
    let nowMs = 100;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    const fixture = createConsumerFixture({ sinkThrows: false });
    const calls: string[] = [];
    fixture.service.onAllInboxMessagesDo({
        onMessage: async () => {
            calls.push('all');
            nowMs = 200;
        }
    });
    fixture.service.onAnyInboxMessageDo('observer', {
        onMessage: async () => {
            calls.push('any');
        }
    });
    expect(await fixture.service.acceptIncomingMessage({ ...signal, constraints: { expiresAtMs: 200 } })).toMatchObject({
        left: undefined,
        right: { kind: 'admitted' }
    });
    await expect.poll(() => fixture.events).toContainEqual(expect.objectContaining({ kind: 'dispatch-decision', disposition: 'port-threw' }));
    expect(calls).toEqual(['all']);
});

it('does not leak message identity between simultaneous clients and later callbacks', async () => {
    const first = createConsumerFixture({ sinkThrows: false });
    const second = createConsumerFixture({ sinkThrows: false });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    first.service.onDirectMessageDo('rtc-signaling', {
        onMessage: async () => {
            entered.resolve();
            await release.promise;
        }
    });
    second.service.onDirectMessageDo('rtc-signaling', { onMessage: async () => {} });
    expect(await first.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await entered.promise;
    expect(await second.service.acceptIncomingMessage({ ...signal, id: { ...signal.id, msgId: 'parallel' } })).toMatchObject({
        left: undefined,
        right: { kind: 'admitted' }
    });
    await expect.poll(() => toConsumerInvocations(second.events)).toMatchObject([{ msgId: 'parallel', outcome: 'returned' }]);
    expect(toConsumerInvocations(first.events)).toEqual([]);
    release.resolve();
    await expect.poll(() => toConsumerInvocations(first.events)).toMatchObject([{ msgId: 'signal', outcome: 'returned' }]);
    expect(await first.service.acceptIncomingMessage({ ...signal, id: { ...signal.id, msgId: 'later' } })).toMatchObject({
        left: undefined,
        right: { kind: 'admitted' }
    });
    await expect.poll(() => toConsumerInvocations(first.events)).toMatchObject([{ msgId: 'signal', outcome: 'returned' }, {
        msgId: 'later',
        outcome: 'returned'
    }]);
});

it('observes an RTC receiver whose native callback throws, and keeps the error out of the diagnostics', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fixture = createConsumerFixture({ sinkThrows: true });
    const original = new Error('private native callback failure');
    let calls = 0;
    const transport = new WsRtcSignalingTransportUsingWsQBox(fixture.service, 'rtc-signaling', {
        creationEpochMs: Date.now,
        resolveSignalRoom: () => ({ applicationId: 'app', workspaceId: 'workspace', groupId: 'room' })
    });
    const connected = transport.connect({
        sessionId: 'receiver',
        token: 'test-token',
        callbacks: {
            onOpen: async () => {},
            onClose: async () => {},
            onError: async () => {},
            onMessage: async () => {
                calls += 1;
                throw original;
            }
        }
    });
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (socket === undefined) {
        throw new Error('Expected test WebSocket');
    }
    socket.open();
    await connected;
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({
        left: undefined,
        right: { kind: 'admitted' }
    });
    await expect.poll(() => toConsumerInvocations(fixture.events)).toMatchObject([{ selection: 'exact-type', outcome: 'threw' }]);
    expect(calls).toBe(1);
    expect(errorLog).toHaveBeenCalledWith('A direct message callback failed', original);
    expect(JSON.stringify(toConsumerInvocations(fixture.events))).not.toContain('private');
});

it('preserves the error of the consumer of all messages through admitted delivery when the consumer diagnostic sink fails', async () => {
    const fixture = createConsumerFixture({ sinkThrows: true });
    const original = new Error('original callback failure');
    let observedError: Error | undefined;
    let errorCount = 0;
    const deliver = ALInboundAdmittedDelivery.prototype.deliver;
    vi.spyOn(ALInboundAdmittedDelivery.prototype, 'deliver').mockImplementation(async function (this: ALInboundAdmittedDelivery, effect, observed, claim) {
        try {
            return await deliver.call(this, effect, observed, claim);
        }
        catch (error) {
            errorCount += 1;
            if (error instanceof Error) {
                observedError = error;
            }
            throw error;
        }
    });
    let calls = 0;
    fixture.service.onAllInboxMessagesDo({
        onMessage: async () => {
            calls += 1;
            throw original;
        }
    });
    expect(await fixture.service.acceptIncomingMessage(signal)).toMatchObject({ left: undefined, right: { kind: 'admitted' } });
    await expect.poll(() => errorCount).toBe(1);
    expect(calls).toBe(1);
    expect(observedError).toBe(original);
    expect(toConsumerInvocations(fixture.events)).toMatchObject([{ selection: 'absent', outcome: 'not-invoked' }]);
});
