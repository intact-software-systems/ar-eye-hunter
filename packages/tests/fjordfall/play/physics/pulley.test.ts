import { expect, it } from 'vitest';
import { instantiate } from '../../../../../apps/fjordfall/src/games/templates.ts';
import { tideGate } from '../../../../../apps/fjordfall/src/games/tide-gate.ts';
import { gateLift } from '../../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { createWorld, type FjordWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const island = instantiate(createWorld('harbour'), 'Sandbox');
const wired = tideGate(island)!.connect(island.objects.find((item) => item.id === 'car')!)!;

function rig(world: FjordWorld = wired) {
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 5, z: 3, yaw: -Math.PI / 2, pitch: -.25, thirdPerson: false });
    const tick = (interact = false) => play.advance(1 / 60, { ...idleInput, interact });
    function advance(frames: number) {
        for (let i = 1; i < frames; i++) {
            tick();
        }
        return tick();
    }
    expect(tick().prompt).toBe('Interact with Tide switch');
    expect(play.pulley.control?.action).toBe('Thread rope');
    play.pulley.use('Thread rope');
    return { play, advance, tick };
}

it('takes up slack before lifting the real gate to its stop and lowering it again', () => {
    const original = structuredClone(wired);
    const { play, advance, tick } = rig();
    const { pulley } = play;
    expect(pulley.control?.status).toBe('Slack');
    expect(tick(true).poses.find((p) => p.id === 'tide-gate')?.y).toBe(0);
    pulley.use('Pull rope');
    expect(pulley.control?.status).toBe('Taut');
    pulley.use('Raise gate');
    const partway = advance(25).poses.find((p) => p.id === 'tide-gate')!.y;
    expect(partway).toBeGreaterThan(0);
    expect(partway).toBeLessThan(gateLift);
    const raised = advance(150);
    expect(pulley.control?.status).toBe('Upper limit');
    expect(tideGate(wired)!.action(play, raised)).toBe('Keep open');
    pulley.use('Lower gate');
    expect(advance(175).poses.find((p) => p.id === 'tide-gate')?.y).toBe(0);
    expect(pulley.control?.status).toBe('Lower limit');
    pulley.use('Detach');
    expect(tideGate(wired)!.action(play, tick(true))).toBe('Keep open');
    expect(wired).toEqual(original);
});

it('stops under an overhang and releases the load on detach without moving the overhang', () => {
    const lintel = { ...wired.objects.find((item) => item.id === 'tide-gate')!, id: 'lintel', height: 3 };
    const { play, advance, tick } = rig({ ...wired, objects: [...wired.objects, lintel] });
    play.pulley.use('Pull rope');
    play.pulley.use('Raise gate');
    const poses = advance(150).poses;
    expect(play.pulley.control?.status).toBe('Blocked');
    expect(poses.find((p) => p.id === 'lintel')?.y).toBe(3);
    expect(poses.find((p) => p.id === 'tide-gate')!.y).toBeLessThan(3);
    play.pulley.use('Detach');
    expect(tick().poses.find((p) => p.id === 'tide-gate')?.y).toBe(0);
});

it('threads a custom switch and never drops a detached gate through a walker', () => {
    const source = wired.objects.find((item) => item.id === 'tide-switch')!;
    const target = wired.objects.find((item) => item.id === 'tide-gate')!;
    const control = { ...source, id: 'mine', rules: [{ id: 'link', trigger: 'Interact', actions: [{ kind: 'Open', target: 'other' }] }] } as const;
    const load = { ...target, id: 'other' };
    const { play, advance, tick } = rig({ ...createWorld('test'), objects: [control, load] });
    play.pulley.use('Pull rope');
    play.pulley.use('Raise gate');
    advance(150);
    const under = { x: load.x, z: load.z, yaw: 0, pitch: 0, thirdPerson: false };
    play.restoreWalk(under);
    expect(play.walkingView()).toMatchObject(under);
    play.pulley.use('Detach');
    expect(tick().poses.find((p) => p.id === 'other')!.y).toBeGreaterThanOrEqual(1.8 - 1e-8);
    play.restoreWalk({ ...under, x: 4 });
    expect(tick().poses.find((p) => p.id === 'other')?.y).toBe(0);
});

it.each([844 / 390, 320 / 568])('frames the load, both rope ends and the overhead wheel at aspect %s until I move or detach', (aspect) => {
    const { play } = rig();
    const before = play.walkingView()!;
    const view = () => play.advance(1 / 60, { ...idleInput, aspect });
    const { camera, poses } = view();
    const source = poses.find((p) => p.pulley)!;
    const gate = poses.find((p) => p.id === 'tide-gate')!;
    const rigging = source.pulley!;
    const planes = frustum({ ...camera, aspect });
    for (const { x, y, z } of [source, gate, { ...gate, y: source.y + rigging.top + gateLift + .6 }]) {
        expect(planes.every((plane) => plane({ x: x - camera.x, y: y - camera.y, z: z - camera.z }) > .1)).toBe(true);
    }
    play.pulley.use('Detach');
    expect(view().camera).toMatchObject({ x: before.x, z: before.z, pitch: before.pitch, yaw: before.yaw });
    play.pulley.use('Thread rope');
    const moved = play.advance(1 / 60, { ...idleInput, aspect, move: -1 });
    expect(moved.camera.x).toBe(play.walkingView()!.x);
    expect(view().camera.x).toBe(moved.camera.x);
});
