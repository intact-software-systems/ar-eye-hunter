import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay, type PlayInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';

function voyage() {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const play = new SoloPlay(world);
    const sounds = new Set<string>();
    function travel(ticks: number, input: Partial<PlayInput>) {
        let frame = play.advance(0, idleInput);
        for (let count = 0; count < ticks; count++) {
            frame = play.advance(1 / 60, { ...idleInput, ...input });
            frame.sounds.forEach((sound) => sounds.add(sound));
        }
        return frame;
    }
    travel(534, { move: 1 });
    expect(play.walkingView()?.z).toBeCloseTo(-25.6);
    return { play, world, travel, sounds };
}

it('swims straight through the cove to the pearl court and returns to the harbour', () => {
    const { play, world, travel, sounds } = voyage();
    expect(swimmingWater(world.terrain!, { x: -1, z: -33 }, { height: 4, radius: 1.5 })).toBe(true);
    const court = travel(240, { move: 1 });
    expect(sounds).toContain('Bell');
    expect(play.explorerActivity?.swimming).toBe(true);
    expect(court.poses.find((pose) => pose.id === 'pearl-palace')?.y).toBeLessThanOrEqual(-4);
    expect(court.prompt).toBe('Interact with Royal pearl');
    const replay = travel(1, { interact: true });
    expect(replay.sounds).toContain('Bell');
    expect(replay.poses.find((pose) => pose.id === 'royal-pearl')?.lit).toBe(true);
    expect(replay.poses.find((pose) => pose.id === 'pearl-palace')?.lit).toBe(true);
    travel(710, { move: -1 });
    expect(play.walkingView()!.z).toBeGreaterThan(9);
});

it('frames the pearl, water and palace spire at the closest straight swim on a phone', () => {
    const { world, travel } = voyage();
    const aspect = 390 / 844;
    const { camera, prompt } = travel(230, { move: 1, aspect });
    expect(prompt).toBe('Interact with Royal pearl');
    const lens = new PerspectiveCamera(verticalFovDegrees, aspect, .025, 300);
    lens.position.set(camera.x, camera.y, camera.z);
    lens.rotation.set(camera.pitch, camera.yaw, 0, 'YXZ');
    lens.updateMatrixWorld();
    function bounds(id: string) {
        return placementBounds(world.objects.find((item) => item.id === id)!, world.terrain);
    }
    const pearl = bounds('royal-pearl');
    const edge = new Vector3(pearl.x + pearl.width / 2, pearl.top, pearl.z + pearl.depth / 2);
    expect.soft(edge.project(lens).x).toBeLessThan(.55);
    const palace = bounds('pearl-palace');
    const peak = new Vector3(palace.x, palace.top, palace.z + palace.depth / 2);
    expect.soft(peak.project(lens).y).toBeLessThan(.8);
    const ray = new Vector3(0, -.6, 0).unproject(lens).sub(lens.position);
    const water = lens.position.clone().addScaledVector(ray, -camera.y / ray.y);
    expect(swimmingWater(world.terrain!, water, { radius: .2, height: 1 })).toBe(true);
});

it('can swim back even after pushing sideways against the deep end of the dry stair', () => {
    const { play, travel } = voyage();
    travel(145, { move: 1 });
    travel(60, { strafe: 1 });
    expect(play.explorerActivity?.swimming).toBe(true);
    travel(160, { move: -1 });
    expect(play.walkingView()!.z).toBeGreaterThan(-27);
});

it('opens a dry gate and walks down to the pearl without ever entering water', () => {
    const { play, travel, sounds } = voyage();
    travel(30, { strafe: 1 });
    const gate = travel(28, { move: 1 });
    expect(gate.prompt).toContain('Dry stairs');
    travel(1, { interact: true });
    for (const direction of [1, -1]) {
        for (let i = 0; i < 38; i++) {
            travel(4, { move: direction });
            expect(play.explorerActivity?.swimming).toBe(false);
        }
        if (direction === 1) {
            expect(sounds).toContain('Bell');
            expect(play.walkingView()!.z).toBeLessThan(-36);
            expect(travel(0, {}).camera.y).toBeLessThan(-3);
        }
    }
    expect(travel(0, {}).camera.y).toBeCloseTo(1.6);
    expect(play.walkingView()!.z).toBeGreaterThan(-28);
    travel(24, { move: -1 });
    travel(30, { strafe: -1 });
    travel(540, { move: -1 });
    expect(play.walkingView()!.z).toBeGreaterThan(9);
});

it('pilots the editable boat to the palace, reverses to shore and exits', () => {
    const { play, travel, sounds } = voyage();
    travel(36, { strafe: -1 });
    travel(14, { move: 1 });
    expect(travel(1, { interact: true }).occupied).toBe('pearl-boat');
    const boat = travel(170, { move: 1 });
    expect(sounds).toContain('Bell');
    expect(boat.poses.find((pose) => pose.id === 'pearl-boat')?.z).toBeLessThan(-35);
    const back = travel(300, { move: -1 });
    expect(back.poses.find((pose) => pose.id === 'pearl-boat')?.z).toBeGreaterThan(-29);
    play.exitVehicle('pearl-boat');
    expect(play.walkingView()).toBeDefined();
    travel(620, { move: -1 });
    expect(play.walkingView()!.z).toBeGreaterThan(9);
});
