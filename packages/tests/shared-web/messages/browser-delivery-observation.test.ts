import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

afterEach(() => vi.useRealTimers());

describe('browser session delivery observation', () => {
    it('retains the original waiter and acknowledged evidence beyond the deadline across transport epochs', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const fixture = createObservation();
        const handle = fixture.registry.open({ message: createMessage('retained'), carrier: 'ws', readDeadlineEpochMs: Date.now });
        expect(handle.rtcCapture()).toEqual({ status: 'unavailable', reason: 'absent' });
        const waiting = handle.wait();
        const oldEpoch = fixture.feed.open(fixture.owner.observers, { relaySettlement: () => {} });
        fixture.feed.close();
        const nextEpoch = fixture.feed.open(fixture.owner.observers, { relaySettlement: () => {} });
        oldEpoch.settlements.ws({ kind: 'cancelled', msgId: handle.msgId, carrier: 'ws', atMs: 0, traceId: 'trace-browser-delivery-observation' });
        expect(handle.lifecycle().state).toBe('submitted');
        nextEpoch.settlements.ws({
            kind: 'acknowledgement',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: 0,
            mode: 'hop',
            confirmedHopPeerIds: ['current-hop'],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['current-hop'],
            confirmedRecipientPeerIds: ['current-hop'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true,
            traceId: 'trace-browser-delivery-observation'
        });
        expect((await waiting).lifecycle.state).toBe('acknowledged');
        await vi.advanceTimersByTimeAsync(101);
        expect(handle.lifecycle()).toMatchObject({
            state: 'acknowledged',
            evidence: { confirmedHopPeerIds: ['current-hop'] }
        });
        expect(vi.getTimerCount()).toBe(0);
        fixture.feed.close();
    });

    it('releases only the matching session and ignores stale invalidation after replacement', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const fixture = createObservation();
        const oldHandle = fixture.registry.open({ message: createMessage('old'), carrier: 'ws', readDeadlineEpochMs: Date.now });
        const oldWaiting = oldHandle.wait();
        const replacement = { ...fixture.session, sessionId: 'replacement' };
        fixture.owner.beginSession(replacement);
        expect((await oldWaiting).lifecycle.state).toBe('unobservable');
        const currentHandle = fixture.registry.open({ message: createMessage('current'), carrier: 'rtc', readDeadlineEpochMs: Date.now });
        const currentWaiting = currentHandle.wait();
        fixture.owner.endSession(fixture.session);
        expect(currentHandle.lifecycle().state).toBe('submitted');
        fixture.owner.endSession(replacement);
        expect((await currentWaiting).lifecycle.state).toBe('unobservable');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('runs an epoch\'s close listeners while it is still open, so what they settle lands before the fence', () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const fixture = createObservation();
        const handle = fixture.registry.open({ message: createMessage('closing'), carrier: 'ws', readDeadlineEpochMs: Date.now });
        const epoch = fixture.feed.open(fixture.owner.observers, { relaySettlement: () => {} });
        epoch.onClose(() =>
            epoch.settlements.ws({
                kind: 'cancelled',
                msgId: handle.msgId,
                carrier: 'ws',
                atMs: 0,
                traceId: 'trace-browser-delivery-observation'
            })
        );

        fixture.feed.close();

        expect(handle.lifecycle().state).toBe('cancelled');
        expect(epoch.isOpen()).toBe(false);
    });

    it('ends the session after its end listeners ran, even when one of them throws', () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = createObservation();
        const handle = fixture.registry.open({ message: createMessage('ending'), carrier: 'ws', readDeadlineEpochMs: Date.now });
        const statesAtEnd: string[] = [];
        fixture.owner.onSessionEnd(() => {
            throw new Error('A session-end listener failed.');
        });
        fixture.owner.onSessionEnd(() => statesAtEnd.push(handle.lifecycle().state));

        fixture.owner.endSession(fixture.session);
        fixture.owner.endSession(fixture.session);

        expect(statesAtEnd).toEqual(['submitted']);
        expect(handle.lifecycle().state).toBe('unobservable');
    });
});

interface DeliveryObservationFixture {
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly feed: BrowserDeliverySettlements;
    readonly owner: BrowserSessionDeliveries;
    readonly session: AuthSession;
}

function createObservation(): DeliveryObservationFixture {
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const middleware = createDefaultApiMiddlewareTestDouble();
    const feed = new BrowserDeliverySettlements();
    const owner = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => middleware,
        readRtcCaptureReceipt: () => undefined
    }, () => middleware.session);
    owner.beginSession(middleware.session);
    return { registry, feed, owner, session: middleware.session };
}

function createMessage(msgId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: 0, senderId: 'self', traceId: 'trace-browser-delivery-observation' },
        route: { topicId: 'app.event', contextId: 'all', resourceId: msgId },
        payload: { typeId: 'app.event', contentType: 'application/json', resource: 'true' },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        constraints: { expiresAtMs: 100 }
    };
}
