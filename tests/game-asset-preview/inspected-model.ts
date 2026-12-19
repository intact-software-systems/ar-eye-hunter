import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

import { disposeSource, separateLinearMaps } from '../../packages/game-assets/three/model-resources.ts';

export async function readStudioModel(game: string, file: string, attachments: readonly string[]) {
    const model = await new GLTFLoader().loadAsync(`./${game}/${file}`);
    return new InspectedModel(model, attachments);
}

interface Surface {
    readonly mesh: THREE.Mesh;
    readonly material: THREE.MeshStandardMaterial;
    readonly flat: THREE.MeshBasicMaterial;
    readonly maps: ReadonlyMap<string, THREE.Texture>;
}

export class InspectedModel {
    readonly model: GLTF;
    readonly bounds: THREE.Box3;
    readonly skeleton: THREE.SkeletonHelper;
    readonly markers: THREE.Mesh[] = [];
    readonly maps = new Map<string, THREE.Texture>();
    readonly mixer: THREE.AnimationMixer;
    readonly surfaces: Surface[] = [];
    action: THREE.AnimationAction | undefined;

    constructor(model: GLTF, attachments: readonly string[]) {
        this.model = model;
        const { scene } = model;
        this.mixer = new THREE.AnimationMixer(scene);
        this.bounds = new THREE.Box3().setFromObject(scene, true);
        this.skeleton = new THREE.SkeletonHelper(scene);
        this.skeleton.renderOrder = 5;
        this.skeleton.setColors(new THREE.Color(0x75e4ce), new THREE.Color(0xffffff));
        if (!Array.isArray(this.skeleton.material)) {
            this.skeleton.material.depthTest = false;
        }
        separateLinearMaps(scene);
        const joints: THREE.Object3D[] = [];
        scene.traverse((node) => {
            // Three sanitizes and disambiguates display names, e.g. Grip.R can become GripR_1.
            const index = model.parser.associations.get(node)?.nodes;
            if (index !== undefined && attachments.includes(model.parser.json.nodes[index].name)) {
                joints.push(node);
            }
            if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) {
                const maps = toTextureMaps(node.material);
                for (const [label, map] of maps) {
                    this.maps.set(label, map);
                }
                this.surfaces.push({ mesh: node, material: node.material, flat: new THREE.MeshBasicMaterial(), maps });
            }
        });
        for (const joint of joints) {
            const marker = new THREE.Mesh(
                new THREE.OctahedronGeometry(.07),
                new THREE.MeshBasicMaterial({ color: 0xffa760, depthTest: false })
            );
            marker.renderOrder = 7;
            joint.add(marker);
            this.markers.push(marker);
        }
    }

    inspectSurface(label: string, wireframe: boolean) {
        for (const { mesh, material, flat, maps } of this.surfaces) {
            material.wireframe = wireframe;
            flat.wireframe = wireframe;
            flat.map?.dispose();
            flat.map = maps.get(label)?.clone() ?? null;
            if (flat.map) {
                flat.map.colorSpace = THREE.SRGBColorSpace;
                flat.needsUpdate = true;
            }
            mesh.material = flat.map ? flat : material;
        }
    }

    pose(name: string, progress: number) {
        this.mixer.stopAllAction();
        const clip = this.model.animations.find((clip) => clip.name === name);
        if (clip) {
            this.action = this.mixer.clipAction(clip).play();
            this.action.time = progress * clip.duration;
            this.mixer.update(0);
        }
    }

    dispose() {
        const { scene } = this.model;
        this.mixer.stopAllAction();
        this.mixer.uncacheRoot(scene);
        scene.removeFromParent();
        this.skeleton.removeFromParent();
        this.skeleton.geometry.dispose();
        for (const material of [this.skeleton.material].flat()) {
            material.dispose();
        }
        for (const { mesh, material, flat } of this.surfaces) {
            flat.map?.dispose();
            flat.dispose();
            mesh.material = material;
        }
        disposeSource(scene);
    }
}

function toTextureMaps(material: THREE.MeshStandardMaterial) {
    const maps = new Map<string, THREE.Texture>();
    if (material.map) {
        maps.set('Base colour', material.map);
    }
    if (material.normalMap) {
        maps.set('Normal', material.normalMap);
    }
    if (material.roughnessMap) {
        const packed = material.roughnessMap.source === material.aoMap?.source;
        maps.set(packed ? 'ORM' : 'Metallic roughness', material.roughnessMap);
    }
    if (material.aoMap && material.aoMap.source !== material.roughnessMap?.source) {
        maps.set('Occlusion', material.aoMap);
    }
    if (material.emissiveMap) {
        maps.set('Emission', material.emissiveMap);
    }
    return maps;
}
