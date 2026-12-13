import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { AdaptiveModel, AdaptiveModels } from '../../packages/game-assets/adaptive-models.ts';
import { placeExplorer } from '../../packages/game-assets/place-explorer.ts';

export const circuitSeconds = 15;

export function followRoute(camera: FreeCamera, seconds: number): void {
    const phase = 2 * Math.PI * seconds / circuitSeconds + 0.35;
    camera.position.z = 30 - 48 * Math.cos(phase);
    camera.position.x = 2.5 * Math.sin(phase * 2);
    camera.rotation.y = Math.PI / 2 * (1 - Math.tanh(9 * Math.sin(phase)));
}

interface Walker {
    readonly feet: TransformNode;
    readonly model: AdaptiveModel;
    readonly x: number;
    readonly z: number;
    readonly shift: number;
}

export class RouteCrowd {
    private readonly walkers = new Set<Walker>();
    private readonly models: AdaptiveModels;
    private time = 0;
    private elapsedSeconds = 0;
    readonly count: number;

    constructor(models: AdaptiveModels, count: number) {
        this.models = models;
        this.count = count;
    }

    populate(root: TransformNode, region: number): void {
        for (let i = region; i < this.count; i += 3) {
            const feet = new TransformNode('actor' + i, root.getScene());
            feet.parent = root;
            // Walk a 5 by 7 grid in a coprime stride so small groups spread out.
            const cell = Math.floor(i / 3) * 17 % 35;
            const walker = {
                feet,
                model: placeExplorer(this.models, feet),
                x: ((cell % 5 + 2) % 5 - 2) * 4,
                z: (Math.floor(cell / 5) + 3) % 7 * 3.6 - 10.8,
                shift: i * 1.63
            };
            this.walkers.add(walker);
            this.move(walker);
            feet.onDisposeObservable.addOnce(() => this.walkers.delete(walker));
        }
    }

    advance(time: number, elapsedSeconds: number): void {
        this.time = time;
        this.elapsedSeconds = elapsedSeconds;
        for (const walker of this.walkers) {
            this.move(walker);
        }
    }

    private move(walker: Walker): void {
        const angle = this.time + walker.shift;
        walker.feet.position.set(walker.x + 1.5 * Math.sin(angle), 0, walker.z + 1.5 * Math.cos(angle));
        walker.feet.rotation.y = angle + Math.PI / 2;
        walker.model.update({ speed: 1.5, elapsedSeconds: this.elapsedSeconds });
    }
}
