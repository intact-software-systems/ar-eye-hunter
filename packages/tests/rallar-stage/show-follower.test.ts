// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';

import { ShowFollower } from '../../../apps/rallar-stage/src/follow/show-follower.ts';
import { startShow, toNextShow } from '../../../apps/rallar-stage/src/show/show-state.ts';
import { STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';
import { FakeStageRallar, HOST } from './stage-fakes.ts';

it('keeps the line that came straight from the guest when a newer state of the host still has the one before', async () => {
    const rallar = new FakeStageRallar();
    rallar.guests = ['maja', 'jonas'];
    const follower = new ShowFollower({
        rallar: rallar.facade,
        roomRef: { ...STAGE_SCOPE, groupId: 'show-room' },
        principalId: 'jonas',
        changed: () => {}
    });
    onTestFinished(() => follower.stop());
    follower.start();
    await vi.waitFor(() => expect(follower.getState().connection.kind).toBe('here'));

    const older = { order: 1, text: 'Hello!' };
    const newer = { order: 2, text: 'Is this on?' };
    const scene = { kind: 'guest', turnId: 2, principalId: 'maja', name: 'Maja', line: older } as const;
    const show = toNextShow(startShow('Friday quiz', 'a'.repeat(64)), { scene });
    rallar.tellEveryone(HOST, show);
    expect(follower.getState().show).toEqual(show);
    rallar.tellEveryone('maja', { turnId: 2, line: newer });
    const next = toNextShow(show, {});
    rallar.tellEveryone(HOST, next);

    expect(follower.getState().show).toEqual({ ...next, scene: { ...scene, line: newer } });
});
