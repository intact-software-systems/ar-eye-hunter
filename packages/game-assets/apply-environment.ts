import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import type { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';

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
