import type { AssetContainer, InstantiatedEntries } from '@babylonjs/core/assetContainer.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import { BoundedConcurrencyAdmission } from '../shared/resilience/bounded-concurrency-admission.ts';
import { Either } from '../shared/resilience/Either.ts';
import { toError } from '../shared/resilience/to-error.ts';

import type { Clip } from './model-blend.ts';
import type {
    InteractionMarker,
    ModelMotion,
    ModelMotionState
} from './model-motion.ts';
import { ModelPlayback } from './model-playback.ts';

interface ModelSource {
    readonly url: string;
    readonly lifetime: AbortController;
    readonly load: BoundedConcurrencyAdmission.PromotableAdmission<AssetContainer>;
    owners: number;
    container: AssetContainer | undefined;
    bytes: number;
}

export namespace SceneModels {
    export interface Budget {
        readonly budgetBytes: number;
        readonly estimatedBytes: ReadonlyMap<string, number>;
    }

    export interface Diagnostics {
        readonly retained: number;
        readonly idle: number;
        readonly pending: number;
        readonly estimatedBytes: number;
        readonly budgetBytes: number;
        readonly evictions: number;
    }
}

export class SceneModels {
    private readonly scene: Scene;
    private readonly fetch: typeof globalThis.fetch;
    private readonly budget: SceneModels.Budget;
    private readonly lifetime = new AbortController();
    private readonly admission = new BoundedConcurrencyAdmission({ maxConcurrent: 4 });
    private readonly sources = new Map<string, ModelSource>();
    private readonly instances = new Set<SceneModel>();
    private readonly onSceneDisposed = () => this.dispose();
    private estimatedBytes = 0;
    private evictions = 0;

    /** Direct URL loads without prepared estimates share live containers only. */
    constructor(
        scene: Scene,
        fetch: typeof globalThis.fetch,
        budget: SceneModels.Budget = { budgetBytes: 0, estimatedBytes: new Map() }
    ) {
        this.scene = scene;
        this.fetch = fetch;
        this.budget = budget;
        scene.onDisposeObservable.addOnce(this.onSceneDisposed);
    }

    attach(url: string, parent: TransformNode, signal?: AbortSignal): Promise<Either<Error, SceneModel>> {
        return this.read(url, signal, parent);
    }

    prefetch(url: string, signal: AbortSignal): Promise<Either<Error, true>> {
        return this.read(url, signal);
    }

    private read(url: string, signal: AbortSignal): Promise<Either<Error, true>>;
    private read(
        url: string,
        signal: AbortSignal | undefined,
        parent: TransformNode
    ): Promise<Either<Error, SceneModel>>;
    private async read(
        url: string,
        signal?: AbortSignal,
        parent?: TransformNode
    ): Promise<Either<Error, SceneModel | true>> {
        if (parent && parent.getScene() !== this.scene) {
            return Either.ofLeft(new Error('Model parent belongs to another scene'));
        }
        const lifetime = this.lifetime.signal;
        const cancellation = signal ? AbortSignal.any([signal, lifetime]) : lifetime;
        if (this.scene.isDisposed || parent?.isDisposed() || cancellation.aborted) {
            return Either.ofLeft(new DOMException('Attachment cancelled', 'AbortError'));
        }

        const source = this.reserve(url, parent ? 'preferred' : 'in-turn');
        const cancelled = Promise.withResolvers<undefined>();
        let waiting = true;
        const cancel = () => {
            if (waiting) {
                waiting = false;
                this.release(source);
                cancelled.resolve(undefined);
            }
        };
        cancellation.addEventListener('abort', cancel, { once: true });
        parent?.onDisposeObservable.addOnce(cancel);
        try {
            const container = await Promise.race([source.load.result, cancelled.promise]);
            if (!container || !waiting) {
                return Either.ofLeft(new DOMException('Attachment cancelled', 'AbortError'));
            }
            if (!parent) {
                return Either.ofRight(true);
            }

            const nodes = container.instantiateModelsToScene((name) => name, false, { doNotInstantiate: false });
            const model = new SceneModel(url, nodes, parent);
            this.instances.add(model);
            model.onDisposeObservable.addOnce(() => {
                this.instances.delete(model);
                this.release(source);
            });
            waiting = false;
            return Either.ofRight(model);
        }
        catch (error) {
            return Either.ofLeft(toError(error));
        }
        finally {
            cancellation.removeEventListener('abort', cancel);
            parent?.onDisposeObservable.removeCallback(cancel);
            if (waiting) {
                this.release(source);
            }
        }
    }

