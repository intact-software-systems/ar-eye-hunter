import { Engine } from '@babylonjs/core/Engines/engine.js';
import '@babylonjs/core/Engines/Extensions/engine.rawTexture.js';
import '@babylonjs/core/Materials/Textures/baseTexture.polynomial.js';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import type { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { RawCubeTexture } from '@babylonjs/core/Materials/Textures/rawCubeTexture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { SphericalPolynomial } from '@babylonjs/core/Maths/sphericalPolynomial.js';
import type { Scene } from '@babylonjs/core/scene.js';

import {
    createEnvironmentCube,
    environmentCubeSize,
    environmentIntensity
} from './environment-cube.ts';
import type { LayoutEnvironment } from './layout.ts';

/** Leave the scene's neutral light defaults intact for layouts without a palette. */
export function applyEnvironment(
    hemisphere: HemisphericLight,
    key: DirectionalLight,
    environment: LayoutEnvironment | undefined
): void {
    if (environment) {
        hemisphere.diffuse = Color3.FromHexString(environment.sky);
        hemisphere.groundColor = Color3.FromHexString(environment.ground);
        key.diffuse = Color3.FromHexString(environment.key);
    }
}

/** Owns only the reflection texture installed into a vacant scene. */
export class EnvironmentReflections {
    private readonly scene: Scene;
    private readonly texture: RawCubeTexture;
    private readonly previousIntensity: number;

    static start(scene: Scene, environment: LayoutEnvironment): EnvironmentReflections | undefined {
        const engine = scene.getEngine();
        const caps = engine.getCaps();
        if (
            scene.environmentTexture || engine.version < 2 || !caps.textureLOD ||
            caps.maxCubemapTextureSize < environmentCubeSize
        ) {
            return undefined;
        }
        return new EnvironmentReflections(scene, environment);
    }

    private constructor(scene: Scene, environment: LayoutEnvironment) {
        this.scene = scene;
        this.previousIntensity = scene.environmentIntensity;
        this.texture = new RawCubeTexture(
            scene,
            createEnvironmentCube(environment),
            environmentCubeSize,
            Engine.TEXTUREFORMAT_RGBA,
            Engine.TEXTURETYPE_UNSIGNED_BYTE,
            true
        );
        this.texture.gammaSpace = false;
        // The hemisphere already supplies diffuse light. Skip Babylon's irradiance readback.
        this.texture.sphericalPolynomial = new SphericalPolynomial();
        scene.environmentIntensity = environmentIntensity;
        scene.environmentTexture = this.texture;
    }

    dispose(): void {
        if (this.scene.environmentTexture === this.texture) {
            this.scene.environmentIntensity = this.previousIntensity;
            this.scene.environmentTexture = null;
        }
        this.texture.dispose();
    }
}
