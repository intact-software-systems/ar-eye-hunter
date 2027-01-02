import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALNewestLiveValues } from '@shared/alm/inbound/live-value/al-newest-live-values.ts';

import { createInboundTestMessage } from '../../inbound-runtime-test-fixture.ts';

const MAX_STREAMS = 4_096;

function createValue(stream: string, ts: number): ALMessage {
    const message = createInboundTestMessage({ msgId: `${stream}-${ts}`, durability: 'volatile', supersedenceKey: stream });
    return { ...message, id: { ...message.id, ts }, audit: undefined };
}

describe('the newest live value a page remembers of each stream', () => {
    it('is that of the 4,096 streams it heard last', () => {
        const newest = new ALNewestLiveValues(60_000);
        const readStatus = (stream: string) => newest.observe(createValue(stream, 1), 0).status;
        for (let stream = 0; stream < MAX_STREAMS; stream += 1) {
            newest.accept(createValue(`${stream}`, 2), 0);
        }

        newest.accept(createValue('0', 3), 0);
        newest.accept(createValue('one more', 2), 0);

        expect(['0', '1', '2', 'one more'].map(readStatus)).toEqual(['superseded', 'current', 'superseded', 'superseded']);
    });

    it('is forgotten after the time a store keeps it', () => {
        const newest = new ALNewestLiveValues(60_000);
        newest.accept(createValue('pose', 2), 0);

        expect([59_999, 60_000].map((nowMs) => newest.observe(createValue('pose', 1), nowMs).status)).toEqual(['superseded', 'current']);
    });
});
