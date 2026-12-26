import * as THREE from 'three';

import { restingCompanion } from '../../play/companions/travelling-companion.ts';
import { rotateOffset } from '../../play/physics/transport-contact.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { CompanionHouse, GrowthStage } from '../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import { supported } from '../../world/geometry/placement-bounds.ts';
import type { CompanionGesture } from '../companions/companion-reaction.ts';
import { CabinVisit } from '../companions/homes/cabin-visit.ts';
import { cabinScale, createCompanionHouse } from '../companions/homes/companion-house.ts';
import { InventionInterest, type Attention } from '../companions/invention-interest.ts';
import { disposeTree } from '../dispose-tree.ts';
import { GardenPlant } from '../garden-plant.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import { ResidentEncounter } from '../residents/resident-encounter.ts';

import { drawPlay } from './play-frame.ts';
import type { SceneStage } from './scene-stage.ts';
export function greetCompanion(stage: SceneStage, id: string, reaction: CompanionGesture['reaction']) {
    stage.greeting = { id, reaction, start: stage.lastPlay?.tick ?? 0 };
    return () => {
        stage.greeting = undefined;
    };
}

export function noticeInventions(
    stage: SceneStage,
    id: string,
    options: Attention & { neighbours: readonly string[]; }
) {
    const interest = new InventionInterest(id, options.neighbours);
    interest.attention = options;
    stage.interest = interest;
    stage.scene.add(interest);
    return () => {
        if (stage.interest === interest) {
            stage.interest = undefined;
            stage.renderer.domElement.removeAttribute('aria-description');
        }
        options.inspect();
        interest.removeFromParent();
        if (!stage.disposed) {
            disposeTree(interest);
        }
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

function positionGarden(plant: GardenPlant, item: WorldObject, { terrain, cabin }: {
    terrain: FjordWorld['terrain'];
    cabin: boolean;
}) {
    const { width, depth, yaw } = computeFootprint(restingCompanion(item));
    const side = cabin ? 2 * cabinScale + .45 : Math.max(.86, width / 2 + .45);
    const end = cabin ? 1.2 * cabinScale + .45 : Math.max(.86, depth / 2 + .45);
    const back = side > 1.4 ? -.35 : 0;
    const offsets = [[side, back], [-side, back], [0, -end]];
    if (!cabin) {
        offsets.push([0, end]);
    }
    const position = plant.root.position;
    plant.root.rotation.y = yaw;
    for (const [x, z] of offsets) {
        const offset = rotateOffset(yaw, x, z);
        position.set(item.x + offset.x, 0, item.z + offset.z);
        if (supported(terrain, { x: position.x, z: position.z, width: .47, depth: .47, yaw })) {
            position.y = terrain ? groundLevel(terrain, position) : 0;
            return;
        }
    }
    // An isolated sky pillar has no neighbouring soil. Extend a planter shelf from the home.
    const offset = rotateOffset(yaw, side, 0);
    position.set(item.x + offset.x, (terrain ? groundLevel(terrain, item) : 0) + .01, item.z + offset.z);
    const shelf = new LandscapeBlocks();
    shelf.add([-side / 2, -.055, 0], [side + .56, .11, .56], 0x935533);
    shelf.add([0, -.13, 0], [.48, .04, .48], 0x673947);
    plant.root.add(shelf.createMesh(null));
}

export function plantGarden(
    stage: Pick<SceneStage, 'garden' | 'scene' | 'terrain' | 'level' | 'disposed'>,
    item: WorldObject,
    { growth, cabin }: { growth: GrowthStage; cabin: boolean; }
) {
    const plant = new GardenPlant(item, growth);
    positionGarden(plant, item, { terrain: stage.terrain, cabin });
    stage.scene.add(plant.root);
    stage.garden.add(plant);
    stage.level = -1;
    return () => {
        stage.garden.delete(plant);
        plant.root.removeFromParent();
        if (!stage.disposed) {
            disposeTree(plant.root);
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
