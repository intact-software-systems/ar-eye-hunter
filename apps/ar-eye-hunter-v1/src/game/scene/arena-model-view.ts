import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type { ArenaLayoutSpec, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import type { CappedFrameLoop } from '@shared/resilience/timing/capped-frame-loop.ts';
import { AdaptiveModels, type AdaptiveModel } from '../../../../../packages/game-assets/adaptive-models.ts';
import type { ModelQuality } from '../../../../../packages/game-assets/model-quality.ts';
import { placeExplorer } from '../../../../../packages/game-assets/place-explorer.ts';

import { createArenaWorld, type ArenaShadows } from './arena-world-view.ts';

interface PreviewInput {
    readonly scene: Scene;
    readonly models: AdaptiveModels;
    readonly spawn: Vec3Tuple;
    readonly shadows: ArenaShadows;
}

interface Walker {
    readonly root: TransformNode;
    readonly explorer: AdaptiveModel;
}

const maxMotionStepSeconds = 0.1;
const entranceSeconds = 1.6;

export namespace ArenaModelView {
    export interface Input {
        readonly scene: Scene;
        readonly layout: ArenaLayoutSpec;
        readonly previewSpawn: Vec3Tuple | undefined;
        readonly quality: ModelQuality | undefined;
        readonly nowMs: () => number;
        readonly frameLoop: CappedFrameLoop;
    }
}

export class ArenaModelView {
    readonly models: AdaptiveModels;
    private readonly nowMs: () => number;
    private readonly frameLoop: CappedFrameLoop;
    private preview: ArenaPreview | undefined;
    private lastDrawMs: number;
    private nextDiagnosticsMs = 0;
    private quality: ModelQuality;

    constructor({ scene, layout, previewSpawn, quality = 'auto', nowMs, frameLoop }: ArenaModelView.Input) {
        this.nowMs = nowMs;
        this.lastDrawMs = nowMs();
        this.quality = quality;
        this.frameLoop = frameLoop;
        this.models = new AdaptiveModels(scene, {
            files: import.meta.env.GAME_ASSET_FILES ?? {},
            baseUrl: import.meta.env.BASE_URL,
            quality,
            fetch: globalThis.fetch,
            requestRedraw: this.redraw
        });
        const shadows = createArenaWorld({
            scene,
            layout,
            lanes: import.meta.env.GAME_ASSET_LAYOUTS?.['arena-lanes'],
            models: this.models,
            nowMs
        });
        if (previewSpawn) {
            this.preview = new ArenaPreview({ scene, models: this.models, spawn: previewSpawn, shadows });
        }
    }

    chooseQuality(quality: ModelQuality = 'auto'): void {
        if (quality !== this.quality) {
            this.quality = quality;
            this.models.setQuality(quality);
            this.redraw();
        }
    }

    advance(camera: Camera, preview: boolean, terminal: boolean): boolean {
        const now = this.nowMs();
        const elapsedSeconds = Math.max(0, (now - this.lastDrawMs) / 1000);
        this.lastDrawMs = now;
        if (this.preview && !preview) {
            this.preview.dispose();
            this.preview = undefined;
            this.nextDiagnosticsMs = 0;
        }
        const walking = this.preview?.advance(elapsedSeconds) ?? false;
        this.models.observeLiveDraw(preview || terminal ? undefined : now);
        this.models.update(camera, terminal ? 0 : Math.min(maxMotionStepSeconds, elapsedSeconds));
        return walking;
    }

    writeDiagnostics(canvas: HTMLCanvasElement, settled: boolean): void {
        if (this.lastDrawMs >= this.nextDiagnosticsMs || settled) {
            canvas.dataset.arenaModels = JSON.stringify(this.models.diagnostics());
            this.nextDiagnosticsMs = this.lastDrawMs + 250;
        }
    }

    private readonly redraw = (): void => {
        this.nextDiagnosticsMs = 0;
        this.frameLoop.invalidate();
    };
}

class ArenaPreview {
    private readonly walkers: Walker[];
    private remainingSeconds = entranceSeconds;

    constructor({ scene, models, spawn: [x, , z], shadows }: PreviewInput) {
        this.walkers = [[3.05, 7.45], [-0.4, 11.9]].map(([side, depth], index) => {
            const root = new TransformNode('concourse-' + index, scene);
            root.position.set(x + side, 0, z + depth);
            root.rotation.y = Math.PI + (index === 0 ? 0.49 : -0.75);
            const explorer = placeExplorer(models, root);
            shadows.attach(explorer, root, 1.55);
            return { root, explorer };
        });
    }

    // The short entrance runs only once, after a walker arrives, then yields the idle frame.
    advance(elapsedSeconds: number): boolean {
        const leader = this.walkers.find(({ explorer }) => explorer.model?.isEnabled());
        // Loading time must not skip the greeting. After it starts, slow frames must not prolong the entrance.
        const starting = this.remainingSeconds === entranceSeconds;
        const limit = starting ? maxMotionStepSeconds : this.remainingSeconds;
        const step = leader ? Math.min(limit, elapsedSeconds) : 0;
        const greeting = step > 0 && starting ? leader?.explorer : undefined;
        for (const { root, explorer } of this.walkers) {
            root.position.x += Math.sin(root.rotation.y) * 1.5 * step;
            root.position.z += Math.cos(root.rotation.y) * 1.5 * step;
            explorer.update({
                elapsedSeconds: step,
                speed: 1.5,
                action: explorer === greeting ? 'Interact' : undefined
            });
        }
        this.remainingSeconds -= step;
        return !!leader && this.remainingSeconds > 0;
    }

    dispose(): void {
        for (const { root } of this.walkers) {
            root.dispose();
        }
    }
}
