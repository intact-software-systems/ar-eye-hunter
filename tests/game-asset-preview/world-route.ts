import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import type { Engine } from '@babylonjs/core/Engines/engine.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { Scene } from '@babylonjs/core/scene.js';

import { AdaptiveModels } from '../../packages/game-assets/adaptive-models.ts';
import type { GameLayout } from '../../packages/game-assets/layout.ts';
import { ModelAreas } from '../../packages/game-assets/model-areas.ts';

import { followRoute, RouteCrowd } from './route-crowd.ts';

interface RoutePalette {
    readonly sky: Color3;
    readonly ground: Color3;
}

export namespace WorldRoute {
    export interface Config extends AdaptiveModels.Config {
        readonly arena: GameLayout;
        readonly vault: GameLayout;
        readonly actors: number;
    }
}

export class WorldRoute {
    private readonly sky: HemisphericLight;
    private readonly palettes: readonly RoutePalette[];
    readonly scene: Scene;
    readonly camera: FreeCamera;
    readonly models: AdaptiveModels;
    readonly areas: ModelAreas;
    readonly crowd: RouteCrowd;

    constructor(engine: Engine, config: WorldRoute.Config) {
        const scene = new Scene(engine);
        this.scene = scene;
        const camera = new FreeCamera('survey', new Vector3(0, 3, -18), scene);
        camera.minZ = 0.1;
        camera.maxZ = 46;
        camera.fov = 1.08;
        camera.rotation.x = .14;
        this.camera = camera;
        this.sky = new HemisphericLight('sky', new Vector3(.2, 1, .3), scene);
        this.sky.intensity = 1.6;
        this.palettes = [config.arena, config.vault].map(({ environment }) => ({
            sky: environment ? Color3.FromHexString(environment.sky) : Color3.White(),
            ground: environment ? Color3.FromHexString(environment.ground) : Color3.Black()
        }));
        const floor = MeshBuilder.CreateGround('ground', { width: 32, height: 96 }, scene);
        floor.position.z = 30;
        const slate = new StandardMaterial('slate', scene);
        slate.diffuseColor = Color3.FromHexString('#344151');
        floor.material = slate;
        this.models = new AdaptiveModels(scene, config);
        this.crowd = new RouteCrowd(this.models, config.actors);
        const names = ['West', 'Vault', 'East'];
        this.areas = new ModelAreas(
            scene,
            names.map((id, i) => ({
                id,
                layout: i === 1 ? config.vault : config.arena,
                origin: new Vector3(0, 0, i * 30),
                halfExtent: new Vector3(16, 7, 16),
                spanMetres: 30,
                onEnter: (root) => this.crowd.populate(root, i)
            })),
            { approachMetres: 6, exitMetres: 10 }
        );
    }

    advance(time: number, elapsedSeconds: number): void {
        followRoute(this.camera, time);
        const [arena, vault] = this.palettes;
        const interior = Math.max(0, 1 - Math.abs(this.camera.position.z - 30) / 20);
        Color3.LerpToRef(arena.sky, vault.sky, interior, this.sky.diffuse);
        Color3.LerpToRef(arena.ground, vault.ground, interior, this.sky.groundColor);
        this.sky.intensity = 1.6 - interior * .55;
        this.scene.clearColor.set(.11 - .08 * interior, .17 - .09 * interior, .25 - .14 * interior, 1);
        this.crowd.advance(time, elapsedSeconds);
        this.models.update(this.camera, elapsedSeconds, this.areas);
    }
}
