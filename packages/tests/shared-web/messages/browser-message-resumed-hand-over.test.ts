import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_ORDERED_TRACK_RATE_LIMITS } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';
import { createOrderedTrackRateAt } from '../default-ordered-track-rate.ts';
import {
    createResumedFixture,
    createRoomCommand,
    settleNotReadyThrice,
    toCompleteReceipt,
    toNotReady,
    toResumedOutcomes,
    TRACE_ID
} from './browser-message-resumed-hand-over-fixture.ts';

describe('an RTC send a reload resumed with a WS fallback (P4)', () => {
    it('hands the resumed leg to WS on its third not-ready attempt, re-admitting the stored envelope', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await settleNotReadyThrice(fixture);

        expect(fixture.handedOver).toEqual([fixture.envelope.id.msgId]);
        // The msgId, the frozen audience and the deadline the stored envelope carries travel to WS unchanged.
        expect(fixture.wsAdmissions).toEqual([{ entry: 'hand-over', message: fixture.envelope }]);
    });

    it('states the resumed send acknowledged in a diagnostic once WS confirms its recipient', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);
        await settleNotReadyThrice(fixture);

        fixture.settle(toCompleteReceipt(fixture.envelope.id.msgId, 'ws'));

        await vi.waitFor(() => expect(toResumedOutcomes(fixture)).toHaveLength(1));
        expect(toResumedOutcomes(fixture)).toEqual([
            expect.objectContaining({
                kind: 'resumed-send-outcome',
                msgId: fixture.envelope.id.msgId,
                state: 'acknowledged',
                traceId: TRACE_ID
            })
        ]);
    });

    it('leaves a send this page already observes to its own handle and watch', async () => {
        const fixture = createResumedFixture();
        const handle = fixture.deliveries.open({ message: fixture.envelope, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        await fixture.dispatch.watchResumedLegs(fixture.context);

        for (const attemptId of ['send-a', 'send-b', 'send-c']) {
            fixture.settle(toNotReady(fixture.envelope.id.msgId, attemptId));
        }
        fixture.settle(toCompleteReceipt(fixture.envelope.id.msgId, 'rtc'));

        expect(handle.lifecycle().state).toBe('acknowledged');
        expect(fixture.handedOver).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(toResumedOutcomes(fixture)).toEqual([]);
    });

    it('states the resumed send unobservable once the page releases every observation', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        fixture.deliveries.releaseAll();

        await vi.waitFor(() => expect(toResumedOutcomes(fixture)).toHaveLength(1));
        expect(toResumedOutcomes(fixture)).toEqual([
            expect.objectContaining({ msgId: fixture.envelope.id.msgId, state: 'unobservable' })
        ]);
        expect(fixture.wsAdmissions).toEqual([]);
    });

    it('watches a resumed send once when a later connect lists it again', async () => {
        const fixture = createResumedFixture();
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await fixture.dispatch.watchResumedLegs(fixture.context);
        await settleNotReadyThrice(fixture);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(fixture.deliveries.size()).toBe(1);
        expect(fixture.handedOver).toEqual([fixture.envelope.id.msgId]);
        expect(fixture.wsAdmissions).toHaveLength(1);
    });

    it('reports a read that fails and watches nothing', async () => {
        const failure = new Error('A stored row is invalid.');
        const fixture = createResumedFixture({ watchResumedFallbacks: async () => await Promise.reject(failure) });
        const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        await fixture.dispatch.watchResumedLegs(fixture.context);

        expect(reported).toHaveBeenCalledWith(expect.stringContaining('resumed RTC sends'), failure);
        expect(fixture.deliveries.size()).toBe(0);
        reported.mockRestore();
    });
});

describe('the page\'s bound on its room tracks and a resumed send', () => {
    it('hands over a resumed ordered room send while another track holds the one place, judging it nowhere', async () => {
        const orderedTrackRate = createOrderedTrackRateAt({ ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 });
        const nowMs = Date.now();
        expect(
            orderedTrackRate.charge({
                msgId: 'other-track',
                trackKey: 'rate:other',
                nowMs,
                roomTrack: { trackKey: 'other:a:0', expiresAtMs: undefined }
            }).right
        ).toBe('spent');
        const offers = vi.spyOn(orderedTrackRate, 'beginOffer');
        const charges = vi.spyOn(orderedTrackRate, 'charge');
        const envelope = toALFrozenMulticastMessage({ ...createRoomCommand(), ordering: { orderingKey: 'chat', seq: 1 } }, {
            recipientPeerIds: ['peer-1'],
            snapshotVersion: 4
        });
        const fixture = createResumedFixture({ envelope, orderedTrackRate });
        await fixture.dispatch.watchResumedLegs(fixture.context);

        await settleNotReadyThrice(fixture);

        expect(fixture.wsAdmissions).toEqual([{ entry: 'hand-over', message: envelope }]);
        expect(offers).not.toHaveBeenCalled();
        expect(charges).not.toHaveBeenCalled();
        expect(orderedTrackRate.readReport(Date.now()).roomTracksHeld).toBe(1);
    });
});
