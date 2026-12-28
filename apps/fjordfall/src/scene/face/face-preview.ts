import * as THREE from 'three';

import type { SoloFrame } from '../../play/solo-play.ts';
import { nearClip } from '../../play/visibility.ts';
import { computePreviewBounds, tangent } from '../camera/camera-fit.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { Butterfly } from './butterfly.ts';

export interface ButterflyTarget {
    readonly x: number;
    readonly y: number;
}

export class FacePreview {
    readonly visitor = new Butterfly();
    private readonly entry: CreationMesh;
    private readonly camera: THREE.PerspectiveCamera;
    private readonly pose: SoloFrame['poses'][number];
    private readonly size = new THREE.Vector3();
    private readonly center = new THREE.Vector3();
    private seconds = 0;

    constructor(entry: CreationMesh, camera: THREE.PerspectiveCamera) {
        this.entry = entry;
        this.camera = camera;
        const { item, root, face } = entry;
        const animations =
            item.parts?.filter((part) => part.ability === 'Automatic').map(({ id }) => ({ id, start: 0 })) ?? [];
        this.pose = { id: item.id, x: 0, y: 0, z: 0, rx: 0, rz: 0, yaw: 0, lit: false, animations };
        root.scale.setScalar(item.scale ?? 1);
        root.position.setScalar(0);
        root.rotation.set(0, 0, 0);
        entry.play({ pose: { ...this.pose, animations: [] }, tick: 0, reduced: true });
        if (face) {
            root.quaternion.copy(face.root.getWorldQuaternion(new THREE.Quaternion()).invert());
        }

        const { width, height, depth, bottom } = computePreviewBounds({ ...item, turns: 0 });
        const box = new THREE.Box3(
            new THREE.Vector3(-width / 2, bottom, -depth / 2),
            new THREE.Vector3(width / 2, bottom + height, depth / 2)
        );
        box.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(root.quaternion));
        box.expandByObject(root);
        box.getCenter(this.center);
        box.getSize(this.size);
        // Keep even the furthest edge in the visitor’s attention range without altering the authored scale.
        const fit = 1.5 / Math.max(.1, this.size.length());
        this.size.multiplyScalar(fit);
        this.center.multiplyScalar(fit);
        root.scale.multiplyScalar(fit);
        this.visitor.visible = !!face;
    }

    advance(seconds: number, reduced: boolean, target?: ButterflyTarget) {
        if (!reduced) {
            this.seconds += seconds;
        }
        const tick = this.seconds * 60;
        const { entry, size, center, camera, visitor } = this;
        entry.play({ pose: this.pose, tick, reduced });
        const halfHeight = Math.max(size.y * .67, size.x * .7 / camera.aspect, .035);
        const distance = halfHeight / tangent + nearClip + size.z * .5;
        camera.position.copy(center);
        camera.position.z += distance;
        camera.rotation.set(0, 0, 0);
        const phase = this.seconds * 1.42;
        const side = Math.sin(phase + .9);
        const radius = halfHeight * Math.min(1, camera.aspect) * .047;
        visitor.position.copy(center);
        visitor.position.x += side * Math.min(1.3, halfHeight * camera.aspect * .72);
        visitor.position.y += halfHeight * (.38 + .18 * Math.cos(phase));
        visitor.position.z += size.z * .5 + radius * 4;
        if (target) {
            const span = (camera.position.z - visitor.position.z) * tangent;
            visitor.position.x = center.x + span * camera.aspect * target.x;
            visitor.position.y = center.y + span * target.y;
        }
        visitor.scale.setScalar(radius);
        entry.face?.look(visitor.position, tick, reduced);
        return this.seconds;
    }

    dispose() {
        this.visitor.dispose();
    }
}
