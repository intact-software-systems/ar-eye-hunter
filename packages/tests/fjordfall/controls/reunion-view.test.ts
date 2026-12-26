import { expect, it } from 'vitest';

import { createReunionView } from '../../../../apps/fjordfall/src/controls/session/rendering/create-reunion-view.ts';
import { openAdventure } from '../../../../apps/fjordfall/src/games/outcomes/open-adventure.ts';
import {
    idleInput,
    SoloPlay,
    type PlayInput
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const forward = { ...idleInput, aspect: 390 / 844, move: 1 };

function finishVillage() {
    const world = openAdventure(createWorld('test'), 'The Floating Village');
    const play = new SoloPlay(world);
    const reunion = createReunionView(world)!;
    function advance(input: PlayInput) {
        const frame = play.advance(1 / 60, reunion.sample(input, false));
        const shot = reunion.present(frame, input.aspect);
        return { frame, shot };
    }
    for (let i = 0; i < 310; i++) {
        const { frame, shot } = advance(forward);
        if (shot?.frame) {
            return { advance, frame, dismiss: shot.dismiss };
        }
    }
    throw Error('Did not reach the reunion');
}

it('keeps ticking for four seconds without walking behind the reunion', () => {
    const { advance, frame } = finishVillage();
    let result;
    for (let i = 0; i < 240; i++) {
        result = advance(forward);
    }
    expect(result?.frame.tick).toBe(frame.tick + 240);
    expect(result?.frame.camera.z).toBeCloseTo(frame.camera.z);
    expect(result?.shot?.frame).toBeDefined();
});

it('accepts a fresh look while forward is still held', () => {
    const { advance, frame } = finishVillage();
    const result = advance({ ...forward, lookX: .1 });
    expect(result.shot?.frame).toBeUndefined();
    expect(result.frame.camera.yaw).not.toBe(frame.camera.yaw);
});

it('lets Back to play restore held movement', () => {
    const { advance, frame, dismiss } = finishVillage();
    dismiss();
    const result = advance(forward);
    expect(result.shot?.frame).toBeUndefined();
    expect(result.frame.camera.z).toBeLessThan(frame.camera.z);
});

it('keeps the view through neutral and resumes on the next forward press', () => {
    const { advance, frame } = finishVillage();
    expect(advance(idleInput).shot?.frame).toBeDefined();
    const result = advance(forward);
    expect(result.shot?.frame).toBeUndefined();
    expect(result.frame.camera.z).toBeLessThan(frame.camera.z);
});
