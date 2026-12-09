import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type {
    RallarMessage,
    RallarMessageHandle,
    RallarMessagePayload
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    isALDeliveryTerminal,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

const START_MS = 10_000;
const RETAIN_TERMINAL_MS = 60_000;
const MAX_ENTRIES = 512;

describe('BrowserRallarDeliveryRegistry', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe('open', () => {
        it('returns a submitted handle carrying the envelope identity', () => {
            const harness = new DeliveryRegistryHarness();

            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(handle.msgId).toBe('msg-1');
            expect(handle.typeId).toBe('chat.message.v1');
            expect(handle.lifecycle().state).toBe('submitted');
            expect(handle.lifecycle().ackMode).toBe('receiver');
            expect(handle.lifecycle().receiptAlgo).toBe('receiver');
            expect(harness.registry.size()).toBe(1);
        });

        it('returns the same handle when the same envelope is opened again', () => {
            const harness = new DeliveryRegistryHarness();
            const message = toTestMessage('msg-1');

            const first = harness.registry.open({ message: message, carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const second = harness.registry.open({ message: message, carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(second).toBe(first);
            expect(harness.registry.size()).toBe(1);
        });

        it('defaults the ack mode to none when the envelope carries no delivery block', () => {
            const harness = new DeliveryRegistryHarness();

            const handle = harness.registry.open({
                message: toBestEffortTestMessage('msg-1'),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            expect(handle.lifecycle().ackMode).toBe('none');
        });

        it('arms no timer for an opened message', () => {
            const harness = new DeliveryRegistryHarness();

            harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 5_000),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            expect(vi.getTimerCount()).toBe(0);
        });
    });

    describe('record', () => {
        it('moves the lifecycle through admission, attempt start, and transport acceptance', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            expect(handle.lifecycle().state).toBe('accepted');

            harness.registry.record(toAttemptStartedSettlement('msg-1', START_MS));
            expect(handle.lifecycle().state).toBe('accepted');
            expect(handle.lifecycle().evidence.attempts).toHaveLength(1);

            harness.registry.record(toAttemptSentSettlement('msg-1', START_MS));
            expect(handle.lifecycle().state).toBe('transport-accepted');
        });

        it('notifies a listener once per settlement, in order', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const states: string[] = [];
            handle.onEvent((lifecycle) => {
                states.push(lifecycle.state);
            });

            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            harness.registry.record(toAttemptStartedSettlement('msg-1', START_MS));
            harness.registry.record(toAttemptSentSettlement('msg-1', START_MS));

            expect(states).toEqual(['accepted', 'accepted', 'transport-accepted']);
        });

        it('stops notifying a listener after it unsubscribes', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const states: string[] = [];

            const unsubscribe = handle.onEvent((lifecycle) => {
                states.push(lifecycle.state);
            });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            unsubscribe();
            harness.registry.record(toAttemptStartedSettlement('msg-1', START_MS));

            expect(states).toEqual(['accepted']);
        });

        it('does not await an async listener', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            let listenerSettled = false;
            handle.onEvent(async () => {
                await Promise.resolve();
                listenerSettled = true;
            });

            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            expect(listenerSettled).toBe(false);
            expect(handle.lifecycle().state).toBe('accepted');
        });

        it('ignores a settlement for a msgId it never opened', () => {
            const harness = new DeliveryRegistryHarness();

            harness.registry.record(toAdmittedSettlement('msg-unknown', START_MS));

            expect(harness.registry.size()).toBe(0);
        });

        it('keeps a receipt requested only through qos.ack open past transport acceptance', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open(
                {
                    message: { ...toBestEffortTestMessage('msg-1'), qos: { ack: { algo: 'hop' } } },
                    carrier: 'rtc',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );

            harness.registry.record(toAdmittedSettlement('msg-1', START_MS, 'hop'));
            harness.registry.record(toAttemptStartedSettlement('msg-1', START_MS));
            harness.registry.record(toAttemptSentSettlement('msg-1', START_MS));

            expect(handle.lifecycle()).toMatchObject({
                state: 'transport-accepted',
                ackMode: 'none',
                receiptAlgo: 'hop'
            });
            expect(isALDeliveryTerminal(handle.lifecycle())).toBe(false);
        });
    });

    describe('wait', () => {
        it('resolves settled at the first terminal state', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            const pending = handle.wait();
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('acknowledged');
        });

        it('resolves settled without arming a timer when the condition already holds', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            const pending = handle.wait({ timeoutMs: 1_000 });
            expect(vi.getTimerCount()).toBe(0);

            expect((await pending).status).toBe('settled');
        });

        it('resolves settled at an admitted state listed in until', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            const pending = handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('accepted');
        });

        it('resolves a superseded wait on the replacement admission with no attempt settled', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            const pending = handle.wait({ until: ['superseded'] });
            harness.registry.record(toSupersededSettlement('msg-1', START_MS));

            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('superseded');
            expect(outcome.lifecycle.evidence.attempts).toEqual([]);
            expect(outcome.lifecycle.evidence.reason).toBe('A newer message replaced this one.');
        });

        it('resolves timeout with the current lifecycle after timeoutMs', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            const pending = handle.wait({ timeoutMs: 500 });
            await harness.advanceMs(500);

            const outcome = await pending;
            expect(outcome.status).toBe('timeout');
            expect(outcome.lifecycle.state).toBe('accepted');
            expect(vi.getTimerCount()).toBe(0);
        });

        it('resolves aborted when the signal aborts while the wait is armed', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const controller = new AbortController();

            const pending = handle.wait({ timeoutMs: 5_000, signal: controller.signal });
            controller.abort();

            const outcome = await pending;
            expect(outcome.status).toBe('aborted');
            expect(outcome.lifecycle.state).toBe('submitted');
            expect(vi.getTimerCount()).toBe(0);
        });

        it('resolves aborted without arming a timer when the signal already aborted', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            const pending = handle.wait({ timeoutMs: 5_000, signal: AbortSignal.abort() });
            expect(vi.getTimerCount()).toBe(0);

            expect((await pending).status).toBe('aborted');
        });

        it('clears both timers when a settlement resolves the wait', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 5_000),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            const pending = handle.wait({ timeoutMs: 1_000 });
            expect(vi.getTimerCount()).toBe(2);
            harness.registry.record(toCancelledSettlement('msg-1', START_MS));

            expect((await pending).status).toBe('settled');
            expect(vi.getTimerCount()).toBe(0);
        });
    });

    describe('the message deadline', () => {
        it('reads expired once the deadline has elapsed', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS - 1),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            const lifecycle = handle.lifecycle();

            expect(lifecycle.state).toBe('expired');
            expect(lifecycle.evidence.reason).toBe('The deadline elapsed before a terminal settlement.');
        });

        it('notifies listeners when a lazy read crosses the deadline', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const states: string[] = [];
            handle.onEvent((lifecycle) => {
                states.push(lifecycle.state);
            });

            harness.setNowMs(START_MS + 100);

            expect(handle.lifecycle().state).toBe('expired');
            expect(states).toEqual(['expired']);
            expect(handle.lifecycle().state).toBe('expired');
            expect(states).toEqual(['expired']);
        });

        it('re-arms the deadline timer when it fires before the clock reaches the deadline', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            const pending = handle.wait();
            harness.setNowMs(START_MS + 99);
            await vi.advanceTimersByTimeAsync(100);
            expect(handle.lifecycle().state).toBe('submitted');

            harness.setNowMs(START_MS + 100);
            await vi.advanceTimersByTimeAsync(1);

            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('expired');
            expect(vi.getTimerCount()).toBe(0);
        });

        it('reports the deadline-applied lifecycle in a timeout outcome', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            const pending = handle.wait({ timeoutMs: 50 });
            harness.setNowMs(START_MS + 200);
            await vi.advanceTimersByTimeAsync(50);

            const outcome = await pending;
            expect(outcome.status).toBe('timeout');
            expect(outcome.lifecycle.state).toBe('expired');
            expect(outcome.lifecycle).toEqual(handle.lifecycle());
        });

        it('reports the deadline-applied lifecycle in an aborted outcome', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const controller = new AbortController();

            const pending = handle.wait({ signal: controller.signal });
            harness.setNowMs(START_MS + 200);
            controller.abort();

            const outcome = await pending;
            expect(outcome.status).toBe('aborted');
            expect(outcome.lifecycle.state).toBe('expired');
            expect(outcome.lifecycle).toEqual(handle.lifecycle());
        });

        it('expires a pending wait when the deadline timer fires', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            const pending = handle.wait();
            await harness.advanceMs(100);

            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('expired');
            expect(vi.getTimerCount()).toBe(0);
        });

        it.each(
            [
                {
                    source: 'constraints.expiresAtMs',
                    constraintsExpiresAtMs: START_MS + 100,
                    expiry: { algo: 'expires-at', opts: { expiresAtMs: START_MS + 5_000 } }
                },
                {
                    source: 'qos.expiry.opts.expiresAtMs',
                    constraintsExpiresAtMs: START_MS + 5_000,
                    expiry: { algo: 'expires-at', opts: { expiresAtMs: START_MS + 100 } }
                },
                {
                    source: 'fresh-until maxStalenessMs from creation',
                    constraintsExpiresAtMs: START_MS + 5_000,
                    expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 100 } }
                }
            ] as const
        )('takes the earliest deadline the message states, here its $source, and settles expired at it', async ({ constraintsExpiresAtMs, expiry }) => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: { ...toExpiringTestMessage('msg-1', constraintsExpiresAtMs), qos: { expiry } },
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            expect(handle.lifecycle().expiresAtMs).toBe(START_MS + 100);
            const pending = handle.wait();
            await harness.advanceMs(99);
            expect(handle.lifecycle().state).toBe('submitted');
            await harness.advanceMs(1);

            expect(await pending).toMatchObject({ status: 'settled', lifecycle: { state: 'expired' } });
        });

        it.each([
            { typeId: 'chat.message.v1', defaultStalenessMs: 60_000 },
            { typeId: 'chat.typing.v1', defaultStalenessMs: 5_000 }
        ])(
            'reads a fresh-until $typeId send that names no maxStalenessMs at the policy\'s default staleness from the first read',
            async ({ typeId, defaultStalenessMs }) => {
                const harness = new DeliveryRegistryHarness();
                const message = toExpiringTestMessage('msg-1', START_MS + 90_000);
                const handle = harness.registry.open({
                    message: { ...message, payload: { ...message.payload, typeId }, qos: { expiry: { algo: 'fresh-until', opts: {} } } },
                    carrier: 'rtc',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                });

                expect(handle.lifecycle().expiresAtMs).toBe(START_MS + defaultStalenessMs);
                const pending = handle.wait();
                await harness.advanceMs(defaultStalenessMs);

                expect(await pending).toMatchObject({ status: 'settled', lifecycle: { state: 'expired' } });
            }
        );

        it('reads expired from the first read when the message has no hop left to travel', () => {
            const harness = new DeliveryRegistryHarness();
            const message = toExpiringTestMessage('msg-1', START_MS + 5_000);
            const handle = harness.registry.open({
                message: { ...message, constraints: { ...message.constraints, ttlHops: 0 } },
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            expect(handle.lifecycle()).toMatchObject({ state: 'expired', expiresAtMs: 0 });
        });

        it('moves the deadline to an admitted copy\'s earlier qos.expiry, and never later', async () => {
            const harness = new DeliveryRegistryHarness();
            const message = toExpiringTestMessage('msg-1', START_MS + 5_000);
            const handle = harness.registry.open({ message, carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const pending = handle.wait();

            harness.registry.updateDeadline({ ...message, qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: START_MS + 1_000 } } } });
            harness.registry.updateDeadline({ ...message, qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 3_000 } } } });

            expect(handle.lifecycle().expiresAtMs).toBe(START_MS + 1_000);
            await harness.advanceMs(1_000);
            expect(await pending).toMatchObject({ status: 'settled', lifecycle: { state: 'expired' } });
        });
    });

    describe('cancel', () => {
        it('calls the port once and records cancelled with the last seen carrier', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            const recorded = vi.spyOn(harness.registry, 'record');

            handle.cancel();

            expect(harness.cancelledMsgIds).toEqual(['msg-1']);
            expect(harness.cancelledTraceIds).toEqual(['trace-browser-rallar-delivery-registry']);
            expect(recorded).toHaveBeenCalledWith(expect.objectContaining({
                kind: 'cancelled',
                msgId: 'msg-1',
                traceId: 'trace-browser-rallar-delivery-registry'
            }));
            const lifecycle = handle.lifecycle();
            expect(lifecycle.state).toBe('cancelled');
            expect(lifecycle.evidence.reason).toBe('Cancelled by the sender.');
        });

        it('records nothing more when the owner cancelled synchronously inside the port call', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const states: string[] = [];
            handle.onEvent((lifecycle) => {
                states.push(lifecycle.state);
            });
            harness.onCancel((msgId) => {
                harness.registry.record(toCancelledSettlement(msgId, START_MS));
            });

            handle.cancel();

            expect(states).toEqual(['cancelled']);
            expect(handle.lifecycle().lateSettlementCount).toBe(0);
        });

        it('is a no-op once the deadline has elapsed and does not call the port', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toExpiringTestMessage('msg-1', START_MS + 100),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const states: string[] = [];
            handle.onEvent((lifecycle) => {
                states.push(lifecycle.state);
            });
            harness.setNowMs(START_MS + 100);

            handle.cancel();

            expect(harness.cancelledMsgIds).toEqual([]);
            expect(states).toEqual(['expired']);
            expect(handle.lifecycle().state).toBe('expired');
        });

        it('is a no-op on a terminal handle and does not call the port', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            handle.cancel();

            expect(harness.cancelledMsgIds).toEqual([]);
            expect(handle.lifecycle().state).toBe('acknowledged');
        });
    });

    describe('reply correlation', () => {
        it('mints the handle corrId from the msgId and carries no replyToMsgId on a request', () => {
            const harness = new DeliveryRegistryHarness();

            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(handle.corrId).toBe('msg-1');
            expect(handle.replyToMsgId).toBeUndefined();
        });

        it('keeps a re-ask under the correlation it names', () => {
            const harness = new DeliveryRegistryHarness();

            const handle = harness.registry.open({
                message: { ...toTestMessage('msg-2'), actions: { corrId: 'msg-1' } },
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });

            expect(handle.corrId).toBe('msg-1');
        });

        it('names the request on a reply\'s own handle', () => {
            const harness = new DeliveryRegistryHarness();

            const handle = harness.registry.open(
                {
                    message: { ...toTestMessage('reply-1'), actions: { corrId: 'msg-1', replyToMsgId: 'msg-1' } },
                    carrier: 'ws',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );

            expect(handle.corrId).toBe('msg-1');
            expect(handle.replyToMsgId).toBe('msg-1');
        });

        it('resolves awaitReply with the matched reply and the request lifecycle', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));
            const pending = handle.awaitReply({ timeoutMs: 1_000 });
            const reply = toReply('reply-1', 'responder-1', 'msg-1');

            expect(harness.registry.recordReply(reply)).toEqual({ kind: 'matched' });

            const outcome = await pending;
            expect(outcome.status).toBe('replied');
            expect(outcome).toMatchObject({ reply, lifecycle: { state: 'acknowledged' } });
            expect(vi.getTimerCount()).toBe(0);
        });

        it('refuses a reply wait on a request whose topic WS cannot carry, at the call, with the issue its reply would be refused with', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: { ...toUnicastTestMessage('msg-1', 'responder-1'), route: { topicId: 'ask', contextId: 'room-1', resourceId: 'chat' } },
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            const pending = handle.awaitReply({ timeoutMs: 1_000 });
            const timersArmedAtTheCall = vi.getTimerCount();
            await harness.advanceMs(1_000);

            expect(await pending).toMatchObject({
                status: 'unanswerable',
                issues: [expect.objectContaining({ path: '$.topicId', code: 'invalid-ws-user-topic' })],
                lifecycle: { state: 'acknowledged' }
            });
            expect(timersArmedAtTheCall).toBe(0);
        });

        it('waits for a reply to a request on a topic WS carries, whatever carrier sent the request', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'rtc',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));
            const pending = handle.awaitReply({ timeoutMs: 1_000 });
            const reply = toReply('reply-1', 'responder-1', 'msg-1');

            harness.registry.recordReply(reply);

            expect(await pending).toMatchObject({ status: 'replied', reply, lifecycle: { state: 'acknowledged' } });
        });

        it('answers a reply from another sender than the unicast addressed wrong-responder', () => {
            const harness = new DeliveryRegistryHarness();
            harness.registry.open({ message: toUnicastTestMessage('msg-1', 'responder-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.recordReply(toReply('reply-1', 'responder-2', 'msg-1'))).toEqual({
                kind: 'wrong-responder',
                expectedSenderId: 'responder-1'
            });
        });

        it('answers a reply to a msgId it never opened late and unobserved', () => {
            const harness = new DeliveryRegistryHarness();

            expect(harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-unknown'))).toEqual({
                kind: 'late',
                cause: 'unobserved'
            });
        });

        it('leaves the request as it was when the reply wait times out', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));
            const before = handle.lifecycle();
            const pending = handle.awaitReply({ timeoutMs: 500 });

            await harness.advanceMs(500);

            expect(await pending).toEqual({ status: 'timeout', lifecycle: before });
            expect(handle.lifecycle()).toBe(before);
            expect(harness.cancelledMsgIds).toEqual([]);
        });

        it('keeps a best-effort request\'s reply wait open once the transport accepted it', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open(
                {
                    message: { ...toBestEffortTestMessage('msg-1'), targets: { mode: 'unicast', toPeerId: 'responder-1' } },
                    carrier: 'ws',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );
            const pending = handle.awaitReply({ timeoutMs: 1_000 });

            harness.registry.record(toAdmittedSettlement('msg-1', START_MS, 'none'));
            harness.registry.record(toAttemptSentSettlement('msg-1', START_MS));
            const reply = toReply('reply-1', 'responder-1', 'msg-1');

            expect(handle.lifecycle().state).toBe('transport-accepted');
            expect(harness.registry.recordReply(reply)).toEqual({ kind: 'matched' });
            expect(await pending).toMatchObject({ status: 'replied', reply, lifecycle: { state: 'transport-accepted' } });
        });

        it('resolves a reply that arrives after the request deadline replied, though no read applied the deadline', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open(
                {
                    message: { ...toUnicastTestMessage('msg-1', 'responder-1'), constraints: { expiresAtMs: START_MS + 1_000 } },
                    carrier: 'ws',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );
            const pending = handle.awaitReply({ timeoutMs: 5_000 });
            harness.setNowMs(START_MS + 1_001);
            const reply = toReply('reply-1', 'responder-1', 'msg-1');

            expect(harness.registry.recordReply(reply)).toEqual({ kind: 'matched' });

            expect(await pending).toMatchObject({ status: 'replied', reply, lifecycle: { state: 'expired' } });
        });

        it('resolves a lone reply wait undelivered when the request deadline lapses before its timeout', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open(
                {
                    message: { ...toUnicastTestMessage('msg-1', 'responder-1'), constraints: { expiresAtMs: START_MS + 1_000 } },
                    carrier: 'ws',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );
            const pending = handle.awaitReply({ timeoutMs: 5_000 });

            await harness.advanceMs(1_000);

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'expired' } });
            expect(vi.getTimerCount()).toBe(0);
        });

        it('resolves a lone reply wait undelivered when its timeout fires as the request deadline lapses', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open(
                {
                    message: { ...toUnicastTestMessage('msg-1', 'responder-1'), constraints: { expiresAtMs: START_MS + 1_000 } },
                    carrier: 'ws',
                    readDeadlineEpochMs: harness.readDeadlineEpochMs
                }
            );
            const pending = handle.awaitReply({ timeoutMs: 1_000 });

            await harness.advanceMs(1_000);

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'expired' } });
            expect(harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'))).toEqual({ kind: 'matched' });
        });

        it('resolves a reply wait undelivered at the deadline a carrier shortened after the wait opened', async () => {
            const harness = new DeliveryRegistryHarness();
            const message = {
                ...toUnicastTestMessage('msg-1', 'responder-1'),
                constraints: { expiresAtMs: START_MS + 5_000 }
            };
            const handle = harness.registry.open({ message: message, carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const pending = handle.awaitReply({ timeoutMs: 10_000 });

            harness.registry.updateDeadline({ ...message, constraints: { expiresAtMs: START_MS + 1_000 } });
            await harness.advanceMs(1_000);

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'expired' } });
            expect(vi.getTimerCount()).toBe(0);
        });

        it('resolves an open reply wait undelivered when the request fails', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const pending = handle.awaitReply({ timeoutMs: 1_000 });

            harness.registry.record(toCancelledSettlement('msg-1', START_MS));

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'cancelled' } });
            expect(vi.getTimerCount()).toBe(0);
        });
    });

    describe('retention', () => {
        it('releases the oldest non-terminal entry unobservable once maxEntries is exceeded', async () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 2 });
            const oldest = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const pending = oldest.wait();
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            harness.registry.open({ message: toTestMessage('msg-3'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.size()).toBe(2);
            expect(oldest.lifecycle().state).toBe('unobservable');
            expect(oldest.lifecycle().evidence.reason).toBe('The observation was lost before a terminal settlement.');
            const outcome = await pending;
            expect(outcome.status).toBe('settled');
            expect(outcome.lifecycle.state).toBe('unobservable');
        });

        it('settles the map before it notifies, so a re-sending listener sees the eviction', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 2 });
            const oldest = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const sizesDuringRelease: number[] = [];
            let retried: RallarMessageHandle | undefined;
            oldest.onEvent((lifecycle) => {
                if (lifecycle.state !== 'unobservable') {
                    return;
                }
                sizesDuringRelease.push(harness.registry.size());
                retried = harness.registry.open({ message: toTestMessage('msg-retry'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            });
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            harness.registry.open({ message: toTestMessage('msg-3'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(sizesDuringRelease).toEqual([2]);
            expect(retried?.lifecycle().state).toBe('submitted');
            expect(harness.registry.size()).toBe(2);
        });

        it('ignores later settlements for a released entry', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 1 });
            const released = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAdmittedSettlement('msg-1', START_MS));

            expect(released.lifecycle().state).toBe('unobservable');
        });

        it('drops terminal entries older than retainTerminalMs', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: 1_000, maxEntries: MAX_ENTRIES });
            harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            harness.setNowMs(START_MS + 1_001);
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.size()).toBe(1);
        });

        it('keeps a terminal entry until retainTerminalMs elapses', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: 1_000, maxEntries: MAX_ENTRIES });
            harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            harness.setNowMs(START_MS + 1_000);
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.size()).toBe(2);
        });

        it('spares an aged terminal entry while a reply wait on it is open, and drops it once the wait ends', async () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: 1_000, maxEntries: MAX_ENTRIES });
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));
            const pending = handle.awaitReply({ timeoutMs: 5_000 });

            harness.setNowMs(START_MS + 1_001);
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.getHandle('msg-1')).toBe(handle);
            await harness.advanceMs(5_000);
            expect((await pending).status).toBe('timeout');
            harness.registry.open({ message: toTestMessage('msg-3'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            expect(harness.registry.getHandle('msg-1')).toBeUndefined();
            expect(harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'))).toEqual({
                kind: 'late',
                cause: 'unobserved'
            });
        });

        it('resolves a reply wait undelivered when the count bound releases its live request', async () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 1 });
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const pending = handle.awaitReply({ timeoutMs: 5_000 });

            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'unobservable' } });
            expect(vi.getTimerCount()).toBe(0);
            expect(harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'))).toEqual({
                kind: 'late',
                cause: 'unobserved'
            });
        });

        it('resolves a reply wait undelivered when the count bound drops its acknowledged request', async () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 1 });
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));
            const pending = handle.awaitReply({ timeoutMs: 5_000 });

            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(await pending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'acknowledged' } });
            expect(vi.getTimerCount()).toBe(0);
        });

        it('keeps the reply slot a listener re-opens for the same message while the count bound releases it', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 1 });
            const request = toUnicastTestMessage('msg-1', 'responder-1');
            const released = harness.registry.open({ message: request, carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            released.onEvent((lifecycle) => {
                if (lifecycle.state === 'unobservable') {
                    harness.registry.open({ message: request, carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
                }
            });

            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'))).toEqual({ kind: 'matched' });
        });

        it('drops the oldest terminal entry before releasing a younger non-terminal one', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 2 });
            harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const live = harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            harness.registry.open({ message: toTestMessage('msg-3'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.size()).toBe(2);
            expect(live.lifecycle().state).toBe('submitted');
        });
    });

    describe('reply counts', () => {
        it('counts the replies the retained entries hold and the reply waits in flight', async () => {
            const harness = new DeliveryRegistryHarness();
            const waiting = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.open({ message: toUnicastTestMessage('msg-2', 'responder-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.open({ message: toUnicastTestMessage('msg-3', 'responder-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const first = waiting.awaitReply({ timeoutMs: 1_000 });
            const second = waiting.awaitReply({ timeoutMs: 1_000 });
            harness.registry.recordReply(toReply('reply-3', 'responder-1', 'msg-3'));

            expect(harness.registry.getReplyCounts()).toEqual({ repliesHeld: 1, replyWaitsOpen: 2 });

            harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'));
            await Promise.all([first, second]);
            expect(harness.registry.getReplyCounts()).toEqual({ repliesHeld: 2, replyWaitsOpen: 0 });
        });

        it('stops counting and matching an entry retention dropped', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: 1 });
            harness.registry.open({ message: toUnicastTestMessage('msg-1', 'responder-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.recordReply(toReply('reply-1', 'responder-1', 'msg-1'));
            expect(harness.registry.getReplyCounts()).toEqual({ repliesHeld: 1, replyWaitsOpen: 0 });

            harness.registry.open({ message: toUnicastTestMessage('msg-2', 'responder-1'), carrier: 'ws', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            expect(harness.registry.getHandle('msg-1')).toBeUndefined();
            expect(harness.registry.recordReply(toReply('reply-2', 'responder-1', 'msg-1'))).toEqual({
                kind: 'late',
                cause: 'unobserved'
            });
            expect(harness.registry.getReplyCounts()).toEqual({ repliesHeld: 0, replyWaitsOpen: 0 });
        });
    });

    describe('getHandle', () => {
        it('returns the retained handle for its msgId and nothing for a msgId it never opened', () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));

            expect(harness.registry.getHandle('msg-1')).toBe(handle);
            expect(harness.registry.getHandle('msg-unknown')).toBeUndefined();
        });

        it('returns nothing once retention evicted an aged terminal entry or the oldest live one', () => {
            const harness = new DeliveryRegistryHarness({ retainTerminalMs: 1_000, maxEntries: 2 });
            harness.registry.open({ message: toTestMessage('msg-terminal'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-terminal', START_MS));
            harness.registry.open({ message: toTestMessage('msg-live'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });

            harness.setNowMs(START_MS + 1_001);
            harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            expect(harness.registry.getHandle('msg-terminal')).toBeUndefined();
            expect(harness.registry.getHandle('msg-live')?.lifecycle().state).toBe('submitted');

            harness.registry.open({ message: toTestMessage('msg-3'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            expect(harness.registry.getHandle('msg-live')).toBeUndefined();
            expect(harness.registry.size()).toBe(2);
            expect(vi.getTimerCount()).toBe(0);
        });
    });

    describe('releaseAll', () => {
        it('resolves every non-terminal entry unobservable and keeps the entries', async () => {
            const harness = new DeliveryRegistryHarness();
            const live = harness.registry.open({ message: toTestMessage('msg-1'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            const settled = harness.registry.open({ message: toTestMessage('msg-2'), carrier: 'rtc', readDeadlineEpochMs: harness.readDeadlineEpochMs });
            harness.registry.record(toAcknowledgementSettlement('msg-2', START_MS));
            const pending = live.wait();

            harness.registry.releaseAll();

            expect(live.lifecycle().state).toBe('unobservable');
            expect(settled.lifecycle().state).toBe('acknowledged');
            expect(harness.registry.size()).toBe(2);
            expect((await pending).lifecycle.state).toBe('unobservable');
        });

        it('keeps a reply matched before the session ended for a later awaitReply', async () => {
            const harness = new DeliveryRegistryHarness();
            const handle = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-1', START_MS));
            const reply = toReply('reply-1', 'responder-1', 'msg-1');
            harness.registry.recordReply(reply);

            harness.registry.releaseAll();

            expect(await handle.awaitReply({ timeoutMs: 1_000 })).toMatchObject({ status: 'replied', reply });
        });

        it('resolves open reply waits undelivered, an acknowledged request\'s too', async () => {
            const harness = new DeliveryRegistryHarness();
            const live = harness.registry.open({
                message: toUnicastTestMessage('msg-1', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            const acknowledged = harness.registry.open({
                message: toUnicastTestMessage('msg-2', 'responder-1'),
                carrier: 'ws',
                readDeadlineEpochMs: harness.readDeadlineEpochMs
            });
            harness.registry.record(toAcknowledgementSettlement('msg-2', START_MS));
            const livePending = live.awaitReply({ timeoutMs: 5_000 });
            const acknowledgedPending = acknowledged.awaitReply({ timeoutMs: 5_000 });

            harness.registry.releaseAll();

            expect(await livePending).toMatchObject({ status: 'undelivered', lifecycle: { state: 'unobservable' } });
            expect(await acknowledgedPending).toMatchObject({
                status: 'undelivered',
                lifecycle: { state: 'acknowledged' }
            });
            expect(vi.getTimerCount()).toBe(0);
        });
    });
});

namespace DeliveryRegistryHarness {
    export interface Limits {
        readonly retainTerminalMs: number;
        readonly maxEntries: number;
    }
}

class DeliveryRegistryHarness {
    readonly registry: BrowserRallarDeliveryRegistry;
    private currentMs = START_MS;
    readonly readDeadlineEpochMs = () => this.currentMs;
    private readonly cancellations: string[] = [];
    private readonly cancelledTraces: string[] = [];
    private readonly cancelEmitters = new Set<(msgId: string) => void>();

    constructor(limits: DeliveryRegistryHarness.Limits = { retainTerminalMs: RETAIN_TERMINAL_MS, maxEntries: MAX_ENTRIES }) {
        this.registry = new BrowserRallarDeliveryRegistry({
            timers: createDefaultTimers(),
            nowMs: () => this.currentMs,
            retainTerminalMs: limits.retainTerminalMs,
            maxEntries: limits.maxEntries,
            cancel: (msgId, traceId) => {
                this.cancellations.push(msgId);
                this.cancelledTraces.push(traceId);
                for (const emit of this.cancelEmitters) {
                    emit(msgId);
                }
            }
        });
    }

    get cancelledMsgIds(): readonly string[] {
        return this.cancellations;
    }

    get cancelledTraceIds(): readonly string[] {
        return this.cancelledTraces;
    }

    /** Models a carrier's synchronous cancellation settlement. */
    onCancel(emit: (msgId: string) => void): void {
        this.cancelEmitters.add(emit);
    }

    setNowMs(nowMs: number): void {
        this.currentMs = nowMs;
    }

    async advanceMs(durationMs: number): Promise<void> {
        this.currentMs += durationMs;
        await vi.advanceTimersByTimeAsync(durationMs);
    }
}

function toTestMessage(msgId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: START_MS, senderId: 'sender-1', traceId: 'trace-browser-rallar-delivery-registry' },
        route: { topicId: 'room.chat', contextId: 'room-1', resourceId: 'chat' },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'chat.message.v1', resource: '{}' }
    };
}

function toUnicastTestMessage(msgId: string, toPeerId: string): ALMessage {
    return { ...toTestMessage(msgId), targets: { mode: 'unicast', toPeerId } };
}

function toReply(msgId: string, senderId: string, replyToMsgId: string): RallarMessage<RallarMessagePayload> {
    const raw: ALMessage = {
        ...toTestMessage(msgId),
        id: { v: 4, msgId, ts: START_MS, senderId, traceId: 'trace-browser-rallar-delivery-registry' },
        actions: { corrId: replyToMsgId, replyToMsgId }
    };
    return {
        transport: 'ws',
        typeId: raw.payload.typeId,
        topicId: raw.route.topicId,
        contextId: raw.route.contextId,
        resourceId: raw.route.resourceId,
        senderId,
        traceId: raw.id.traceId,
        payload: {},
        raw,
        receivedAtEpochMs: START_MS,
        reply: vi.fn()
    };
}

function toExpiringTestMessage(msgId: string, expiresAtMs: number): ALMessage {
    return { ...toTestMessage(msgId), constraints: { expiresAtMs } };
}

function toBestEffortTestMessage(msgId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: START_MS, senderId: 'sender-1', traceId: 'trace-browser-rallar-delivery-registry' },
        route: { topicId: 'room.chat', contextId: 'room-1', resourceId: 'chat' },
        payload: { typeId: 'chat.message.v1', resource: '{}' }
    };
}

/** By default the carrier tracks the receiver receipt `toTestMessage` asks for. */
function toAdmittedSettlement(msgId: string, atMs: number, trackedReceiptAlgo: ALAckAlgo = 'receiver'): ALDeliverySettlement {
    return {
        kind: 'admission',
        msgId,
        carrier: 'rtc',
        atMs,
        verdict: { kind: 'admitted', durable: true, queuedAttempts: 0 },
        trackedReceiptAlgo,
        traceId: 'trace-browser-rallar-delivery-registry'
    };
}

function toAttemptStartedSettlement(msgId: string, atMs: number): ALDeliverySettlement {
    return { kind: 'attempt-started', msgId, carrier: 'rtc', atMs, attemptId: 'attempt-1', traceId: 'trace-browser-rallar-delivery-registry' };
}

function toAttemptSentSettlement(msgId: string, atMs: number): ALDeliverySettlement {
    return {
        kind: 'attempt-settled',
        msgId,
        carrier: 'rtc',
        atMs,
        attemptId: 'attempt-1',
        outcome: 'sent',
        submissionAttempted: true,
        detail: undefined,
        willRetry: false,
        traceId: 'trace-browser-rallar-delivery-registry'
    };
}

function toAcknowledgementSettlement(msgId: string, atMs: number): ALDeliverySettlement {
    return {
        kind: 'acknowledgement',
        msgId,
        carrier: 'rtc',
        atMs,
        mode: 'hop',
        confirmedHopPeerIds: ['peer-1'],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: ['peer-1'],
        confirmedRecipientPeerIds: ['peer-1'],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: true,
        traceId: 'trace-browser-rallar-delivery-registry'
    };
}

function toCancelledSettlement(msgId: string, atMs: number): ALDeliverySettlement {
    return { kind: 'cancelled', msgId, carrier: 'rtc', atMs, traceId: 'trace-browser-rallar-delivery-registry' };
}

function toSupersededSettlement(msgId: string, atMs: number): ALDeliverySettlement {
    return {
        kind: 'superseded',
        msgId,
        carrier: 'rtc',
        atMs,
        replacementMsgId: 'msg-2',
        detail: 'A newer message replaced this one.',
        traceId: 'trace-browser-rallar-delivery-registry'
    };
}
