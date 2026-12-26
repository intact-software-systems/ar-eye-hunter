import * as THREE from 'three';

import type { PlayFrame } from '../../play/solo-play.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { placementBounds } from '../../world/geometry/placement-bounds.ts';
import { disposeTree } from '../dispose-tree.ts';
import { Butterfly } from '../face/butterfly.ts';

function rabbit() {
    const animal = new THREE.Group();
    const fur = new THREE.MeshLambertMaterial({ color: 0xfedeba });
    const head = new THREE.Mesh(new THREE.BoxGeometry(.35, .32, .36), fur);
    head.position.y = .36;
    animal.add(head);
    const body = new THREE.Mesh(new THREE.BoxGeometry(.4, .28, .45), fur);
    body.position.set(0, .14, -.1);
    animal.add(body);
    for (const x of [-.1, .1]) {
        const ear = new THREE.Mesh(new THREE.BoxGeometry(.095, .27, .09), fur);
        ear.position.set(x, .61, -.03);
        const eye = new THREE.Mesh(
            new THREE.BoxGeometry(.06, .07, .05),
            new THREE.MeshBasicMaterial({ color: 0x18152d })
        );
        eye.position.set(x, .36, .18);
        animal.add(ear, eye);
    }
    return animal;
}

export class VillageGathering extends THREE.Group {
    private readonly visits: { id: string; base: number; top: number; guest: THREE.Group; play: boolean; }[] = [];
    constructor(world: FjordWorld) {
        super();
        for (const item of world.objects) {
            const role = item.villageUse;
            if (role !== 'Garden' && role !== 'Playground' && role !== 'Fountain' && role !== 'Shelter') {
                continue;
            }
            const guest = role === 'Garden' ? new Butterfly() : rabbit();
            if (guest instanceof Butterfly) {
                guest.scale.setScalar(.12);
            }
            const bounds = placementBounds(item, world.terrain);
            this.visits.push({
                id: item.id,
                base: bounds.bottom,
                top: role === 'Shelter' ? 0 : bounds.top - bounds.bottom,
                guest,
                play: role === 'Playground'
            });
            this.add(guest);
            if (this.visits.length === 3) {
                break;
            }
        }
    }

    update(frame: PlayFrame, reduced: boolean) {
        if (!this.parent || !this.visits.length) {
            return;
        }
        // Inherit resident visibility while keeping each guest in the drawing's own coordinates.
        this.parent.updateWorldMatrix(true, false);
        this.matrixAutoUpdate = false;
        this.matrix.copy(this.parent.matrixWorld).invert();
        this.matrixWorldNeedsUpdate = true;
        for (const { id, top, guest, play, base } of this.visits) {
            const pose = frame.poses.find((item) => item.id === id);
            guest.visible = !!pose && !pose.rx && !pose.rz && Math.abs(pose.y - base) < .01 && frame.occupied !== id;
            if (!pose) {
                continue;
            }
            const phase = reduced ? 0 : frame.tick * .06;
            const wing = guest instanceof Butterfly;
            const flight = Math.max(0, Math.min(1, .5 - 1.2 * Math.cos(phase * .64)));
            const lift = wing
                ? .12 + flight * (.46 + .18 * Math.sin(phase))
                : play
                ? .52 * Math.abs(Math.sin(phase))
                : 0;
            guest.position.set(pose.x + (wing ? .45 * flight * Math.cos(phase) : 0), pose.y + top + lift, pose.z);
            guest.rotation.z = wing ? .32 * flight * Math.sin(phase * 3) : 0;
            guest.rotation.x = !wing && !play ? .2 + .16 * Math.sin(phase) : 0;
        }
    }
    dispose() {
        disposeTree(this);
    }
}
