import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RtcOutboundSubmission } from '@shared/multicast/rtc-outbound-submission.ts';

import { observeFullChannels } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-full-channels.ts';

const NOW_MS = 50_000;
const METHOD = 'submitConfirmationFrame';

describe('a channel that is full for the joined confirmations of edge delivery', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
    });
    afterEach(() => {
        Reflect.deleteProperty(RtcOutboundSubmission.prototype, METHOD);
        vi.useRealTimers();
    });

    it('is noted once for the frame, and a closed channel or a frame it took is not', async () => {
        const answers = ['not-ready', 'not-ready', 'sent'].map((status) => ({ status, submissionAttempted: false }));
        const answered = [...answers];
        // The branch's own product has no such method.
        Reflect.set(RtcOutboundSubmission.prototype, METHOD, async () => answers.shift());
        const noted = observeFullChannels(undefined);
        const submit = Reflect.get(RtcOutboundSubmission.prototype, METHOD) as (hop: object, frame: object) => Promise<object>;
        const toHop = (readyState: string) => ({ peerId: 'b', channel: { readHealth: () => ({ readyState, bufferedAmount: 70_000 }) } });
        const results = [];
        for (const readyState of ['open', 'closed', 'open']) {
            results.push(await submit(toHop(readyState), { type: 'edge-confirmations' }));
        }

        expect(results).toEqual(answered);
        expect(noted).toEqual([{
            atMs: NOW_MS,
            msgId: 'joined',
            typeId: 'al.edge.confirmation',
            toSessionId: 'b',
            unsentBytes: 70_000
        }]);
    });
});
