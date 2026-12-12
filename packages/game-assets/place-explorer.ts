import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { AdaptiveModel, AdaptiveModels } from './adaptive-models.ts';
import { attachExplorerItem } from './explorer-outfit.ts';

/** Both games carry the same non-interactive locator in the explorer's palm. */
export function placeExplorer(
    models: AdaptiveModels,
    parent: TransformNode,
    id: 'rallar-explorer' | 'rallar-scout' = 'rallar-explorer'
): AdaptiveModel {
    const explorer = models.place(id, parent);
    const scene = parent.getScene();
    const light = MeshBuilder.CreateSphere('explorer-light', { diameter: 0.135, segments: 5 }, scene);
    light.position.y = 0.11;
    const material = attachExplorerItem(explorer, 'Grip.R', light);
    if (!material) {
        return explorer;
    }
    material.specularPower = 32;

    const redraw = scene.onBeforeRenderObservable;
    const observer = redraw.add(() => {
        if (!light.isEnabled()) {
            return;
        }
        const progress = explorer.model?.interactionMarker?.progress;
        const pulse = progress === undefined ? 0 : (1 - progress) ** 3;
        light.scaling.setAll(1 + pulse);
        material.diffuseColor.set(0.03 + 0.38 * pulse, 0.31, 0.28 - 0.24 * pulse);
        material.emissiveColor.set(0.02 + 0.48 * pulse, 0.33, 0.27 - 0.23 * pulse);
    });
    light.onDisposeObservable.addOnce(() => {
        redraw.remove(observer);
    });
    return explorer;
}
