import { parseRigidModel, type ThreeRigidModels } from '../../../../packages/game-assets/three/three-rigid-models.ts';

// Vite inlines the full index at every reference. Keep one copy for the scene, beacon and pack choices.
export const modelSource: Omit<ThreeRigidModels.Dependencies, 'fetch'> = {
    files: import.meta.env.GAME_ASSET_FILES ?? {},
    baseUrl: import.meta.env.BASE_URL,
    parse: parseRigidModel
};
