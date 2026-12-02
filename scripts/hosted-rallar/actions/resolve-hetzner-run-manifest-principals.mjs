import { Either } from '../../../packages/shared/resilience/Either.ts';

/**
 * @typedef {object} HetznerRunManifestPrincipalFailure
 * @property {readonly string[]} missingAgentIds Agents the manifest names whose principal the map lacks.
 * @property {readonly string[]} invalidAgentIds Agents the map gives a principal id that is not a non-blank string free of `{`.
 */

// The grammar of `toPrincipalPlaceholder` in packages/shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts.
// The two must agree: a hosted manifest's recipes are written by that module and resolved by this one.
const principalPlaceholderPattern = /\{principal:([a-z0-9-]+)\}/g;

/**
 * The agent ids the manifest's recipes name as `{principal:<agentId>}`, each once, sorted.
 * @param {unknown} manifest
 * @returns {readonly string[]}
 */
export function toHetznerRunManifestPrincipalAgentIds(manifest) {
    const agentIds = toRecipeStrings(toManifestRecipes(manifest)).flatMap((value) =>
        [...value.matchAll(principalPlaceholderPattern)].map((match) => match[1])
    );
    return [...new Set(agentIds)].sort();
}

/**
 * The manifest with every `{principal:<agentId>}` in its recipes replaced by that agent's principal id. Map entries
 * for agents the manifest does not name are ignored.
 * @param {unknown} manifest
 * @param {Readonly<Record<string, unknown>>} principalIdsByAgentId
 * @returns {Either<HetznerRunManifestPrincipalFailure, unknown>}
 */
export function resolveHetznerRunManifestPrincipals(manifest, principalIdsByAgentId) {
    const agentIds = toHetznerRunManifestPrincipalAgentIds(manifest);
    const missingAgentIds = agentIds.filter((agentId) => !Object.hasOwn(principalIdsByAgentId, agentId));
    const invalidAgentIds = agentIds.filter((agentId) =>
        Object.hasOwn(principalIdsByAgentId, agentId) && !isPrincipalId(principalIdsByAgentId[agentId])
    );
    if (missingAgentIds.length > 0 || invalidAgentIds.length > 0) {
        return Either.ofLeft({ missingAgentIds, invalidAgentIds });
    }
    if (agentIds.length === 0) {
        return Either.ofRight(manifest);
    }
    const recipes = toResolvedValue(
        toManifestRecipes(manifest),
        (value) => value.replace(principalPlaceholderPattern, (_placeholder, agentId) => principalIdsByAgentId[agentId])
    );
    return Either.ofRight({ ...manifest, recipes });
}

function isPrincipalId(value) {
    return typeof value === 'string' && value.trim().length > 0 && !value.includes('{');
}

function toManifestRecipes(manifest) {
    return manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest.recipes : undefined;
}

function toRecipeStrings(value) {
    if (typeof value === 'string') {
        return [value];
    }
    if (value !== null && typeof value === 'object') {
        return Object.values(value).flatMap(toRecipeStrings);
    }
    return [];
}

function toResolvedValue(value, resolveText) {
    if (typeof value === 'string') {
        return resolveText(value);
    }
    if (Array.isArray(value)) {
        return value.map((item) => toResolvedValue(item, resolveText));
    }
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, toResolvedValue(item, resolveText)])
        );
    }
    return value;
}
