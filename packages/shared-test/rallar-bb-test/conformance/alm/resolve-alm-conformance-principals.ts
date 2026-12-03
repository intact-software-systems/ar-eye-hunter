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
    principalIdsByKey: Readonly<Partial<Record<string, string>>>
): RallarBlackBoxTestRecipe {
    const text = JSON.stringify(recipe);
    if (!text.includes('{principal:')) {
        return recipe;
    }
    // Read before substitution: a principal may itself be a placeholder, as a hosted manifest names each agent's.
    if (text.replace(PRINCIPAL_PLACEHOLDER_PATTERN, '').includes('{principal:')) {
        throw new Error(`${recipe.recipeId} names a principal placeholder that is not {principal:<key>}.`);
    }
    const resolved = text.replace(PRINCIPAL_PLACEHOLDER_PATTERN, (placeholder, key: string) => {
        const principalId = Object.hasOwn(principalIdsByKey, key) ? principalIdsByKey[key] : undefined;
        if (principalId === undefined) {
            throw new Error(`${recipe.recipeId} names ${placeholder}, which principalIdsByKey does not resolve.`);
        }
        return principalId;
    });
    return JSON.parse(resolved) as RallarBlackBoxTestRecipe;
}
