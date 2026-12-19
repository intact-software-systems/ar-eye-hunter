import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { isLittleFjordVillage } from '../../games/little-fjord-village.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { Butterfly } from '../face/butterfly.ts';
import { hitsVisibleActor } from '../hits-visible-actor.ts';
import { BasketDelivery } from './basket-delivery.ts';
import { GuestPlacement } from './guest-placement.ts';
import { PipKettle } from './pip-kettle.ts';
import { ResidentActor } from './resident-actor.ts';
import { ResidentSite } from './resident-site.ts';
import { VillageGathering } from './village-gathering.ts';

export namespace ResidentEncounter {
    export interface View {
        readonly walker: GroundPoint | undefined;
        readonly reduced: boolean;
        readonly level: number;
        readonly night?: boolean;
    }
}
export class ResidentEncounter {
    readonly root = new THREE.Group();
    private readonly actor?: PipKettle | ResidentActor;
    private readonly butterfly?: Butterfly;
    private readonly target = new THREE.Vector3();
    private readonly visit: GuestPlacement;
    private readonly site: ResidentSite;
    private readonly basket?: BasketDelivery;
    private readonly gathering?: VillageGathering;
    private copyId?: string;
    private lastTick = 0;
    private glanceUntil?: number;
    private approach?: number;
    get near() {
        return this.approach !== undefined;
    }
    get delivered() {
        return this.basket?.delivered === true;
    }

    constructor(world: FjordWorld, borrowedVersion?: string) {
        this.visit = new GuestPlacement(world);
        this.site = new ResidentSite(world);
        const name = this.site.name;
        this.root.visible = false;
        if (!name || world.game) {
            return;
        }
        this.actor = name === 'Pip' ? new PipKettle() : new ResidentActor(name);
        this.root.add(this.actor.root);
        if (name === 'Pip') {
            if (isLittleFjordVillage(world)) {
                this.basket = new BasketDelivery(world);
                this.gathering = new VillageGathering(world);
                this.root.add(this.basket, this.gathering);
            }
            this.butterfly = new Butterfly();
            this.butterfly.scale.setScalar(.065);
            this.root.add(this.butterfly);
        }
        if (borrowedVersion) {
            this.copyId = world.objects.findLast((item) => item.libraryVersion === borrowedVersion)?.id;
        }
    }
    async load(models: ThreeRigidModels, redraw: () => void) {
        if (this.actor) {
            await Promise.all([this.actor.load(models, redraw), this.actor.face.load(models, redraw)]);
        }
    }
    advance(frame: PlayFrame, view: ResidentEncounter.View, objects: ReadonlyMap<string, CreationMesh>) {
        if (!this.actor) {
            return;
        }
        if (frame.tick < this.lastTick) {
            this.approach = undefined;
            this.copyId = undefined;
        }
        this.lastTick = frame.tick;
        const { tick, camera } = frame;
        const { reduced, walker } = view;
        const crossingMetres = this.visit.place(this.root, frame, reduced);
        if (this.basket && this.butterfly) {
            this.basket.visible = crossingMetres === undefined;
            if (this.basket.visible) {
                this.butterfly.visible = false;
                this.approach = this.basket.place(this.root, frame, view) ? this.approach ?? tick : undefined;
                if (this.actor instanceof PipKettle) {
                    if (this.approach !== undefined && !this.basket.moving) {
                        this.actor.wave(tick - this.approach, reduced);
                    }
                    else {
                        this.actor.react(Infinity);
                    }
                }
                this.gathering?.update(frame, reduced);
                this.actor.face.glance(this.basket.destination, tick, reduced);
                return;
            }
        }
        const home = crossingMetres === undefined;
        this.gathering?.update(frame, reduced);
        if (home) {
            this.greet(frame, walker);
        }
        else {
            this.approach = undefined;
        }
        if (!this.root.visible) {
            return;
        }

        const elapsed = this.approach === undefined ? Infinity : tick - this.approach;
        if (this.actor instanceof ResidentActor) {
            this.actor.react({ tick, elapsed, reduced, night: !!view.night, crossingMetres });
        }
        else if (this.butterfly) {
            this.actor.react(reduced ? Infinity : elapsed);
            this.butterfly.visible = home;
            const phase = reduced ? 0 : Math.min(1, (tick % 420) / 185) * Math.PI * 2;
            this.butterfly.position.set(.69 * Math.cos(phase), 1.19 + .22 * Math.sin(phase * 2), .72);
            this.butterfly.rotation.z = view.level && !reduced ? .26 * Math.sin(phase * 6) : 0;
        }
        const face = this.actor.face;
        if (!home) {
            face.look(camera, tick, reduced);
        }
        else if (this.copyId && this.exchangeGlance(tick, objects.get(this.copyId), face)) {
            return;
        }
        else if (this.butterfly && (!this.near || (!reduced && elapsed < 14))) {
            face.glance(this.near ? camera : this.butterfly.getWorldPosition(this.target), tick, reduced);
        }
        else {
            face.look(this.near ? camera : undefined, tick, reduced);
        }
    }

    private greet(frame: PlayFrame, walker: GroundPoint | undefined) {
        const site = this.site.resolveSite(frame.poses);
        this.root.visible = !!site;
        if (!site) {
            this.approach = undefined;
            return;
        }
        this.root.scale.setScalar(1);
        this.root.rotation.set(0, 0, 0);
        this.root.position.set(site.x, 0, site.z);
        const near = walker && Math.hypot(site.x - walker.x, site.z - walker.z) <= 6;
        this.approach = near ? this.approach ?? frame.tick : undefined;
    }

    hitsActor(ray: THREE.Raycaster, scene: THREE.Scene) {
        if (!this.near || !this.root.visible || !this.actor) {
            return false;
        }
        return hitsVisibleActor(ray, scene, this.actor.root);
    }

    private exchangeGlance(tick: number, copy: CreationMesh | undefined, face: ResidentActor['face']) {
        if (!copy?.root.visible || !copy.face) {
            return false;
        }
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
        this.actor?.dispose();
        this.basket?.dispose();
        this.gathering?.dispose();
        this.butterfly?.dispose();
    }
}
