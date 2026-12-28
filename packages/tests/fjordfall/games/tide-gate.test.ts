import { expect, it } from 'vitest';

import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { tideGate } from '../../../../apps/fjordfall/src/games/tide-gate.ts';
import { gateLift } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { createWorld, replaceObject, type FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('blocks the east channel until a drawing lifts the tide gate', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 5, z: 3, yaw: -Math.PI / 2, pitch: 0, thirdPerson: false });
    for (let i = 0; i < 100; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.walkingView()!.x).toBeLessThan(9);
});

it.each([
    { x: 5, z: 3, yaw: -Math.PI / 2, aspect: 390 / 844 },
    { x: 5, z: 5, yaw: -.816, aspect: 844 / 390 },
    { x: 6.25, z: 4.1, yaw: -.816, aspect: 844 / 390 }
])('offers a reachable switch below the arrow from $x, $z', ({ x, z, yaw, aspect }) => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    function approachGate(scene: FjordWorld) {
        const play = new SoloPlay(scene);
        play.restoreWalk({ x, z, yaw, pitch: -.25, thirdPerson: false });
        const frame = play.advance(1 / 60, { ...idleInput, aspect });
        return { frame, action: tideGate(scene)!.action(play, frame) };
    }
    expect(approachGate(world).action).toBe('Make a switch');
    const wired = tideGate(world)!.connect(world.objects.find((item) => item.id === 'court-gate')!)!;
    const { frame } = approachGate(wired);
    expect(frame.prompt).toBe('Interact with Tide switch');
    const device = placementBounds(wired.objects.at(-1)!, wired.terrain);
    const range = Math.hypot(x - device.x, z - device.z);
    const half = range * Math.tan(verticalFovDegrees * Math.PI / 360);
    expect(device.top - device.bottom).toBeLessThan(.8 * half);
    const near = range - Math.hypot(device.width, device.depth) / 2;
    const bottomAngle = Math.atan2(frame.camera.y - device.bottom, near) + frame.camera.pitch;
    // Leave the bottom fifth for landscape controls.
    expect(Math.tan(bottomAngle)).toBeLessThan(.6 * Math.tan(verticalFovDegrees * Math.PI / 360));
    expect(device.top).toBeLessThan(frame.camera.y);
});

it('mounts only the miniature when the original drawing is still on paper', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const drawing = world.objects.find((item) => item.id === 'court-gate')!;
    const wired = tideGate({ ...world, sketch: drawing.sketch })!.connect(drawing)!;
    const clean = tideGate(world)!.connect(drawing)!;
    expect(wired.objects.at(-1)).toEqual(clean.objects.at(-1));
});

function approach(world: FjordWorld) {
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 5, z: 3, yaw: -Math.PI / 2, pitch: -.25, thirdPerson: false });
    const puzzle = tideGate(world)!;
    return {
        puzzle,
        visit(interact = false) {
            const frame = play.advance(1 / 60, { ...idleInput, interact });
            return { frame, action: puzzle.action(play, frame) };
        }
    };
}

it('uses only the art for a switch, keeps the lift across import and resets only the puzzle', async () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const source = world.objects.find((item) => item.id === 'car')!;
    const empty = approach(world);
    expect(empty.visit().action).toBe('Make a switch');
    const connected = empty.puzzle.connect(source)!;
    expect(validateWorld(connected)).toEqual([]);
    const wired = approach(connected);
    const idle = wired.visit();
    expect(idle.frame.prompt).toBe('Interact with Tide switch');
    expect(idle.action).toBe('Tide gate help');
    expect(wired.visit(true).action).toBe('Keep open');
    const raised = wired.puzzle.changeHeight(true)!;
    const imported = (await readWorldFile(new File([JSON.stringify(raised)], 'gate.json'), 'copy')).right!;
    const reopened = approach(imported);
    expect(reopened.visit().action).toBe('Reset gate');
    const lit = reopened.visit(true).frame;
    expect(lit.poses.find((pose) => pose.id === 'tide-gate')?.y).toBeCloseTo(gateLift);
    const unrelated = { ...source, id: 'mine', x: -6, z: 6 };
    const edited = { ...imported, objects: [...imported.objects, unrelated] };
    const reset = tideGate(edited)!.changeHeight(false)!;
    expect(reset).toEqual({ ...connected, id: 'copy', objects: [...connected.objects, unrelated] });
    expect(approach(reset).visit(true).action).toBe('Keep open');
});

it('preserves a build under the lifted gate, a custom switch and a moved gate', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const connected = tideGate(world)!.connect(world.objects[0])!;
    const raised = tideGate(connected)!.changeHeight(true)!;
    const gate = raised.objects.find((item) => item.id === 'tide-gate')!;
    const build = { ...gate, id: 'mine', height: 0 };
    const occupied = { ...raised, objects: [...raised.objects, build] };
    expect(validateWorld(occupied)).toEqual([]);
    expect(validateWorld(tideGate(occupied)!.changeHeight(false)!)).toContain('Objects cannot overlap.');
    expect(tideGate(replaceObject(world, { ...gate, x: 11 }))).toBeUndefined();
    const changed = replaceObject(raised, { ...raised.objects.at(-1)!, rules: [] });
    expect(tideGate(changed)!.changeHeight(false)!.objects.at(-1)).toEqual(changed.objects.at(-1));
});

it('keeps an additional player rule on the switch without lifting an already raised gate', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const connected = tideGate(world)!.connect(world.objects[0])!;
    const device = connected.objects.at(-1)!;
    const extra = {
        id: 'ring',
        trigger: 'Interact',
        actions: [{ kind: 'Play sound', target: device.id, sound: 'Chime' }]
    } as const;
    const edited = replaceObject(connected, { ...device, rules: [...device.rules, extra] });
    const kept = tideGate(edited)!.changeHeight(true)!;
    expect(kept.objects.at(-1)!.rules.at(-1)).toEqual(extra);
    const { frame } = approach(kept).visit(true);
    expect(frame.sounds).toContain('Chime');
    expect(frame.poses.find((pose) => pose.id === 'tide-gate')?.y).toBeCloseTo(gateLift);
    expect(tideGate(kept)!.changeHeight(false)).toEqual(edited);
});
