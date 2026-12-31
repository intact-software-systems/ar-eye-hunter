import * as THREE from 'three';
import { ClayBody } from '../creature/clay.ts';
import { Attachments } from '../creature/play/attachments.ts';
import { awake } from '../creature/play/eyes.ts';
import { isStripe } from './skin-stroke.ts';

import type { Creature } from '../creature/sketchbook.ts';
import { gaitFor, type Gait } from './walk.ts';

export class Companion {
    readonly model = new THREE.Group();
    readonly eyes: THREE.Mesh[] = [];
    readonly gait?: Gait;
    readonly height: number = 1.1;
    private readonly limbs: THREE.Mesh[] = [];

    constructor(body: Creature) {
        const shape = new THREE.Group();
        this.model.add(shape);
        if (!body.outline.length) {
            const lump = new THREE.Mesh(
                new THREE.SphereGeometry(.75, 36, 24),
                new THREE.MeshStandardMaterial({ color: 0xff7963, roughness: .48 })
            );
            lump.scale.set(1, .78, .92);
            lump.rotation.z = -.21;
            lump.position.y = .55;
            shape.add(lump);
            return;
        }
        const shell = new ClayBody(body.outline, 1, body.strokes);
        const skin = new THREE.Mesh(
            shell.geometry,
            new THREE.MeshStandardMaterial({ color: body.colour, roughness: .69 })
        );
        skin.scale.z = body.fullness;
        shape.add(skin);
        const attachments = new Attachments(shape);
        this.eyes = attachments.show(body, shell);
        for (const [id, { mesh, part }] of attachments.parts) {
            mesh.name = id;
            if (part.points.length > 1 && !isStripe(part)) {
                const root = part.points[0];
                mesh.geometry.translate(-root.x, -root.y, -root.z);
                mesh.position.add(new THREE.Vector3(root.x, root.y, root.z));
                this.limbs.push(mesh);
            }
        }
        this.gait = awake(body) ? gaitFor(body) : undefined;
        const bounds = new THREE.Box3().setFromObject(shape, true);
        const size = bounds.getSize(new THREE.Vector3());
        const centre = bounds.getCenter(new THREE.Vector3());
        const scale = Math.min(1.85 / size.x, 1.5 / size.y, 1.85 / size.z);
        this.height = size.y * scale;
        shape.scale.setScalar(scale);
        shape.position.set(-centre.x, -bounds.min.y, -centre.z).multiplyScalar(scale);
    }

    pose(seconds: number, moving: boolean) {
        const beat = seconds * (this.gait === 'scurry' ? 18 : 10);
        const stride = moving ? Math.sin(beat) : 0;
        const hop = this.gait === 'bounce' ? .38 : .09;
        this.model.position.y = Math.max(0, stride) * hop;
        this.model.rotation.z = stride * (this.gait === 'waddle' ? .21 : .06);
        this.model.scale.y = 1 + .03 * Math.sin(seconds * 3) + .09 * stride;
        for (const eye of this.eyes) {
            eye.scale.y = eye.scale.z * 1.08 * (seconds % 4 > 3.85 ? .1 : 1);
        }
        for (const [index, limb] of this.limbs.entries()) {
            limb.rotation.x = stride * (index % 2 ? .32 : -.32);
        }
    }

    dispose() {
        this.model.removeFromParent();
        this.model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                child.geometry.dispose();
                child.material.dispose();
            }
        });
    }
}
