import * as THREE from 'three';

import type { PlayFrame, SoloFrame } from '../play/solo-play.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { createDefaultShoreLantern, type ShoreLantern } from './landscape/shore-lantern.ts';

interface Splash extends GroundPoint {
    readonly start: number;
}

const capacity = 256;
export class SwimEffects {
    private readonly scene: THREE.Scene;
    private readonly swimmers = new Set<string>();
    private readonly previous = new Map<string, PlayFrame['poses'][number]>();
    private readonly transform = new THREE.Matrix4();
    private pellet?: THREE.Mesh;
    private drops?: THREE.InstancedMesh;
    private pending?: string;
    private splash?: Splash;
    private lantern?: ShoreLantern;
    private lastTick = -1;

    constructor(scene: THREE.Scene) {
        this.scene = scene;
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
    show(items: readonly WorldObject[]) {
        this.lastTick = -1;
        if (this.pellet) {
            this.pellet.visible = false;
        }
        this.swimmers.clear();
        this.previous.clear();
        this.pending = undefined;
        this.splash = undefined;
        if (this.drops) {
            this.drops.visible = false;
        }
        for (const item of items) {
            if (item.swim) {
                this.swimmers.add(item.id);
            }
        }
    }
    release(id: string) {
        this.pending = id;
    }
    play(frame: SoloFrame, level: number, reduced = false) {
        this.lantern?.play(frame, level, reduced);
        this.showFood(frame);
        this.showWake(frame, level, reduced);
    }
    private showFood(frame: SoloFrame) {
        if (frame.food && this.swimmers.size) {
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
    private showWake(frame: SoloFrame, level: number, reduced: boolean) {
        if (reduced || !level || !this.swimmers.size) {
            if (this.drops) {
                this.drops.visible = false;
            }
            this.pending = undefined;
            this.splash = undefined;
            this.previous.clear();
            return;
        }
        if (frame.tick === this.lastTick && !this.pending && this.drops?.visible) {
            return;
        }
        if (frame.tick < this.lastTick) {
            this.previous.clear();
            this.splash = undefined;
        }
        this.lastTick = frame.tick;
        if (!this.drops) {
            // The scene owns this single fixed pool and disposes it with the terrain.
            this.drops = new THREE.InstancedMesh(
                new THREE.BoxGeometry(),
                new THREE.MeshBasicMaterial({ color: 0xcbfcff, transparent: true, opacity: .82, depthWrite: false }),
                capacity
            );
            this.drops.frustumCulled = false;
            this.scene.add(this.drops);
        }
        const mesh = this.drops;
        mesh.count = 0;
        if (this.pending) {
            const pose = frame.poses.find((p) => p.id === this.pending);
            if (pose) {
                this.splash = { x: pose.x, z: pose.z, start: frame.tick };
            }
            this.pending = undefined;
        }
        if (this.splash) {
            this.spray(mesh, (frame.tick - this.splash.start) / 60);
        }
        for (const pose of frame.poses) {
            if (!this.swimmers.has(pose.id)) {
                continue;
            }
            if (Math.hypot(pose.x - frame.camera.x, pose.z - frame.camera.z) > 30) {
                continue;
            }
            this.trail(mesh, pose, frame.tick);
            if (mesh.count >= capacity - 16) {
                break;
            }
        }
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
    }
    private spray(mesh: THREE.InstancedMesh, time: number) {
        const origin = this.splash!;
        if (time > 1.15) {
            this.splash = undefined;
            return;
        }
        for (let i = 0; i < 24; i++) {
            const angle = i * Math.PI / 12;
            const y = (3.2 + i % 5 * .5) * time - 4.9 * time * time;
            const radius = .28 + time * (1.2 + i % 3 * .45);
            const size = .09 * (1 - time * .7);
            const x = origin.x + Math.cos(angle) * radius;
            const z = origin.z + Math.sin(angle) * radius;
            this.transform.makeScale(size * 1.6, y > 0 ? size * 1.6 : .016, size).setPosition(x, Math.max(.02, y), z);
            mesh.setMatrixAt(mesh.count++, this.transform);
        }
    }
    private trail(mesh: THREE.InstancedMesh, pose: PlayFrame['poses'][number], tick: number) {
        const last = this.previous.get(pose.id);
        this.previous.set(pose.id, pose);
        if (pose.y >= 0) {
            return;
        }
        if (last && last.y >= 0) {
            this.splash = { x: pose.x, z: pose.z, start: tick };
        }
        const dx = last ? last.x - pose.x : 0;
        const dz = last ? last.z - pose.z : 0;
        const travel = Math.hypot(dx, dz);
        if (travel > .00001 && pose.y > -3) {
            for (let i = 0; i < 6; i++) {
                const lag = .15 + ((i + tick / 16) % 6) * .23;
                const side = lag * .42;
                for (const sign of [-1, 1]) {
                    const x = pose.x + (dx * lag + sign * dz * side) / travel;
                    const z = pose.z + (dz * lag - sign * dx * side) / travel;
                    this.transform.makeScale(.14, .012, .09).setPosition(x, .014, z);
                    mesh.setMatrixAt(mesh.count++, this.transform);
                }
            }
        }
        for (let i = 0; i < 4; i++) {
            const rise = ((tick + i * 17) % 68) / 68;
            const size = .034 + rise * .038;
            const x = pose.x - .65 * Math.cos(pose.yaw) + .16 * Math.sin(i + rise * 5);
            const z = pose.z + .65 * Math.sin(pose.yaw) + .2 * Math.cos(i);
            this.transform.makeScale(size, size, size).setPosition(x, pose.y * .7 * (1 - rise), z);
            mesh.setMatrixAt(mesh.count++, this.transform);
        }
    }
}
