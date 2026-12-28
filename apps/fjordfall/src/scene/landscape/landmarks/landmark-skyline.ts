import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { Terrain } from '../../../terrain/landscapes.ts';
import {
    chunkKey,
    columnEdits,
    terrainCell
} from '../../../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../../../world/fjord-world.ts';
import {
    computeFootprint,
    overlaps,
    type Footprint
} from '../../../world/geometry/footprint.ts';
import { createFogHalo } from '../fog-lamps.ts';
import {
    createLandmark,
    type FjordLandmark,
    type LandmarkAssembly
} from './fjord-landmarks.ts';

interface Site {
    readonly name: FjordLandmark;
    readonly x: number;
    readonly z: number;
    readonly scale: number;
    readonly yaw: number;
    readonly lift?: number;
    readonly tint?: number;
}

interface Scenery extends LandmarkAssembly {
    readonly area: Footprint;
    readonly chunk: string;
    readonly paint: THREE.MeshStandardMaterial;
    readonly shadow: THREE.MeshDepthMaterial;
    readonly speed: number;
    readonly waterfall: boolean;
    readonly halo: ReturnType<typeof createFogHalo> | undefined;
    clear: boolean;
}

const sites: Record<Terrain['landscape'], readonly Site[]> = {
    Fjordfall: [
        { name: 'Waterfall', x: -2.9, z: -10.2, scale: 1.03, yaw: .24 },
        { name: 'FrostPine', x: -3.72, z: -5.57, scale: 1.52, yaw: .2, tint: 0x52a674 },
        { name: 'FrostPine', x: -.94, z: -5.94, scale: 1.03, yaw: .15, tint: 0x63ab77 },
        { name: 'FrostPine', x: -1.34, z: -4.84, scale: .68, yaw: .35, tint: 0x91b265 },
        { name: 'Cabin', x: 3.25, z: -5.5, scale: .51, yaw: -.42 },
        { name: 'Cabin', x: 5.5, z: -5.75, scale: .45, yaw: -.2 }
    ],
    Archipelago: [
        { name: 'Lighthouse', x: -2.3, z: -6, scale: .46, yaw: .32 },
        { name: 'Boathouse', x: 2.4, z: -5.35, scale: .57, yaw: -.35 },
        { name: 'Mooring', x: 1.4, z: -3.65, scale: .68, yaw: 0 },
        { name: 'Mooring', x: 3.1, z: -3.7, scale: .68, yaw: 0 }
    ],
    Highlands: [
        { name: 'Cairn', x: 2.3, z: -5.38, scale: 1.66, yaw: -.25 },
        { name: 'Cairn', x: -2.7, z: -5.8, scale: 1.1, yaw: .4 },
        { name: 'Heather', x: 1.55, z: -4, scale: 1.12, yaw: 0 },
        { name: 'Heather', x: 3.16, z: -4.32, scale: .9, yaw: .2 },
        { name: 'Heather', x: -2.05, z: -4.5, scale: .95, yaw: -.2 }
    ],
    Snowlands: [
        { name: 'SnowCabin', x: 2.25, z: -5.17, scale: .62, yaw: -.38 },
        { name: 'FrostPine', x: -2.45, z: -5.75, scale: 1.4, yaw: .1 },
        { name: 'FrostPine', x: -3.55, z: -4.6, scale: .91, yaw: .5 },
        { name: 'Lantern', x: -1.1, z: -4, scale: .72, yaw: .2 },
        { name: 'FrostPine', x: 4.6, z: -5.9, scale: 1.28, yaw: -.5 }
    ],
    Grasslands: [
        { name: 'Windmill', x: 2.08, z: -5.79, scale: .51, yaw: -.18 },
        { name: 'Barn', x: -2.26, z: -3.38, scale: .46, yaw: .34 },
        { name: 'Fence', x: 3.36, z: -4.14, scale: .5, yaw: -.24 }
    ],
    'Sky Islands': [
        { name: 'Ruin', x: -2.3, z: -5.5, scale: .45, yaw: .3, lift: .9 },
        { name: 'Cloud', x: -2.92, z: -5.4, scale: .55, yaw: .2, lift: .84 },
        { name: 'Turbine', x: 2.16, z: -5.8, scale: .419, yaw: -.15, lift: .29 },
        { name: 'Cloud', x: 2.51, z: -5.56, scale: .57, yaw: 0, lift: .21 }
    ],
    'Blank world': []
};

export namespace LandmarkSkyline {
    export interface View {
        readonly camera: THREE.Vector3;
        readonly chunks: ReadonlyMap<string, GroundPoint>;
        readonly seconds: number;
        readonly reduced: boolean;
        readonly level: number;
    }
}

export class LandmarkSkyline {
    readonly root = new THREE.Group();
    private readonly models: ThreeRigidModels;
    private readonly refresh: () => void;
    private readonly scenery: Scenery[] = [];
    private terrain?: Terrain;
    private lifetime?: AbortController;
    private clearings: Footprint[] = [];

    constructor(models: ThreeRigidModels, refresh: () => void) {
        this.models = models;
        this.refresh = refresh;
    }

