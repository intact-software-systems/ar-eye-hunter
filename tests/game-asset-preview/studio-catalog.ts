import type { LayoutEnvironment } from '../../packages/game-assets/layout.ts';

import type { StudioAsset, StudioLayout } from './vite.config.ts';

declare const STUDIO_ASSETS: readonly (StudioAsset | StudioLayout)[];

export const catalog = STUDIO_ASSETS;

export function toTitle(id: string) {
    return id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ');
}

export function addEnvironments(select: HTMLSelectElement): ReadonlyMap<string, LayoutEnvironment> {
    const environments = new Map<string, LayoutEnvironment>();
    for (const asset of catalog) {
        if ('placements' in asset && asset.environment && !environments.has(asset.id)) {
            environments.set(asset.id, asset.environment);
            select.add(new Option(toTitle(asset.id), asset.id));
        }
    }
    return environments;
}
