import { expect, it } from 'vitest';

import type { RemotePlayer } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { findPredictedPlayerHit } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-shot-aim.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

it('names the position a page checked its shot against, by which the director finds that place again', () => {
    const remotePlayers = new Map<string, RemotePlayer>([
        ['behind', { pose: { ...createPlayerPoseFixture('behind', 12, 0), position: [0, 1.72, 20] }, lastSeenMonotonicMs: 0 }],
        ['hit', { pose: { ...createPlayerPoseFixture('hit', 34, 0), position: [0, 1.72, 9] }, lastSeenMonotonicMs: 0 }]
    ]);
    expect(findPredictedPlayerHit({
        remotePlayers,
        localSessionId: 'shooter',
        origin: [0, 1.72, 0],
        direction: [0, 0, 1],
        range: 40,
        nowEpochMs: 0
    })).toMatchObject({ targetSessionId: 'hit', targetSeq: 34 });
});
