import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { advanceUntil } from '../../shared/advance-until.ts';
import type { ConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    createFrame,
    createOrderedFrame,
    createRelayedFrames,
    createTrackFrame,
    openPageThatMissedTheReplacement,
    readResourceId,
    receiveLayout,
    REPLACING,
    settle
} from './rtc-frame-between-layouts-fixture.ts';

/** How long a stream first heard in its middle may wait for the numbers before it, and the steps that pass it. */
const GAP_WAIT_STEP_MS = 500;
const GAP_WAIT_STEPS = 30;

/**
 * The page lets several frames in together and awaits the WebCrypto check of each. Chromium ends such checks in the
 * order they began; no standard promises it.
 */
describe('two frames let in together, the check of the first ending last', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it.each([
        { stream: 'from its start', seqs: [1, 2] },
        { stream: 'first heard in its middle', seqs: [5, 6] }
    ])('reach the app in order and are confirmed only then, in an ordered stream $stream', async ({ seqs }) => {
        const { page, release } = await receiveWithFirstCheckLast(seqs.map((seq) => createOrderedFrame(seq, 'all-logical-recipients')));

        expect({ delivered: page.delivered, confirmed: readConfirmedMsgIds(page.readSent('b')) }).toEqual({ delivered: [], confirmed: [] });

        release();
        await advanceUntil(() => readConfirmedMsgIds(page.readSent('b')).length === 2, GAP_WAIT_STEP_MS, GAP_WAIT_STEPS);

        expect(readSeqs(page.delivered)).toEqual(seqs);
        const msgIds = page.delivered.map((message) => message.id.msgId);
        expect(readConfirmedMsgIds(page.readSent('b')).toSorted()).toEqual(msgIds.toSorted());
        const confirmedEarly = page.delivered.filter((message) => readConfirmedMsgIds(page.readSentBeforeDelivery(message)).includes(message.id.msgId));
        expect(confirmedEarly).toEqual([]);
    });

    it('leave the app the newer value alone, on a latest-wins track', async () => {
        const { page, release } = await receiveWithFirstCheckLast([createTrackFrame(1), createTrackFrame(2)]);
        release();
        await settle();

        expect(readSeqs(page.delivered)).toEqual([2]);
    });

    it('both reach the app, without an order', async () => {
        const { page, release } = await receiveWithFirstCheckLast([createFrame('first'), createFrame('second')]);
        release();
        await settle();

        expect(page.delivered.map(readResourceId)).toEqual(['second', 'first']);
    });
});

/** Both frames wait for the layout, which arrives; the second one's check has ended, the first one's ends at `release`. */
async function receiveWithFirstCheckLast(
    messages: readonly ALMessage[]
): Promise<Readonly<{ page: ConnectedRtcPage; release: () => void; }>> {
    const frames = await createRelayedFrames('b', messages);
    const page = await openPageThatMissedTheReplacement();
    frames.forEach((frame) => page.startReceive(frame, 'b'));
    await settle();
    const release = page.holdBackProof(frames[0]!);
    await receiveLayout(page, REPLACING);
    await settle();
    expect(frames.map((frame) => page.readAdmissionReasons(frame).includes('admitted'))).toEqual([false, true]);
    return { page, release };
}

function readSeqs(messages: readonly ALMessage[]): readonly (number | undefined)[] {
    return messages.map((message) => message.ordering?.seq);
}

function readConfirmedMsgIds(sent: readonly ALMessage[]): readonly string[] {
    return sent.flatMap((message) => {
        const control = parseALControlMessage(message);
        return control?.type === 'ack' ? [control.payload.ackedMsgId] : [];
    });
}
