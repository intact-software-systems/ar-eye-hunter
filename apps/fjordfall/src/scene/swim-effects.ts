import * as THREE from 'three';

import type { SoloFrame } from '../play/solo-play.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { createDefaultShoreLantern, type ShoreLantern } from './landscape/shore-lantern.ts';
import { WaterTrails } from './landscape/water-trails.ts';

export class SwimEffects {
    private readonly scene: THREE.Scene;
    private readonly trails: WaterTrails;
    private feeding = false;
    private pellet?: THREE.Mesh;
    private lantern?: ShoreLantern;

    constructor(scene: THREE.Scene) {
        this.scene = scene;
        this.trails = new WaterTrails(scene);
    }
    startLantern(onLantern: (lit: boolean) => void, redraw: () => void) {
        this.stopLantern();
        this.lantern = createDefaultShoreLantern(onLantern, redraw);
        this.scene.add(this.lantern.root);
    }
    stopLantern() {
        this.lantern?.dispose();
        this.lantern = undefined;
    }
    show(items: readonly WorldObject[], terrain: Terrain | undefined) {
        this.feeding = items.some((item) => !!item.swim);
        if (this.pellet) {
            this.pellet.visible = false;
        }
        this.trails.show(items, terrain);
    }
    release(id: string) {
        this.trails.release(id);
    }
    play(frame: SoloFrame, level: number, reduced = false) {
        this.lantern?.play(frame, level, reduced);
        this.showFood(frame);
        this.trails.play(frame, level, reduced);
    }
    private showFood(frame: SoloFrame) {
        if (frame.food && this.feeding) {
            if (!this.pellet) {
                this.pellet = new THREE.Mesh(
                    new THREE.BoxGeometry(.18, .18, .18),
                    new THREE.MeshBasicMaterial({ color: 0xffca42 })
                );
                this.scene.add(this.pellet);
            }
            const { x, y, z } = frame.food;
            this.pellet.position.set(x, y, z);
            this.pellet.visible = true;
        }
        else if (this.pellet) {
            this.pellet.visible = false;
        }
    }
}
