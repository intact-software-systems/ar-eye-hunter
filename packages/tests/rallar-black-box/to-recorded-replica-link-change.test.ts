import { expect, it } from 'vitest';

import { toRecordedReplicaLinkChange } from '../../../apps/rallar-black-box/scripts/to-recorded-replica-link-change.ts';

const change = { event: 'api-v1.replica-link', peerStreamId: 'stream-b', status: 'down', reason: 'heartbeat-timeout' };

it('records when a link went down and why, and nothing else of the line', () => {
    expect(toRecordedReplicaLinkChange(JSON.stringify({ ...change, secret: 'private' }), 5_000)).toEqual({
        recordedAtEpochMs: 5_000,
        peerStreamId: 'stream-b',
        status: 'down',
        reason: 'heartbeat-timeout'
    });
});

it('records that a link came up', () => {
    expect(toRecordedReplicaLinkChange(JSON.stringify({ ...change, status: 'up', reason: undefined }), 5_000)).toEqual({
        recordedAtEpochMs: 5_000,
        peerStreamId: 'stream-b',
        status: 'up',
        reason: undefined
    });
});

it.each([
    ['another event', JSON.stringify({ ...change, event: 'api-v1.replica-links' })],
    ['a line that is cut off', '{"event":"api-v1.replica-link"'],
    ['a status that is not one', JSON.stringify({ ...change, status: 'unknown' })],
    ['a reason that is free text', JSON.stringify({ ...change, reason: 'Private failure text' })],
    ['a peer that is no identity', JSON.stringify({ ...change, peerStreamId: 'not an identity' })]
])('ignores %s', (_, line) => {
    expect(toRecordedReplicaLinkChange(line, 5_000)).toBeUndefined();
});
