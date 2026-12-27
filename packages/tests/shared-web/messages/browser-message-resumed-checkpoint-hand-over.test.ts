import { toALFrozenMulticastMessage, toALMissingRecipientsMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { describe, expect, it, vi } from 'vitest';
import {
    checkpointOutboundTestSendsBeforeReload,
    createOutboundTestSession,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership
} from '../../shared/alm/session-outbound-test-runtime.ts';
import {
    createResumedFixture,
    createRoomCommand,
    settleNotReadyThrice,
    toCompleteReceipt,
    toResumedOutcomes
} from './browser-message-resumed-hand-over-fixture.ts';

describe('a checkpointed RTC send a reload resumed with a WS fallback (P4)', () => {
    it('hands the restored leg to WS and states it acknowledged once WS confirms its recipient', async () => {
        const session = createOutboundTestSession();
        // A resource id starting with `checkpoint` routes the send to the session runtime's checkpoint lane.
        const envelope = toALFrozenMulticastMessage(createRoomCommand(`checkpoint-${crypto.randomUUID()}-receipted`), {
            recipientPeerIds: ['peer-1'],
            snapshotVersion: 4
        });
        await checkpointOutboundTestSendsBeforeReload(session, [envelope], 'ws');
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true), {
            holdsResumedFallbacks: true
        });
        const fixture = createResumedFixture({
            envelope,
            watchResumedFallbacks: async (watch) => await reloaded.runtime.watchResumedFallbacks(watch),
            handOverOutbox: async (msgId) => await reloaded.runtime.handOver(msgId)
        });
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await settleNotReadyThrice(fixture);
        fixture.settle(toCompleteReceipt(envelope.id.msgId, 'ws'));

        expect(fixture.wsAdmissions).toEqual([{ entry: 'hand-over', message: envelope }]);
        await vi.waitFor(() => expect(toResumedOutcomes(fixture)).toHaveLength(1));
        expect(toResumedOutcomes(fixture)).toEqual([
            expect.objectContaining({ msgId: envelope.id.msgId, state: 'acknowledged' })
        ]);
        // The hand-over ended the restored row, so its RTC leg sends nothing more.
        const stored = await reloaded.checkpointStores.admissionStore.readStoredMessage(envelope.id.msgId);
        expect(stored?.ended).toBe(true);
    });

    // Each carrier's pair saves its changes on its own timer, an interval after its oldest unsaved one. A page that dies
    // after WS saved the copy it was handed and before RTC saved the end of its leg brings both back. A copy for fewer
    // recipients would then be refused, which is why a stored send is handed over whole.
    it.each([
        { named: 'the whole room', confirmed: [], states: [] },
        { named: 'the missing recipient alone', confirmed: ['peer-1'], states: ['failed'] }
    ])('states $states for a restored leg whose copy for $named WS had saved before the page died', async ({ confirmed, states }) => {
        const envelope = toALFrozenMulticastMessage(createRoomCommand(`checkpoint-${crypto.randomUUID()}-receipted`), {
            recipientPeerIds: ['peer-1', 'peer-2'],
            snapshotVersion: 4
        });
        const [rtcSession, wsSession] = [createOutboundTestSession(), createOutboundTestSession()];
        await checkpointOutboundTestSendsBeforeReload(rtcSession, [envelope], 'ws');
        await checkpointOutboundTestSendsBeforeReload(wsSession, [toALMissingRecipientsMessage(envelope, confirmed)], null);
        const rtc = createSessionOutboundTestRuntime(rtcSession, createTestDurableWorkOwnership(true), { holdsResumedFallbacks: true });
        const ws = createSessionOutboundTestRuntime(wsSession, createTestDurableWorkOwnership(true));
        const fixture = createResumedFixture({
            envelope,
            watchResumedFallbacks: async (watch) => await rtc.runtime.watchResumedFallbacks(watch),
            handOverOutbox: async (msgId) => await rtc.runtime.handOver(msgId),
            admitHandedOver: async (message) => await ws.runtime.enqueueIfAbsent(message)
        });
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await settleNotReadyThrice(fixture);
        await vi.waitFor(async () => expect((await rtc.checkpointStores.admissionStore.readStoredMessage(envelope.id.msgId))?.ended).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(toResumedOutcomes(fixture).map((outcome) => 'state' in outcome ? outcome.state : undefined)).toEqual(states);
        // The copy WS had saved goes out all the same.
        await vi.waitFor(() => expect(ws.sent).toContain(envelope.route.resourceId));
    });
});
