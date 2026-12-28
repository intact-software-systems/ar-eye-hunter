import * as THREE from 'three';

import { controlsMotion } from '../../abilities/ability.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import type { ScenePreview, SceneStage } from '../rendering/scene-stage.ts';

export function directionArrow() {
    const arrow = new THREE.Group();
    const mint = new THREE.MeshBasicMaterial({ color: 0x63ffd4 });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.008, 0.10), mint);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.066, 0.09, 4), mint);
    head.rotation.x = -Math.PI / 2;
    shaft.position.z = -0.06;
    head.position.z = -0.155;
    arrow.add(shaft, head);
    return arrow;
}

export class PlacementMotion {
    readonly arrow = directionArrow();
    private subject?: CreationMesh;
    private radius = 0;

    constructor() {
        this.arrow.name = 'Placement direction';
        this.arrow.visible = false;
    }

    show(entry: CreationMesh | undefined, preview: ScenePreview | false) {
        this.subject = undefined;
        this.arrow.visible = false;
        if (!entry || !preview || preview.invalid || preview.isolated || !preview.ghosts.includes(entry.item.id)) {
            return;
        }
        if (!entry.item.swim && !entry.item.abilities?.enabled.some(controlsMotion)) {
            return;
        }
        this.subject = entry;
        const { item } = entry;
        const { width, depth, yaw } = computeFootprint(item);
        const span = Math.max(width, depth, entry.bodyHeight);
        const forward = item.swim ? (entry.facesRight ? -1 : 1) : item.forward;
        this.radius = (forward % 2 ? width : depth) / 2 + span * .03;
        this.arrow.rotation.y = yaw + forward * Math.PI / 2;
        this.arrow.scale.setScalar(span * .8);
        this.arrow.visible = true;
        this.draw(0, true);
    }

    draw(seconds: number, reduced: boolean) {
        const entry = this.subject;
        if (!entry) {
            return false;
        }
        const { item, root, travel } = entry;
        const tick = reduced ? 0 : seconds * 60;
        const angle = this.arrow.rotation.y;
        const radius = this.radius + this.arrow.scale.x * .025 * (1 - Math.cos(tick / 18));
        this.arrow.position.set(
            item.x - Math.sin(angle) * radius,
            root.position.y + (item.swim ? entry.bodyHeight / 2 : .035),
            item.z - Math.cos(angle) * radius
        );
        if (item.swim) {
            entry.previewSwim(tick, reduced);
        }
        else if (travel) {
            const flying = !!item.abilities?.enabled.includes('Fly') && (item.height ?? 0) > 0;
            travel.pose({ travel: { flying, metres: tick / 60 }, tick, reduced });
        }
        return !reduced;
    }
}

export function projectShadow(stage: SceneStage, index: number, entry: CreationMesh) {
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
