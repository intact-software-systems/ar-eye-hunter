import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { PlayFrame } from '../../play/solo-play.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import type { CreationMesh } from '../creation-mesh.ts';
import { Butterfly } from '../face/butterfly.ts';
import { PipKettle } from './pip-kettle.ts';
import { PipSite } from './pip-site.ts';

export namespace PipEncounter {
    export interface View {
        readonly walker: GroundPoint | undefined;
        readonly reduced: boolean;
        readonly level: number;
    }
}
export class PipEncounter {
    readonly root = new THREE.Group();
    private readonly kettle = new PipKettle();
    private readonly butterfly = new Butterfly();
    private readonly target = new THREE.Vector3();
    private readonly site: PipSite;
    private copyId?: string;
    private lastTick = 0;
    private glanceUntil?: number;
    private approach?: number;
    get near() {
        return this.approach !== undefined;
    }

    constructor(world: FjordWorld, borrowedVersion?: string) {
        this.site = new PipSite(world);
        this.root.visible = false;
        this.root.add(this.kettle.root, this.butterfly);
        this.butterfly.scale.setScalar(.065);
        if (borrowedVersion) {
            this.copyId = world.objects.findLast((item) => item.libraryVersion === borrowedVersion)?.id;
        }
    }
    async load(models: ThreeRigidModels, redraw: () => void) {
        await Promise.all([this.kettle.load(models, redraw), this.kettle.face.load(models, redraw)]);
    }
    advance(frame: PlayFrame, view: PipEncounter.View, objects: ReadonlyMap<string, CreationMesh>) {
        if (frame.tick < this.lastTick) {
            this.approach = undefined;
            this.copyId = undefined;
        }
        this.lastTick = frame.tick;
        const site = this.site.resolveSite(frame.poses);
        this.root.visible = !!site;
        if (!site) {
            this.approach = undefined;
            return;
        }
        this.root.position.set(site.x, 0, site.z);
        const { walker, reduced } = view;
        const { tick, camera } = frame;
        const near = walker && Math.hypot(site.x - walker.x, site.z - walker.z) <= 6;
        this.approach = near ? this.approach ?? tick : undefined;
        const elapsed = this.approach === undefined ? Infinity : tick - this.approach;
        this.kettle.react(reduced ? Infinity : elapsed);
        const phase = reduced ? 0 : Math.min(1, (tick % 420) / 185) * Math.PI * 2;
        this.butterfly.position.set(.69 * Math.cos(phase), 1.19 + .22 * Math.sin(phase * 2), .72);
        this.butterfly.rotation.z = view.level && !reduced ? .26 * Math.sin(phase * 6) : 0;
        const face = this.kettle.face;
        if (this.copyId && this.exchangeGlance(tick, objects.get(this.copyId))) {
            return;
        }
        if (!near || (!reduced && elapsed < 14)) {
            face.glance(near ? camera : this.butterfly.getWorldPosition(this.target), tick, reduced);
        }
        else {
            face.look(camera, tick, reduced);
        }
    }

    hitsKettle(ray: THREE.Raycaster, scene: THREE.Scene) {
        if (!this.near || !this.root.visible) {
            return false;
        }
        const surfaces: THREE.Mesh[] = [];
        scene.traverseVisible((node) => {
            if (node instanceof THREE.Mesh) {
                surfaces.push(node);
            }
        });
        const hit = ray.intersectObjects(surfaces, false)[0];
        return !!hit && !!this.kettle.root.getObjectById(hit.object.id);
    }

    private exchangeGlance(tick: number, copy: CreationMesh | undefined) {
        if (!copy?.root.visible || !copy.face) {
            return false;
        }
        const face = this.kettle.face;
        const point = copy.face.root.getWorldPosition(this.target);
        const close = point.distanceTo(this.root.position) <= 6;
        if (this.glanceUntil === undefined) {
            this.glanceUntil = close ? tick + 84 : tick;
        }
        if (tick >= this.glanceUntil || !close) {
            return false;
        }
        face.glance(point, 0, true);
        copy.face.glance(face.root.getWorldPosition(this.target), 0, true);
        return true;
    }
    dispose() {
        this.root.removeFromParent();
        this.kettle.dispose();
        this.butterfly.dispose();
    }
}
