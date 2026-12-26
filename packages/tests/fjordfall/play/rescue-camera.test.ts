import { expect, it } from 'vitest';

import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { firstPersonRadius } from '../../../../apps/fjordfall/src/scene/camera/camera-fit.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(['Walk', 'Crawl', 'Drive'] as const)('keeps the %s ride in chase view from pickup through the bridge celebration', (power) => {
    const world = createWorld('bank');
    const source = { ...createObject(world, 'car', { x: 0, z: 0 }), sketch: starter(starterPatterns.Car) };
    const adventure = createAdventure({ world, source, power, adventure: 'Rescue' });
    const play = new SoloPlay(adventure.right!);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    const start = frame.poses.find((pose) => pose.id === 'ride')!;
    expect(Math.abs(frame.camera.x - start.x)).toBeGreaterThan(.4);
    let closest = Infinity;
    for (let i = 0; i < 720; i++) {
        const ride = frame.poses.find((p) => p.id === 'ride')!;
        closest = Math.min(closest, frame.camera.z - ride.z);
        frame = play.advance(1 / 60, { ...idleInput, aspect: 390 / 844, move: frame.game?.result ? 0 : 1 });
    }
    expect(frame.game?.result).toBe('solo won');
    expect(closest).toBeGreaterThan(firstPersonRadius);
});
