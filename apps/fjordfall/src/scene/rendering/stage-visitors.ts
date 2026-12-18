import * as THREE from 'three';

import { groundLevel } from '../../terrain/voxel-world.ts';
import type { CompanionHouse } from '../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { CabinVisit } from '../cabin-visit.ts';
import { cabinScale, createCompanionHouse } from '../companion-house.ts';
import { type CompanionGesture } from '../companion-reaction.ts';
import { disposeTree } from '../dispose-tree.ts';
import { ResidentEncounter } from '../residents/resident-encounter.ts';

import { drawPlay } from './play-frame.ts';
import type { SceneStage } from './scene-stage.ts';
export function greetCompanion(stage: SceneStage, id: string, reaction: CompanionGesture['reaction']) {
    stage.greeting = { id, reaction, start: stage.lastPlay?.tick ?? 0 };
    return () => {
        stage.greeting = undefined;
    };
}

export function placeCompanionHome(
    stage: Pick<SceneStage, 'cabins' | 'scene' | 'weather' | 'lamps' | 'terrain' | 'level' | 'disposed'>,
    item: WorldObject,
    { design, away }: { design: CompanionHouse; away: boolean; }
) {
    const house = createCompanionHouse(design, 'shared');
    house.position.set(item.x, (stage.terrain ? groundLevel(stage.terrain, item) : 0) + .01, item.z);
    house.scale.setScalar(cabinScale);
    house.rotation.y = item.turns * Math.PI / 2;
    stage.scene.add(house);
    stage.cabins.set(item.id, new CabinVisit(house, design, away));
    const roof = new THREE.Box3().setFromObject(house);
    stage.weather.shelter.homes.add(roof);
    const removeLights = stage.lamps.lightHome(house, design);
    stage.level = -1;
    return () => {
        removeLights();
        stage.cabins.delete(item.id);
        stage.weather.shelter.homes.delete(roof);
        house.removeFromParent();
        if (!stage.disposed) {
            disposeTree(house);
        }
    };
}

export function showWildlife(stage: SceneStage, enabled: boolean) {
    stage.wildlifeEnabled = enabled;
    if (stage.lastPlay) {
        stage.draw();
    }
}

export function meetResident(stage: SceneStage, world: FjordWorld | undefined, borrowedVersion?: string) {
    stage.resident?.dispose();
    stage.resident = undefined;
    if (stage.disposed) {
        return;
    }
    if (world) {
        const resident = new ResidentEncounter(world, borrowedVersion);
        stage.resident = resident;
        stage.scene.add(resident.root);
        if (stage.graphics.level) {
            void resident.load(stage.models, stage.refresh);
        }
    }
    // Freeze suspends play frames, but visibility changes still apply to the photo.
    if (stage.lastPlay) {
        drawPlay(stage, stage.lastPlay);
    }
}