    async open(terrain: Terrain | undefined) {
        if (this.terrain === terrain) {
            return;
        }
        const previous = this.terrain;
        this.terrain = terrain;
        // Designed maps own their starting area, including painted surfaces and planted trees.
        if (!terrain || terrain.generation || !sites[terrain.landscape].length) {
            this.close();
            return;
        }
        if (this.lifetime && previous?.landscape === terrain.landscape) {
            this.updateClearings();
            return;
        }
        this.close();
        this.lifetime = new AbortController();
        const { signal } = this.lifetime;
        const { right } = await this.models.read('fjord-landmarks', 0, signal);
        if (signal.aborted || !right) {
            return;
        }
        for (const site of sites[terrain.landscape]) {
            const landmark = createScenery(right.root, site);
            if (!landmark) {
                continue;
            }
            this.scenery.push(landmark);
            this.root.add(landmark.root);
        }
        this.updateClearings();
        this.refresh();
    }

    reserve(objects: readonly WorldObject[]) {
        this.clearings = this.lifetime ? objects.map((item) => computeFootprint(item)) : [];
        this.updateClearings();
    }

    private updateClearings() {
        for (const site of this.scenery) {
            site.clear = !!this.terrain && clearGround(this.terrain, site) &&
                !this.clearings.some((box) => overlaps(site.area, box));
        }
    }

    draw(view: LandmarkSkyline.View | undefined) {
        this.root.visible = !!view;
        if (!view) {
            return;
        }
        const { camera, seconds, level, reduced } = view;
        for (const { root, rotor, halo, area, paint, shadow, speed, clear, chunk } of this.scenery) {
            const distance = Math.hypot(camera.x - area.x, camera.z - area.z);
            const near = THREE.MathUtils.smoothstep(distance, 3.3, 6.5);
            const far = 1 - THREE.MathUtils.smoothstep(distance, 24, 30);
            paint.opacity = near * far;
            shadow.opacity = paint.opacity;
            root.visible = clear && paint.opacity > 0 && view.chunks.has(chunk);
            if (halo) {
                halo.material.uniforms.density.value = (this.terrain?.fog ?? 0) / 1000 * paint.opacity;
            }
            if (rotor) {
                rotor.rotation.z = .59 - (reduced || !level ? 0 : speed * seconds);
            }
        }
    }

    private close() {
        this.lifetime?.abort();
        this.lifetime = undefined;
        this.root.clear();
        this.clearings = [];
        for (const item of this.scenery) {
            item.paint.dispose();
            item.shadow.dispose();
            item.halo?.geometry.dispose();
            item.halo?.material.dispose();
        }
        this.scenery.length = 0;
    }

    dispose() {
        this.close();
        this.root.removeFromParent();
    }
}

function createScenery(source: THREE.Group, site: Site): Scenery | undefined {
    const landmark = createLandmark(source, site.name);
    if (!landmark) {
        return;
    }
    const { root } = landmark;
    root.position.set(site.x, site.lift ?? 0, site.z);
    root.rotation.y = site.yaw;
    root.scale.setScalar(site.scale);
    const paint = createLandmarkPaint(site);
    const shadow = createLandmarkDepth();
    root.traverse((node) => {
        if (node instanceof THREE.Mesh) {
            node.material = paint;
            node.customDepthMaterial = shadow;
            node.castShadow = true;
            node.raycast = () => {};
        }
    });
    const bounds = new THREE.Box3().setFromObject(root);
    const radius = landmark.rotor ? 3.2 * site.scale : 0;
    const width = 2 * Math.max(site.x - bounds.min.x, bounds.max.x - site.x, radius);
    const depth = 2 * Math.max(site.z - bounds.min.z, bounds.max.z - site.z);
    const area = { x: site.x, z: site.z, width, depth, yaw: 0 };
    const halo = site.name === 'Lantern' ? createFogHalo(new THREE.Color(0xff9c39), { value: 0 }) : undefined;
    if (halo) {
        halo.position.set(.457, 1.87, 0);
        root.add(halo);
    }
    return {
        ...landmark,
        halo,
        paint,
        shadow,
        area,
        clear: false,
        chunk: chunkKey(site.x, site.z),
        waterfall: site.name === 'Waterfall',
        speed: site.name === 'Windmill' ? .74 : 1.25
    };
}

function createLandmarkDepth() {
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    // Packed depth ignores opacity. Share one stable threshold per shadow texel so overlapping faces fade together.
    depth.onBeforeCompile = (shader) => {
        shader.fragmentShader = 'uniform float opacity;\n' + shader.fragmentShader.replace(
            '#include <alphatest_fragment>',
            `
            float coverage = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
            if (coverage >= opacity) discard;
            `
        );
    };
    return depth;
}

function createLandmarkPaint(site: Site) {
    const paint = new THREE.MeshStandardMaterial({
        color: site.tint ?? 0xffffff,
        vertexColors: true,
        side: THREE.DoubleSide,
        transparent: true,
        forceSinglePass: true
    });
    // The kit uses gold paint for glazing and highlights. Only the suspended lantern also scatters light.
    paint.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `
            if(diffuseColor.r>.94 && diffuseColor.g>.34 && diffuseColor.g<.61 && diffuseColor.b<.05){
                totalEmissiveRadiance += vec3(.74,.34,.045);
            }
        `
        );
    };
    return paint;
}

function clearGround(terrain: Terrain, { area, waterfall }: Scenery) {
    for (let x = Math.floor(area.x - area.width / 2); x < area.x + area.width / 2; x++) {
        for (let z = Math.floor(area.z - area.depth / 2); z < area.z + area.depth / 2; z++) {
            if (columnEdits(terrain, x, z).length) {
                return false;
            }
            const base = terrainCell(terrain, { x, y: -1, z });
            if (
                (waterfall ? base !== 'Water' : base !== 'Grass' && base !== 'Snow') ||
                terrainCell(terrain, { x, y: 0, z }) !== 'Air'
            ) {
                return false;
            }
        }
    }
    return true;
}
