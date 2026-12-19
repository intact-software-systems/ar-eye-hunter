import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

import { Either } from '../../shared/resilience/Either.ts';
import { toError } from '../../shared/resilience/to-error.ts';

import type { ModelLevel } from '../model-quality.ts';
import { disposeSource, separateLinearMaps } from './model-resources.ts';

interface ModelSource {
    readonly lifetime: AbortController;
    readonly result: Promise<Either<Error, Pick<GLTF, 'scene' | 'animations'>>>;
    owners: number;
}

export async function parseRigidModel(bytes: ArrayBuffer) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    return new GLTFLoader().parseAsync(bytes, '');
}

export namespace ThreeRigidModels {
    export interface Dependencies {
        readonly files: Readonly<Record<string, readonly ModelLevel[]>>;
        readonly baseUrl: string;
        readonly fetch: typeof globalThis.fetch;
        readonly parse: (bytes: ArrayBuffer) => Promise<Pick<GLTF, 'scene' | 'animations'>>;
    }
}

/** One pool per scene. Each signal owns its reservation through the instance's lifetime. */
export class ThreeRigidModels {
    private readonly dependencies: ThreeRigidModels.Dependencies;
    private readonly sources = new Map<string, ModelSource>();

    constructor(dependencies: ThreeRigidModels.Dependencies) {
        this.dependencies = dependencies;
    }

    async read(id: string, detail: number, signal: AbortSignal): Promise<Either<Error, RigidInstance>> {
        const { files } = this.dependencies;
        const level = Object.hasOwn(files, id) ? files[id][detail] : undefined;
        if (!level || signal.aborted) {
            return Either.ofLeft(
                signal.aborted ? new DOMException('Cancelled', 'AbortError') : new Error('Unknown model level')
            );
        }
        const source = this.reserve(level.file);
        let instance: RigidInstance | undefined;
        const release = () => {
            signal.removeEventListener('abort', cancel);
            this.release(level.file, source);
        };
        function cancel() {
            if (instance) {
                instance.dispose();
            }
            else {
                release();
            }
        }
        signal.addEventListener('abort', cancel, { once: true });
        const result = await source.result;
        if (signal.aborted) {
            return Either.ofLeft(new DOMException('Cancelled', 'AbortError'));
        }
        if (!result.right) {
            release();
            return Either.ofLeft(result.left!);
        }
        instance = new RigidInstance(result.right, release);
        return Either.ofRight(instance);
    }

    private reserve(file: string) {
        const existing = this.sources.get(file);
        if (existing) {
            existing.owners++;
            return existing;
        }
        const lifetime = new AbortController();
        const source = { lifetime, owners: 1, result: this.readSource(file, lifetime.signal) };
        this.sources.set(file, source);
        return source;
    }

    private release(file: string, source: ModelSource) {
        if (--source.owners === 0) {
            this.sources.delete(file);
            source.lifetime.abort();
            void source.result.then((result) => {
                if (result.right) {
                    disposeSource(result.right.scene);
                }
            });
        }
    }

    private async readSource(file: string, signal: AbortSignal): ModelSource['result'] {
        const { fetch, baseUrl, parse } = this.dependencies;
        try {
            const response = await fetch(baseUrl + file, { signal });
            if (!response.ok) {
                return Either.ofLeft(new Error(`Model ${file} returned HTTP ${response.status}`));
            }
            const bytes = await response.arrayBuffer();
            signal.throwIfAborted();
            const model = await parse(bytes);
            if (model.scene.getObjectByProperty('isSkinnedMesh', true)) {
                disposeSource(model.scene);
                return Either.ofLeft(new Error('Expected a rigid model'));
            }
            separateLinearMaps(model.scene);
            return Either.ofRight(model);
        }
        catch (error) {
            return Either.ofLeft(toError(error));
        }
    }
}

export class RigidInstance {
    readonly root: THREE.Group;
    private readonly mixer: THREE.AnimationMixer;
    private readonly clips: readonly THREE.AnimationClip[];
    private readonly materials = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
    private readonly release: () => void;
    private disposed = false;
    private action?: THREE.AnimationAction;

    constructor(model: Pick<GLTF, 'scene' | 'animations'>, release: () => void) {
        this.root = model.scene.clone();
        this.release = release;
        this.clips = model.animations;
        this.mixer = new THREE.AnimationMixer(this.root);
        this.root.traverse((node) => {
            if (node instanceof THREE.Mesh) {
                node.material = Array.isArray(node.material)
                    ? node.material.map((material) => this.cloneMaterial(material))
                    : this.cloneMaterial(node.material);
            }
        });
    }

    private cloneMaterial(original: THREE.Material) {
        if (!(original instanceof THREE.MeshStandardMaterial)) {
            return original;
        }
        const material = this.materials.get(original) ?? original.clone();
        this.materials.set(original, material);
        return material;
    }

    /** Sample the authored clip at the caller's normalized phase, including after a detail change. */
    pose(name: string, phase: number, tint: number) {
        const clip = this.clips.find((clip) => clip.name === name);
        if (this.disposed || !clip) {
            return false;
        }
        if (this.action?.getClip() !== clip) {
            this.mixer.stopAllAction();
            this.action = this.mixer.clipAction(clip).play();
        }
        this.action.time = phase * clip.duration;
        this.mixer.update(0);
        this.tint(tint);
        return true;
    }

    tint(colour: number) {
        if (this.disposed) {
            return;
        }
        for (const [original, material] of this.materials) {
            material.color.setHex(colour).multiply(original.color);
        }
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.root.removeFromParent();
        this.mixer.stopAllAction();
        this.mixer.uncacheRoot(this.root);
        for (const material of this.materials.values()) {
            material.dispose();
        }
        this.release();
    }
}
