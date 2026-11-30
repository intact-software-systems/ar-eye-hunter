import type { RallarBlackBoxTestRecipe } from '../../rallar-black-box-test-contracts.ts';

const PRINCIPAL_PLACEHOLDER_PATTERN = /\{principal:([a-z0-9-]+)\}/g;

/**
 * The placeholder a recipe writes where a principal id belongs, before any page has signed in: the lane names a cell's
 * role, the publication workload an agent's place in its room. Recipe creation substitutes it.
 */
export function toPrincipalPlaceholder(key: string): string {
    return `{principal:${key}}`;
}

/**
 * Substitutes every `{principal:<key>}` in the recipe. A placeholder naming a key the map lacks, or no key, throws:
 * the caller asked for a recipe whose principals it cannot name.
 */
export function resolveAlmConformancePrincipals(
    recipe: RallarBlackBoxTestRecipe,
    principalIdsByRole: Readonly<Partial<Record<string, string>>>
): RallarBlackBoxTestRecipe {
    const text = JSON.stringify(recipe);
    if (!text.includes('{principal:')) {
        return recipe;
    }
    const resolved = text.replace(PRINCIPAL_PLACEHOLDER_PATTERN, (placeholder, key: string) => {
        const principalId = Object.hasOwn(principalIdsByRole, key) ? principalIdsByRole[key] : undefined;
        if (principalId === undefined) {
            throw new Error(`${recipe.recipeId} names ${placeholder}, which principalIdsByRole does not resolve.`);
        }
        return principalId;
    });
    if (resolved.includes('{principal:')) {
        throw new Error(`${recipe.recipeId} names a principal placeholder that is not {principal:<key>}.`);
    }
    return JSON.parse(resolved) as RallarBlackBoxTestRecipe;
}
