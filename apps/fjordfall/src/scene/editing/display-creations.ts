import * as THREE from 'three';

import type { WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import { CreationMesh } from '../creations/creation-mesh.ts';
import type { ScenePreview, SceneStage } from '../rendering/scene-stage.ts';
import { movingSpace } from './moving-clearance.ts';

interface BuildSelection {
    readonly selected: string;
    readonly preview: ScenePreview | false;
}

export function displayCreations(
    stage: SceneStage,
    objects: readonly WorldObject[],
    { selected, preview }: BuildSelection
) {
    stage.preview = preview;
    stage.worldEffect.reset();
    stage.lamps.reset();
    stage.markers.show([], stage.objects);
    stage.avatars.show([]);
    stage.meadow.reserve(objects);
    stage.wildlife.reserve(objects);
    stage.skyline.reserve(objects);
    stage.water.show(objects, stage.terrain);
    stage.animatedPaint = false;
    removeOutdated(stage, objects);
    stage.selection.visible = false;
    let count = 0;
    for (const child of stage.footprints.children) {
        child.visible = false;
    }
    for (const item of objects) {
        const entry = stage.objects.get(item.id) ?? add(stage, item);
        const placing = preview && preview.ghosts.includes(item.id);
        const mesh = entry.root;
        const at = pathPosition(item, stage);
        mesh.position.set(at.x, preview && preview.isolated ? 0 : stage.base(at), at.z);
        if (stage.lighthouse && item.id === 'lighthouse') {
            stage.lighthouse.root.position.copy(mesh.position);
            stage.lighthouse.root.position.z -= 4;
            stage.lighthouse.play({ powered: false, tick: 0, reduced: true, level: stage.graphics.level });
        }
        if (placing && item.height) {
            projectShadow(stage, count++, entry);
        }
        showCreation(stage, entry, placing);
        if (selected !== item.id) {
            continue;
        }
        stage.showSelection(entry, preview && preview.invalid);
        const space = placing && movingSpace(item);
        if (space) {
            const y = mesh.position.y + space.bottom;
            const box = stage.selection.box;
            box.expandByPoint(new THREE.Vector3(item.x - space.width / 2, y, item.z - space.depth / 2));
            box.expandByPoint(
                new THREE.Vector3(item.x + space.width / 2, y + space.height, item.z + space.depth / 2)
            );
        }
    }
    stage.smoke.show(stage.objects.values());
}

function pathPosition(item: WorldObject, stage: SceneStage) {
    const gesture = stage.partTool?.object === item.id ? stage.partTool.gesture : undefined;
    const point = gesture?.kind === 'Path' && gesture.cursor !== undefined
        ? gesture.points[gesture.cursor]
        : undefined;
    return point ? { ...item, ...point } : item;
}

function removeOutdated(stage: SceneStage, objects: readonly WorldObject[]) {
    const current = new Map(objects.map((item) => [item.id, item]));
    for (const [id, entry] of stage.objects) {
        const tool = stage.partTool?.object === id ? stage.partTool : undefined;
        if (
            (entry.item.surface === 'Smooth' && entry.fineCurves !== stage.graphics.fineCurves) ||
            entry.item !== current.get(id) || entry.tool?.blocks !== tool?.blocks ||
            entry.tool?.isolate !== tool?.isolate || entry.tool?.part !== tool?.part ||
            entry.tool?.turnPreview?.pivot !== tool?.turnPreview?.pivot
        ) {
            entry.dispose();
            stage.objects.delete(id);
        }
    }
}

function showCreation(stage: SceneStage, entry: CreationMesh, placing: boolean) {
    const { item, root: mesh } = entry;
    const { preview } = stage;
    for (const { surface } of entry.pieces) {
        stage.animatedPaint ||= surface.animated;
        const material = surface.mesh.material;
        material.transparent = placing || surface.translucent;
        material.opacity = placing ? 0.62 : 1;
    }
    mesh.rotation.set(0, item.turns * Math.PI / 2 + (item.headingOffset ?? 0), 0);
    mesh.visible = true;
    entry.build(stage.partTool?.object === item.id ? stage.partTool : undefined);
    if (preview && (preview.multi?.includes(item.id) || placing)) {
        for (const { surface } of entry.pieces) {
            surface.mesh.material.emissive.setHex(preview.invalid ? 0x902010 : 0x12654d);
        }
    }
    mesh.updateMatrixWorld();
}

function projectShadow(stage: SceneStage, index: number, entry: CreationMesh) {
    const item = entry.item;
    const floor = entry.root.position.y - (item.height ?? 0);
    let shadow = stage.footprints.children[index];
    if (!shadow) {
        shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({
                color: 0x09192a,
                transparent: true,
                opacity: .43,
                depthWrite: false
            })
        );
        shadow.name = 'Placement shadow';
        stage.footprints.add(shadow);
    }
    const box = computeFootprint(item);
    shadow.visible = true;
    shadow.position.set(item.x, floor + .025, item.z);
    shadow.rotation.set(-Math.PI / 2, box.yaw, 0, 'YXZ');
    shadow.scale.set(box.width, box.depth, 1);
}
function add(stage: SceneStage, item: WorldObject) {
    const entry = new CreationMesh(
        item,
        { material: stage.atlas.material, fineCurves: stage.graphics.fineCurves },
        stage.partTool?.object === item.id ? stage.partTool : undefined
    );
    stage.scene.add(entry.root);
    stage.level = -1;
    stage.objects.set(item.id, entry);
    loadCreationModels(stage, entry);
    return entry;
}

export function loadCreationModels(stage: SceneStage, entry: CreationMesh) {
    void entry.face?.load(stage.models, stage.refresh);
    void entry.fin?.load(stage.models, stage.refresh);
    void entry.travel?.load(stage.models, stage.refresh);
}
