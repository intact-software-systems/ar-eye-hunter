import type { AssetContainer, InstantiatedEntries } from '@babylonjs/core/assetContainer.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Node } from '@babylonjs/core/node.js';
import type { Scene } from '@babylonjs/core/scene.js';

import { Either } from '../shared/resilience/Either.ts';
import { SingleFlight } from '../shared/resilience/single-flight.ts';
import { toError } from '../shared/resilience/to-error.ts';

import type { ModelMotion } from './model-motion.ts';
import { ModelPlayback } from './model-playback.ts';

export class SceneModels {
    private readonly scene: Scene;
    private readonly fetch: typeof globalThis.fetch;
    private readonly lifetime = new AbortController();
    private readonly downloads = new SingleFlight<string, AssetContainer>();
    private readonly sources = new Map<string, AssetContainer>();
    private readonly instances = new Set<SceneModel>();
    private readonly onSceneDisposed = () => this.dispose();

    constructor(scene: Scene, fetch: typeof globalThis.fetch) {
        this.scene = scene;
        this.fetch = fetch;
        scene.onDisposeObservable.addOnce(this.onSceneDisposed);
    }

    async attach(url: string, parent: TransformNode, signal?: AbortSignal): Promise<Either<Error, SceneModel>> {
        if (parent.getScene() !== this.scene) {
            return Either.ofLeft(new Error('Model parent belongs to another scene'));
        }
        const lifetime = this.lifetime.signal;
        const cancellation = signal ? AbortSignal.any([signal, lifetime]) : lifetime;
        if (this.scene.isDisposed || parent.isDisposed() || cancellation.aborted) {
            return Either.ofLeft(new DOMException('Attachment cancelled', 'AbortError'));
        }

        const cancelled = Promise.withResolvers<undefined>();
        const cancel = () => cancelled.resolve(undefined);
        cancellation.addEventListener('abort', cancel, { once: true });
        parent.onDisposeObservable.addOnce(cancel);
        try {
            const source = this.sources.get(url) ?? this.downloads.run(url, () => this.readSource(url));
            const container = await Promise.race([source, cancelled.promise]);
            if (!container || parent.isDisposed() || cancellation.aborted) {
                return Either.ofLeft(new DOMException('Attachment cancelled', 'AbortError'));
            }

            const nodes = container.instantiateModelsToScene((name) => name, false, { doNotInstantiate: false });
            const model = new SceneModel(url, nodes, parent);
            this.instances.add(model);
            model.onDisposeObservable.addOnce(() => this.instances.delete(model));
            return Either.ofRight(model);
        }
        catch (error) {
            return Either.ofLeft(toError(error));
        }
        finally {
            cancellation.removeEventListener('abort', cancel);
            parent.onDisposeObservable.removeCallback(cancel);
        }
    }

    private async readSource(url: string): Promise<AssetContainer> {
        const { signal } = this.lifetime;
        const { fetch } = this;
        const [response, { LoadAssetContainerAsync }, { GLTFLoaderAnimationStartMode }] = await Promise.all([
            fetch(url, { signal }),
            import('@babylonjs/core/Loading/sceneLoader.js'),
            import('@babylonjs/loaders/glTF/glTFFileLoader.js'),
            import('@babylonjs/loaders/glTF/2.0/glTFLoader.js'),
            import('@babylonjs/core/Meshes/instancedMesh.js'),
            import('@babylonjs/core/Animations/animatable.js')
        ]);
        signal.throwIfAborted();
        if (!response.ok) {
            throw new Error(`${url} HTTP ${response.status}`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        signal.throwIfAborted();
        const container = await LoadAssetContainerAsync(bytes, this.scene, {
            pluginExtension: '.glb',
            pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } }
        });
        if (signal.aborted) {
            container.dispose();
            throw signal.reason;
        }
        this.sources.set(url, container);
        return container;
    }

    dispose(): void {
        this.scene.onDisposeObservable.removeCallback(this.onSceneDisposed);
        this.lifetime.abort();
        for (const model of this.instances) {
            model.dispose();
        }
        for (const container of this.sources.values()) {
            container.dispose();
        }
        this.sources.clear();
    }
}

export class SceneModel extends TransformNode {
    readonly nodes: InstantiatedEntries;
    readonly grip: TransformNode | undefined;
    private readonly authoredGripChildren: readonly Node[] | undefined;
    private readonly playback: ModelPlayback;

    constructor(url: string, nodes: InstantiatedEntries, parent: TransformNode) {
        super(url, parent.getScene());
        this.nodes = nodes;
        this.parent = parent;
        for (const root of nodes.rootNodes) {
            root.parent = this;
        }
        for (const mesh of this.getChildMeshes()) {
            mesh.isPickable = false;
            mesh.checkCollisions = false;
        }
        for (const skeleton of nodes.skeletons) {
            const grip = skeleton.bones.find((bone) => bone.name === 'Grip.R')?.getTransformNode();
            if (grip) {
                this.grip = grip;
                this.authoredGripChildren = grip.getChildren();
                break;
            }
        }
        this.playback = new ModelPlayback(nodes.animationGroups);
    }

    get clip(): string | undefined {
        return this.playback.clip;
    }

    get samples(): number {
        return this.playback.samples;
    }

    update(motion: ModelMotion, poseIntervalSeconds = 0): void {
        if (!this.isDisposed()) {
            this.playback.update(motion, poseIntervalSeconds);
        }
    }

    /** Transfer playback and held items before disposing the previous level of detail. */
    resumeFrom(previous: SceneModel): boolean {
        if (this.isDisposed() || previous.isDisposed() || this.getScene() !== previous.getScene()) {
            return false;
        }
        if (Boolean(this.grip) !== Boolean(previous.grip) || !this.playback.resumeFrom(previous.playback)) {
            return false;
        }
        if (previous.grip && this.grip) {
            for (const item of previous.grip.getChildren()) {
                if (!previous.authoredGripChildren?.includes(item)) {
                    item.parent = this.grip;
                }
            }
        }
        return true;
    }

    // A parent's recursive material disposal must stop here. The scene cache owns all shared materials.
    override dispose(): void {
        if (this.isDisposed()) {
            return;
        }
        this.nodes.dispose();
        super.dispose();
    }
}
