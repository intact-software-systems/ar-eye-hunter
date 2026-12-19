import { expect, it } from 'vitest';
import { secretIslands } from '../../../apps/fjordfall/src/home/secret-islands.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

it('enters a repaired whale on foot and can leave from the cabin', () => {
    const world = secretIslands('islands');
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(JSON.parse(JSON.stringify(world)));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 160 && frame.camera.x > -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.x).toBeLessThan(-5);
    for (let i = 0; i < 190 && frame.camera.x < -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.x).toBeGreaterThan(-5);
});
it('sails the whale past its berth', () => {
    const play = new SoloPlay(secretIslands('islands'));
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 180; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: i === 12 });
    }
    expect(frame.camera.z).toBeLessThan(0);
    expect(play.walkingView()).toBeUndefined();
    play.advance(1 / 60, { ...idleInput, interact: true });
    expect(play.walkingView()?.z).toBeLessThan(0);
});
it('fits the incoming engine under the roof beside both return signs', () => {
    const world = secretIslands('repair', secretIslands('test').objects[0].sketch);
    expect(validateWorld(world)).toEqual([]);
    const poses = new SoloPlay(world).advance(0, idleInput).poses;
    for (const pose of poses) {
        expect(pose.y).toBeLessThan(4);
    }
});
it('warns before a marked gravity walk, flips only after opt-in and resets on exit', () => {
    const play = new SoloPlay(secretIslands('garden'));
    play.restoreWalk({ x: 6.5, z: 6, yaw: 0, pitch: 0, thirdPerson: false });
    const waiting = play.advance(1 / 30, idleInput);
    expect(waiting.message).toMatch(/flip/i);
    play.advance(1 / 60, { ...idleInput, interact: true });
    let frame = waiting;
    for (let i = 0; i < 50; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.roll).toBe(Math.PI);
    expect(frame.camera.y).toBeGreaterThan(2);
    for (let i = 0; i < 190; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(-5);
    expect(frame.camera.roll).toBeUndefined();
});

it('keeps third person upright on the lit path', () => {
    const play = new SoloPlay(secretIslands('garden'));
    play.restoreWalk({ x: 6.5, z: 6, yaw: 0, pitch: 0, thirdPerson: true });
    play.advance(1 / 60, { ...idleInput, interact: true });
    for (let i = 0; i < 130; i++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        expect(frame.camera.roll).toBeUndefined();
    }
    expect(play.walkingView()?.z).toBeLessThan(0);
});

it.each(['Spring', 'Winter'] as const)('walks the garden bridges to a workshop and back in %s', (season) => {
    const islands = secretIslands('islands');
    const world = { ...islands, terrain: { ...islands.terrain, season } };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 6.5, z: 6, yaw: 0, pitch: 0, thirdPerson: false });
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 720 && frame.camera.z > -36; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(-35);
    expect(world.terrain.edits['6,4,-37']).toBe('Rock');
    for (let i = 0; i < 720 && frame.camera.z < 6; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(frame.camera.z).toBeGreaterThan(5);
});

it('sends only the chosen sign around three stops and comes home', () => {
    const original = secretIslands('private');
    const sign = { ...original.objects[0], name: 'private-name' };
    const world = secretIslands('guest', undefined, { sketch: sign.sketch, via: 'Garden' });
    expect(validateWorld(world)).toEqual([]);
    expect(JSON.stringify(world)).not.toContain('private');
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 3, z: 13, yaw: 0, pitch: 0, thirdPerson: false });
    for (const goal of [-6.5, -35.5, 9.5]) {
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < 185 && Math.abs(frame.camera.z - goal) > 1; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        expect(frame.camera.y).toBeLessThan(2);
        expect(Math.abs(frame.camera.z - goal)).toBeLessThan(1);
    }
});
it.each([1, 64])('returns from the pines with a %i cell sign', (size) => {
    const grid = new Array<number>(4096).fill(0);
    grid[0] = 1;
    grid[size * size - 1] = 2;
    const sketch = { ...secretIslands('default').objects[0].sketch, grid, depth: Math.min(10, size) };
    const world = secretIslands('guest', undefined, { sketch, via: 'Pines' });
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 3, z: 14, yaw: 0, pitch: 0, thirdPerson: false });
    for (const goal of [-15.5, -35.5, 9.5]) {
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < 180 && Math.abs(frame.camera.z - goal) > 1; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        expect(frame.camera.y).toBeLessThan(2);
        expect(Math.abs(frame.camera.z - goal)).toBeLessThan(1);
    }
});

it.each(['ship', 'shore'])('leaves a full width engine for the %s without waiting', (destination) => {
    const grid = Array<number>(4096).fill(3);
    const world = secretIslands('guest', { ...secretIslands('sample').objects[0].sketch, grid });
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 130 && frame.camera.x > -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.y).toBeLessThan(2);
    expect(frame.camera.x).toBeCloseTo(-8, 1);
    for (let i = 0; i < 185 && frame.camera.x < -5; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, strafe: destination === 'shore' && frame.camera.x < -6 ? 1 : 0 });
    }
    expect(frame.camera.z).toBeCloseTo(destination === 'shore' ? 9.5 : 7, 1);
});

it.each(['wheel', 'mural'])('offers both driving and a direct way into the %s cabin and back to land', (drawing) => {
    const mural = { ...secretIslands('sample').objects[0].sketch, grid: Array<number>(4096).fill(3) };
    const islands = secretIslands('voyage', drawing === 'mural' ? mural : undefined);
    const play = new SoloPlay(islands);
    const outside = play.advance(.05, idleInput);
    expect(outside.prompt).toMatch(/^Drive Whale/);
    const dock = play.whaleCabin;
    expect(dock?.place).toBe('dock');
    dock?.use();
    const cabin = play.advance(1 / 60, idleInput);
    expect(cabin.camera.x).toBeCloseTo(-8, 1);
    const centre = cabin.camera.x - (cabin.camera.z + .5) * Math.tan(cabin.camera.yaw);
    expect(centre).toBeCloseTo(-7, 1);
    expect(play.whaleCabin?.place).toBe('cabin');
    play.whaleCabin?.use();
    const ashore = play.advance(1 / 60, idleInput);
    expect(ashore.camera.z).toBeCloseTo(9.5);
    expect(ashore.camera.y).toBeGreaterThan(1);
});

it('ignores unrelated boats with a matching id and leaves their ordinary interaction intact', () => {
    const islands = secretIslands('custom');
    const play = new SoloPlay({ ...islands, objects: islands.objects.filter((item) => item.id !== 'helm') });
    expect(play.advance(.05, idleInput).prompt).toMatch(/^Drive/);
    expect(play.whaleCabin).toBeUndefined();
});

it.each(['heart', 'exit', 'helm', 'dock'])('does not advertise the cabin route after moving %s away', (id) => {
    const islands = secretIslands('custom');
    const objects = islands.objects.map((item) => item.id === id ? { ...item, x: 25 } : item);
    const play = new SoloPlay({ ...islands, objects });
    expect(play.advance(.05, idleInput).prompt).toMatch(/^Drive/);
    expect(play.whaleCabin).toBeUndefined();
});
