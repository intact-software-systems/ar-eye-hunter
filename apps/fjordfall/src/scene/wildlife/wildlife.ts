import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { rainBloom } from '../../games/rain-garden.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { disposeTree } from '../dispose-tree.ts';
import { Butterfly } from '../face/butterfly.ts';
import type { Planting } from '../landscape/meadow/compute-meadow.ts';
import { clearTrail, RabbitTrail } from './rabbit-trail.ts';
import {
    puffinFlight,
    resolveHabitat,
    type Habitat
} from './resolve-habitat.ts';
import { WildlifeEffects } from './wildlife-effects.ts';
import { WildlifeModel } from './wildlife-model.ts';

const smooth = THREE.MathUtils.smoothstep;
export namespace Wildlife {
    export interface View {
        readonly frame: PlayFrame;
        readonly terrain: Terrain;
        readonly flowers: readonly Planting[];
        readonly companion: CreationMesh | undefined;
        readonly night: boolean;
        readonly gardenRain?: boolean;
        readonly level: number;
        readonly reduced: boolean;
    }
}
export class Wildlife {
    readonly root = new THREE.Group();
    private readonly models: ThreeRigidModels;
    private readonly refresh: () => void;
    private readonly puffin = new WildlifeModel('Puffin');
    private readonly rabbit = new WildlifeModel('Rabbit');
    private readonly fish = new WildlifeModel('Fish');
    private readonly whale = new WildlifeModel('Whale');
    private readonly effects = new WildlifeEffects();
    private readonly rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1),
        new THREE.MeshStandardMaterial({ color: 0x77939f, flatShading: true })
    );
    private readonly butterfly = new Butterfly();
    private readonly shadow = new THREE.Mesh(
        new THREE.CircleGeometry(1, 16),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: 0x172339, opacity: .32 })
    );
    private readonly radii = new Map<string, number>();
    private trail?: RabbitTrail;
    private lifetime?: AbortController;
    private rest?: Pick<PlayFrame, 'camera' | 'tick'>;
    private disposed = false;
    private habitat?: {
        readonly site: Habitat | undefined;
        readonly distant: boolean;
        readonly reduced: boolean;
        readonly flowers: readonly Planting[];
    };

    constructor(models: ThreeRigidModels, refresh: () => void) {
        this.models = models;
        this.refresh = refresh;
        this.rock.position.set(-.36, .15, .38);
        this.rock.scale.set(.44, .42, .32);
        this.shadow.rotation.x = -Math.PI / 2;
        this.root.add(
            this.puffin,
            this.rabbit,
            this.fish,
            this.whale,
            this.butterfly,
            this.effects,
            this.rock,
            this.shadow
        );
        this.root.traverse((node) => {
            node.raycast = () => {};
        });
        this.root.visible = false;
    }

    reserve(objects: readonly WorldObject[]) {
        this.radii.clear();
        for (const item of objects) {
            const { width, depth } = computeFootprint(item);
            this.radii.set(item.id, .5 * Math.hypot(width, depth));
        }
        if (!this.trail && this.radii.has(rainBloom.id)) {
            this.trail = new RabbitTrail();
            this.root.add(this.trail);
        }
    }

    private async load(signal: AbortSignal) {
        const { right } = await this.models.read('fjord-wildlife', 0, signal);
        if (signal.aborted || !right) {
            return;
        }
        for (const animal of [this.puffin, this.rabbit, this.fish, this.whale]) {
            animal.borrow(right.root);
        }
        this.refresh();
    }

    reset() {
        this.root.visible = false;
        this.rest = undefined;
        this.habitat = undefined;
    }

    draw(view: Wildlife.View) {
        const { frame, terrain, companion, night, reduced, level } = view;
        this.root.visible = false;
        if (terrain.landscape === 'Blank world' || frame.game || frame.occupied || frame.prompt || frame.message) {
            this.reset();
            return;
        }
        if (!this.lifetime && !night && terrain.landscape !== 'Grasslands') {
            this.lifetime = new AbortController();
            void this.load(this.lifetime.signal);
        }
        if (!night && view.gardenRain !== undefined && this.trail && this.followTrail(view, this.trail)) {
            this.rest = undefined;
            return;
        }
        const rest = this.rest;
        if (!rest || frame.tick < rest.tick || moved(rest.camera, frame.camera)) {
            this.rest = { camera: frame.camera, tick: frame.tick };
            this.habitat = undefined;
            return;
        }
        const elapsed = (frame.tick - rest.tick) / 60 - 1;
        if (elapsed < 0) {
            return;
        }
        for (const child of this.root.children) {
            child.visible = false;
        }
        if (night) {
            if (companion?.root.visible) {
                this.root.visible = true;
                this.root.rotation.y = 0;
                this.root.position.set(0, 0, 0);
                this.effects.visible = true;
                this.effects.gather(companion, reduced ? 5 : elapsed, level);
            }
            return;
        }
        this.visit(view, reduced ? 5 : elapsed % 14);
    }

    private followTrail(view: Wildlife.View, trail: RabbitTrail) {
        const { frame, terrain } = view;
        const { camera } = frame;
        if (Math.abs(camera.z - rainBloom.z) > 9 || camera.x > 3 || camera.x < rainBloom.x - 2) {
            return false;
        }
        if (!clearTrail(terrain)) {
            return false;
        }
        for (const child of this.root.children) {
            child.visible = false;
        }
        this.root.visible = true;
        this.root.position.set(0, 0, 0);
        this.root.rotation.y = 0;
        trail.visible = true;
        trail.lead(this.rabbit, view);
        this.rabbit.visible = !this.blocked(frame, this.rabbit.position, .4);
        return true;
    }

    private blocked(frame: PlayFrame, point: { x: number; z: number; }, radius: number) {
        return frame.poses.some((pose) =>
            Math.hypot(pose.x - point.x, pose.z - point.z) < radius + (this.radii.get(pose.id) ?? 1)
        );
    }

    private resolveVisitSite(view: Wildlife.View, t: number) {
        const distant = view.terrain.landscape === 'Fjordfall' && t >= 3;
        const { reduced, flowers } = view;
        const cached = this.habitat;
        if (cached && cached.distant === distant && cached.reduced === reduced && cached.flowers === flowers) {
            return cached.site;
        }
        let site = resolveHabitat(view, distant);
        if (!site && reduced && distant) {
            site = resolveHabitat(view, false);
        }
        this.habitat = { site, distant, reduced, flowers };
        return site;
    }

    private visit(view: Wildlife.View, t: number) {
        const site = this.resolveVisitSite(view, t);
        if (!site || this.blocked(view.frame, site, site.radius)) {
            return;
        }
        this.root.visible = true;
        this.root.position.set(site.x, site.y, site.z);
        this.root.rotation.y = site.yaw;
        this.effects.position.set(0, 0, 0);
        const detail = view.level > 0 && !view.reduced;
        switch (site.kind) {
            case 'Puffin':
                this.land(t, detail);
                break;
            case 'Rabbit':
                this.hide(t, detail);
                break;
            case 'Butterfly':
                this.flutter(t, detail);
                break;
            case 'Fish':
                this.jump(view.reduced ? 1 : t, detail);
                break;
            case 'Whale':
                this.surface(t, detail);
                break;
        }
    }

    private land(t: number, detail: boolean) {
        const bird = this.puffin;
        const approach = 1 - smooth(t, 0, 2.6);
        const depart = smooth(t, 9, 12);
        const flight = approach + depart;
        const brake = smooth(t, 1.9, 2.43) * (1 - smooth(t, 2.43, 2.6));
        const settle = smooth(t, 2.6, 2.75) * (1 - smooth(t, 2.75, 3.1));
        bird.show(t < 12);
        bird.material.opacity = smooth(t, 0, .6) * (1 - smooth(t, 11, 12));
        bird.position.set(
            -puffinFlight.fromLeft * approach + puffinFlight.toRight * depart,
            flight * (2.9 + .13 * Math.sin(t * 10)),
            flight * puffinFlight.towardCamera
        );
        bird.rotation.set(
            -.18 * flight - .24 * brake + .16 * settle,
            .69 + approach - 1.58 * smooth(t, 5.6, 6.3) + 2.36 * smooth(t, 8, 9),
            -.24 * flight,
            'YXZ'
        );
        bird.scale.setScalar(2.58);
        bird.flex.value = 1.08 * brake + (detail ? flight * (.94 + .85 * Math.sin(t * 31)) : -.12);
        this.shadow.visible = flight < .12;
        this.shadow.position.set(0, .016, 0);
        this.shadow.scale.set(.28, .2, 1);
    }

    private hide(t: number, detail: boolean) {
        this.rock.visible = true;
        const rabbit = this.rabbit;
        const hop = smooth(t, .45, 1.39) - smooth(t, 5.8, 6.6);
        const lift = .19 * Math.sin(hop * Math.PI);
        rabbit.show(true);
        rabbit.position.set(-.39 + .93 * hop, lift, -.1 + .1 * hop);
        rabbit.rotation.set(
            -lift,
            1.42 - .91 * smooth(t, 1.5, 2.1) - 1.94 * smooth(t, 5.2, 5.85) + 2.85 * smooth(t, 7, 8),
            0,
            'YXZ'
        );
        rabbit.scale.set(1, .64 + .36 * hop + .22 * smooth(t, 7.5, 8) * (1 - smooth(t, 9, 10)), 1);
        rabbit.flex.value = detail ? .28 * Math.sin(15 * t) * Math.pow(Math.cos(2.6 * t), 10) : 0;
        this.shadow.visible = true;
        this.shadow.position.set(rabbit.position.x, .012, rabbit.position.z);
        this.shadow.scale.set(.29, .22, 1);
    }

    private flutter(t: number, detail: boolean) {
        const wing = this.butterfly;
        const flight = 1 - smooth(t, .4, 3.2) + smooth(t, 6, 8) * (1 - smooth(t, 9, 12));
        wing.visible = true;
        wing.position.set(
            .08 + flight * .6 * Math.sin(2 * t),
            .058 + flight * (.57 + .14 * Math.sin(t * 6)),
            flight * .46 * Math.cos(t * 2)
        );
        wing.rotation.z = .14 + flight * .31 * Math.sin(2 * t);
        const flap = detail ? Math.sin(t * (flight > 0 ? 25 : 5)) : 0;
        wing.scale.set(.09 + .025 * flap, .084 - .024 * flap, .08);
    }

    private jump(t: number, detail: boolean) {
        const fish = this.fish;
        const u = THREE.MathUtils.clamp((t - .25) / 1.5, 0, 1);
        fish.show(u > 0 && u < 1);
        fish.position.set((u - .5) * 2, -.49 + 7.5 * u * (1 - u), 0);
        fish.rotation.set(1.93 * (u - .5), 1.57, 0, 'YXZ');
        fish.scale.setScalar(1.3);
        fish.flex.value = detail ? .54 * Math.sin(26 * t) : 0;
        this.effects.visible = true;
        const landing = t > 1.4;
        const splash = landing ? t - 1.6 : t - .34;
        this.effects.ripple(landing ? .84 : -.84, splash, 1);
        this.effects.sprayWater(landing ? .84 : -.84, splash * 1.6, false);
    }

    private surface(t: number, detail: boolean) {
        const whale = this.whale;
        const dive = smooth(t, 6, 9);
        const rise = smooth(t, 3, 4.8);
        whale.show(t < 10);
        whale.scale.setScalar(.68);
        whale.material.opacity = rise * (1 - smooth(t, 8, 10));
        whale.position.set((t - 5) * .44, -2.19 + 1.08 * rise - 1.87 * dive, 0);
        whale.rotation.set(-.15 * (1 - rise) + .65 * dive, 1.57, 0, 'YXZ');
        whale.flex.value = detail ? .66 * smooth(t, 6, 8) : 0;
        this.effects.visible = true;
        this.effects.ripple(0, (t - 4) * .32, 2.4);
        this.effects.sprayWater(1.14 + whale.position.x, (t - 4) * .55, true);
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.reset();
        this.root.removeFromParent();
        this.lifetime?.abort();
        this.butterfly.dispose();
        for (const animal of [this.puffin, this.rabbit, this.fish, this.whale]) {
            animal.dispose();
        }
        disposeTree(this.root);
        this.root.clear();
    }
}

function moved(start: PlayFrame['camera'], camera: PlayFrame['camera']) {
    return Math.hypot(start.x - camera.x, start.y - camera.y, start.z - camera.z) > .13 ||
        Math.abs(camera.yaw - start.yaw) > .35;
}
