import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toControllerAgentIds, type HetznerDistributedManifestEntry } from './hetzner-manifest-entry.ts';

interface RecipeRole {
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly agentCount: number;
}

export function toAgentIdsByRecipeId(roles: readonly RecipeRole[]): Readonly<Record<string, readonly string[]>> {
    const agentIds = toControllerAgentIds(roles.reduce((sum, role) => sum + role.agentCount, 0));
    const assignments: Record<string, readonly string[]> = {};
    let first = 0;
    for (const { recipe, agentCount } of roles) {
        assignments[recipe.recipeId] = agentIds.slice(first, first + agentCount);
        first += agentCount;
    }
    return assignments;
}

export function toRoleMapEntry(
    entry: HetznerDistributedManifestEntry,
    roles: Readonly<Record<string, readonly string[]>>
): HetznerDistributedManifestEntry {
    return {
        ...entry,
        manifest: {
            ...entry.manifest,
            recipes: entry.manifest.recipes.map((selection) => ({ ...selection, role: selection.recipeId })),
            targetPolicy: { mode: 'role-map', roles, expectedParticipantCount: entry.agentCount }
        }
    };
}
