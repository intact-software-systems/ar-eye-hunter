import * as THREE from 'three';

import type { Terrain } from '../../../terrain/landscapes.ts';
import { terrainCell } from '../../../terrain/voxel-world.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import { disposeTree } from '../../dispose-tree.ts';
import { EffectMarks } from '../../world-effect/effect-marks.ts';

interface SmokeView {
    readonly workshop?: CreationMesh;
    readonly level: number;
    readonly reduced: boolean;
    readonly terrain: Terrain | undefined;
}

interface Plume {
    readonly seconds: number;
    readonly count: number;
    readonly clearance: number;
}

const rise = 2.1;
const drift = 1.04;

export class ChimneySmoke {
    private readonly scene: THREE.Scene;
    private readonly chimneys: CreationMesh[] = [];
    private smoke?: EffectMarks;

    constructor(scene: THREE.Scene) {
        this.scene = scene;
    }

    show(drawings: Iterable<CreationMesh>) {
        this.reset();
        this.chimneys.length = 0;
        for (const drawing of drawings) {
            if (drawing.item.villagePart === 'Chimney') {
                this.chimneys.push(drawing);
            }
        }
    }

    reset() {
        if (this.smoke) {
            this.smoke.removeFromParent();
            disposeTree(this.smoke);
            this.smoke = undefined;
        }
    }

    play(tick: number, camera: THREE.Vector3Like, view: SmokeView) {
        if (this.smoke) {
            this.smoke.visible = false;
            this.smoke.count = 0;
        }
        const limit = view.level ? 8 : 4;
        let burning = 0;
        const mill = view.workshop?.root;
        if (mill?.visible && mill.position.distanceToSquared(camera) <= 48 ** 2) {
            for (const [x, y] of [[-1.2, 2.8], [.8, 2.6]]) {
                const opening = mill.localToWorld(new THREE.Vector3(x, y, 0));
                if (this.emit({ opening, camera, view, tick, scale: 1 })) {
                    burning++;
                }
            }
        }
        for (const chimney of this.chimneys) {
            if (!chimney.root.visible || chimney.root.position.distanceToSquared(camera) > 48 ** 2) {
                continue;
            }
            const bounds = chimney.drawingBounds();
            if (bounds.isEmpty()) {
                continue;
            }
            const opening = bounds.getCenter(new THREE.Vector3());
            opening.y = bounds.max.y;
            const scale = Math.min(1.6, chimney.root.scale.y);
            if (this.emit({ opening, camera, view, tick, scale }) && ++burning === limit) {
                break;
            }
        }
        if (this.smoke?.count) {
            this.smoke.visible = true;
            this.smoke.finish();
        }
    }

    private emit(
        { opening, camera, view, tick, scale }: {
            readonly opening: THREE.Vector3;
            readonly camera: THREE.Vector3Like;
            readonly view: SmokeView;
            readonly tick: number;
            readonly scale: number;
        }
    ) {
        const clearance = computeClearance(camera, opening, scale);
        if (!clearance || covered(view.terrain, opening)) {
            return false;
        }
        const seconds = view.reduced ? 0 : tick / 60;
        this.plume(opening, scale, { seconds, count: view.reduced || !view.level ? 4 : 8, clearance });
        return true;
    }

    private plume(opening: THREE.Vector3, scale: number, { seconds, count, clearance }: Plume) {
        if (!this.smoke) {
            this.smoke = new EffectMarks();
            this.smoke.count = 0;
            this.smoke.material.transparent = true;
            this.smoke.material.depthWrite = false;
            this.smoke.material.opacity = .42;
            this.scene.add(this.smoke);
        }
        for (let i = 0; i < count; i++) {
            const age = (seconds * .24 + (i + .3) / count) % 1;
            const offset = age * age * drift + .12 * age * Math.sin(7 * age + seconds);
            const x = opening.x + scale * offset;
            const y = opening.y + scale * (.06 + age * rise);
            const z = opening.z + scale * .13 * age * Math.sin(i * 2.4 + seconds);
            const radius = clearance * scale * (.16 + .36 * age) * (1 - THREE.MathUtils.smoothstep(age, .72, 1));
            this.smoke.dot(i % 2 ? 0xf9f0dc : 0xe4ded3, [x, y, z], [radius, radius * .84, radius]);
        }
    }
}

function computeClearance(camera: THREE.Vector3Like, opening: THREE.Vector3, scale: number) {
    const age = THREE.MathUtils.clamp((camera.y - opening.y) / (rise * scale), 0, 1);
    const dx = camera.x - opening.x - drift * age * age * scale;
    const dy = camera.y - opening.y - rise * age * scale;
    return THREE.MathUtils.smoothstep(Math.hypot(dx, dy, camera.z - opening.z), 1.1, 2.1);
}

function covered(terrain: Terrain | undefined, { x, y, z }: THREE.Vector3) {
    if (!terrain) {
        return y < -3.41;
    }
    return terrainCell(terrain, { x: Math.floor(x), y: Math.floor(y + .001), z: Math.floor(z) }) !== 'Air';
}