    private reserve(url: string, priority: BoundedConcurrencyAdmission.Priority): ModelSource {
        const current = this.sources.get(url);
        if (current) {
            current.owners++;
            if (priority === 'preferred') {
                current.load.prefer();
            }
            return current;
        }
        const lifetime = new AbortController();
        const load = this.admission.admitPromotable(() => this.readSource(url, lifetime.signal), priority);
        const source = { url, lifetime, load, owners: 1, container: undefined, bytes: 0 };
        this.sources.set(url, source);
        return source;
    }

    private release(source: ModelSource): void {
        if (--source.owners || this.sources.get(source.url) !== source) {
            return;
        }
        this.sources.delete(source.url);
        if (!source.container) {
            source.lifetime.abort();
            return;
        }
        // Map order records when each source most recently became idle.
        this.sources.set(source.url, source);
        this.trim();
    }

    private trim(): void {
        for (const [url, source] of this.sources) {
            if (this.estimatedBytes <= this.budget.budgetBytes) {
                return;
            }
            if (!source.owners && source.container) {
                this.sources.delete(url);
                this.estimatedBytes -= source.bytes;
                this.evictions++;
                source.container.dispose();
            }
        }
    }

    diagnostics(): SceneModels.Diagnostics {
        let idle = 0;
        let pending = 0;
        for (const source of this.sources.values()) {
            if (!source.owners) {
                idle++;
            }
            if (!source.container) {
                pending++;
            }
        }
        return {
            retained: this.sources.size - pending,
            idle,
            pending,
            estimatedBytes: this.estimatedBytes,
            budgetBytes: this.budget.budgetBytes,
            evictions: this.evictions
        };
    }

    private async readSource(url: string, signal: AbortSignal): Promise<AssetContainer> {
        signal.throwIfAborted();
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
        const source = this.sources.get(url)!;
        source.container = container;
        source.bytes = this.budget.estimatedBytes.get(url) ?? bytes.byteLength;
        this.estimatedBytes += source.bytes;
        this.trim();
        return container;
    }

    dispose(): void {
        this.scene.onDisposeObservable.removeCallback(this.onSceneDisposed);
        this.lifetime.abort();
        for (const model of this.instances) {
            model.dispose();
        }
        for (const source of this.sources.values()) {
            source.container?.dispose();
        }
        this.sources.clear();
        this.estimatedBytes = 0;
    }
}

export class SceneModel extends TransformNode {
    readonly nodes: InstantiatedEntries;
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
        this.playback = new ModelPlayback(nodes.animationGroups, this.joint('Chest'), this);
    }

    joint(name: string): TransformNode | undefined {
        for (const skeleton of this.nodes.skeletons) {
            const joint = skeleton.bones.find((bone) => bone.name === name)?.getTransformNode();
            if (joint) {
                return joint;
            }
        }
        return undefined;
    }

    get baseClip(): Clip | undefined {
        return this.playback.baseClip;
    }

    get clip(): Clip | undefined {
        return this.playback.clip;
    }

    get samples(): number {
        return this.playback.samples;
    }

    get interactionMarker(): InteractionMarker | undefined {
        return this.playback.interactionMarker;
    }

    /** An undefined motion redraws the last accepted pose without advancing playback. */
    update(motion: ModelMotion | undefined, poseIntervalSeconds = 0): void {
        if (!this.isDisposed()) {
            this.playback.update(motion, poseIntervalSeconds);
        }
    }

    startMotion(whole: ModelMotionState | undefined, layered?: ModelMotionState): boolean {
        const state = this.playback.layered && layered ? layered : whole;
        if (state) {
            return this.playback.restore(state);
        }
        this.update({ elapsedSeconds: 0, speed: 0 });
        return true;
    }

    resumeFrom(previous: SceneModel): boolean {
        if (this.isDisposed() || previous.isDisposed() || this.getScene() !== previous.getScene()) {
            return false;
        }
        return this.playback.resumeFrom(previous.playback);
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
