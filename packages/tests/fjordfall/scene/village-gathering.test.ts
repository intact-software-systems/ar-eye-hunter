import { Group } from 'three';
import { expect, it } from 'vitest';
import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/little-fjord-village.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { VillageGathering } from '../../../../apps/fjordfall/src/scene/residents/village-gathering.ts';
import type { WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('caps the gathering and tracks a moved garden, even without animation', () => {
    const world = littleFjordVillage('shore');
    const base = villagePlank(world);
    const objects: WorldObject[] = (['Garden', 'Fountain', 'Playground', 'Garden'] as const).map((villageUse, index) => ({
        ...base,
        id: String(index),
        x: index * 4,
        z: 4,
        villageUse
    }));
    const project = { ...world, objects };
    const visitors = new VillageGathering(project);
    const root = new Group();
    root.add(visitors);
    const frame = new SoloPlay(project).advance(0, idleInput);
    try {
        visitors.update(frame, true);
        expect(visitors.children).toHaveLength(3);
        const butterfly = visitors.children[0];
        expect(butterfly.visible).toBe(true);
        const start = butterfly.position.x;
        visitors.update({ ...frame, poses: frame.poses.map((pose) => ({ ...pose, x: pose.x + 2 })) }, true);
        expect(butterfly.position.x - start).toBeCloseTo(2);
        visitors.update({ ...frame, poses: [] }, false);
        expect(butterfly.visible).toBe(false);
    }
    finally {
        visitors.dispose();
    }
});
