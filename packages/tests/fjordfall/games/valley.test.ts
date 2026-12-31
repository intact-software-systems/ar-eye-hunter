import { expect, it } from 'vitest';

import { tideGate } from '../../../../apps/fjordfall/src/games/tide-gate.ts';
import { valleyTrail } from '../../../../apps/fjordfall/src/home/trails/valley-trail.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { gateLift } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

for (const carry of [false, true]) {
    it(carry ? 'needs the key before unlocking the valley' : 'operates the valley gears directly', async () => {
        const drawing = extrude([' 22 ', '2  2', ' 22 ', ' 2  ', ' 22 '], 3);
        const world = valleyTrail('old', drawing, carry);
        expect(validateWorld(world)).toEqual([]);
        const play = new SoloPlay(world);
        function visit(x: number, z: number) {
            play.restoreWalk({ x, z, yaw: -Math.PI / 2, pitch: -.25, thirdPerson: false });
            play.advance(1 / 60, idleInput);
            return play.advance(1 / 60, { ...idleInput, interact: true });
        }
        const gate = tideGate(world)!;
        if (carry) {
            expect(gate.action(play, visit(5, 3))).not.toBe('Keep open');
            play.restoreWalk({ x: 0, z: 4, yaw: 0, pitch: 0, thirdPerson: false });
            expect(play.advance(1 / 60, idleInput).sounds).toContain('Chime');
        }
        const frame = visit(5, 3);
        expect(gate.action(play, frame)).toBe('Keep open');
        expect(frame.poses.find((p) => p.id === 'gear')?.animations).toHaveLength(1);
        const kept = gate.changeHeight(true)!;
        const saved = (await readWorldFile(new File([JSON.stringify(kept)], 'valley.json'), 'copy')).right!;
        const revisit = new SoloPlay(saved);
        if (carry) {
            revisit.restoreWalk({ x: 0, z: 4, yaw: 0, pitch: 0, thirdPerson: false });
            revisit.advance(1 / 60, idleInput);
        }
        revisit.restoreWalk({ x: 5, z: 3, yaw: -Math.PI / 2, pitch: -.25, thirdPerson: false });
        for (const interact of [false, true]) {
            const again = revisit.advance(1 / 60, { ...idleInput, interact });
            expect(again.poses.find((p) => p.id === 'tide-gate')?.y).toBeCloseTo(gateLift);
        }
        expect(tideGate(saved)!.changeHeight(false)).toEqual({ ...world, id: 'copy' });
    });
}

it('opens the shortcut with hands still full on the walk from spawn', () => {
    const world = valleyTrail('trail', undefined, true);
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let n = 0; n < 230; n++) {
        const forward = play.walkingView()!.z > 3;
        frame = play.advance(1 / 60, { ...idleInput, move: forward ? 1 : 0, strafe: forward ? 0 : 1 });
        if (tideGate(world)!.action(play, frame) === 'Keep open') {
            break;
        }
    }
    expect(frame.prompt).toBe('Drop Valley key');
    expect(tideGate(world)!.action(play, frame)).toBe('Keep open');
});

it('leaves clearance for a full-width key and switch', () => {
    const source = extrude(['2'.repeat(64)], 16);
    for (const carry of [false, true]) {
        expect(validateWorld(valleyTrail('valley', source, carry))).toEqual([]);
    }
});
