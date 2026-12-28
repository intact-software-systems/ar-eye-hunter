import { expect, it } from 'vitest';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain, type Terrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('flies from the current view without moving, steering or toggling the avatar camera', () => {
    const play = new SoloPlay(createWorld('home'));
    const start = play.advance(.04, idleInput);
    const avatar = play.walkingView();
    const flight = play.advance(.05, { ...idleInput, move: 1, lift: 1, lookX: .2, lookY: .1, camera: true }, 'Fly');
    expect(flight.camera.y).toBeGreaterThan(start.camera.y);
    expect(flight.camera.z).toBeLessThan(start.camera.z);
    expect(flight.camera.yaw).toBeCloseTo(start.camera.yaw - .2);
    expect(flight.camera.pitch).toBeCloseTo(start.camera.pitch - .1);
    expect(flight.prompt).toBe('');
    expect(play.walkingView()).toEqual(avatar);
    expect(play.advance(.04, idleInput).camera).toEqual(start.camera);
    expect(play.advance(.04, idleInput, 'Fly').camera).toEqual(start.camera);
});
it('limits diagonal flight speed and caps a long frame after a hidden tab', () => {
    const play = new SoloPlay(createWorld('home'));
    const start = play.advance(.04, idleInput).camera;
    const end = play.advance(8, { ...idleInput, move: 1, strafe: 1, lift: 1 }, 'Fly').camera;
    expect(Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z)).toBeCloseTo(1);
});
it('dives through water, stays above the seabed and rises over the bank', () => {
    const edits: Record<string, 'Water'> = {};
    for (let x = -3; x < 4; x++) {
        for (let y = -4; y < 0; y++) {
            for (let z = 6; z < 9; z++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    const terrain: Terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const play = new SoloPlay({ ...createWorld('island'), terrain });
    const forward = { ...idleInput, move: 1 };
    play.advance(.1, forward, 'Fly');
    play.advance(.1, forward, 'Fly');
    for (let i = 0; i < 8; i++) {
        play.advance(.1, { ...idleInput, lift: -1 }, 'Fly');
    }
    const dive = play.advance(.02, idleInput, 'Fly');
    expect(dive.camera.y).toBeGreaterThan(-4);
    expect(dive.camera.y).toBeLessThan(-3);
    expect(dive.depth).toBeGreaterThan(3);
    for (let i = 0; i < 4; i++) {
        play.advance(.1, forward, 'Fly');
    }
    const bank = play.advance(.02, idleInput, 'Fly');
    expect(bank.camera.y).toBeGreaterThan(0);
    expect(bank.depth).toBe(0);
});
it('stays within the landscape and above dry ground', () => {
    const terrain = createTerrain('Blank world', 256, 2);
    const play = new SoloPlay({ ...createWorld('flat'), terrain });
    for (let i = 0; i < 220; i++) {
        play.advance(.1, { ...idleInput, strafe: -1, lift: -1 }, 'Fly');
    }
    const { camera } = play.advance(.02, idleInput, 'Fly');
    expect(camera.x).toBeGreaterThan(-128);
    expect(camera.x).toBeLessThan(-127);
    expect(camera.y).toBeGreaterThan(0);
});

it('reports real depth below a raised pond surface instead of global elevation', () => {
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '0,0,8': 'Water', '0,1,8': 'Water', '0,2,8': 'Water' } as const };
    const play = new SoloPlay({ ...createWorld('raised'), terrain });
    play.advance(.1, { ...idleInput, move: 1 }, 'Fly');
    const frame = play.advance(.1, { ...idleInput, move: 1 }, 'Fly');

    expect(frame.depth).toBeCloseTo(3 - frame.camera.y);
});

it('distinguishes the avatar heading from the chase camera only when it turns away', () => {
    const play = new SoloPlay(createWorld('home'));
    const direct = play.advance(.05, idleInput).camera;
    expect(direct).not.toHaveProperty('heading');
    const chase = play.advance(.05, { ...idleInput, camera: true }).camera;
    expect(chase.yaw).not.toBe(direct.yaw);
    expect(chase.heading).toBe(direct.yaw);
});
