import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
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
});
