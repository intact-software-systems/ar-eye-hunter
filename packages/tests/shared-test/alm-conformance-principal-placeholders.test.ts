import { describe, expect, it } from 'vitest';

import {
    resolveAlmConformancePrincipals,
    toPrincipalPlaceholder
} from '@shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

function createGrantingRecipe(principalIds: readonly string[]): RallarBlackBoxTestRecipe {
    return {
        schemaVersion: 1,
        recipeId: 'granting-owner',
        commands: principalIds.map((principalId, index) => ({
            kind: 'http.request',
            commandId: `grant-${index}`,
            request: { method: 'POST', path: `/publication-grants/${principalId}/grant/requests/grant-${index}`, body: {} }
        }))
    };
}

describe('a recipe\'s principal placeholders', () => {
    it('re-keys each placeholder to another, as a hosted manifest names an agent', () => {
        const recipe = createGrantingRecipe([toPrincipalPlaceholder('agent-2'), toPrincipalPlaceholder('agent-3')]);

        expect(resolveAlmConformancePrincipals(recipe, {
            'agent-2': toPrincipalPlaceholder('controller-02'),
            'agent-3': toPrincipalPlaceholder('controller-03')
        })).toEqual(createGrantingRecipe(['{principal:controller-02}', '{principal:controller-03}']));
    });

    it('still refuses a placeholder outside the grammar, whatever the map resolves', () => {
        const recipe = createGrantingRecipe([toPrincipalPlaceholder('agent-2'), '{principal:Agent_3}']);

        expect(() => resolveAlmConformancePrincipals(recipe, { 'agent-2': 'client-two' }))
            .toThrow('granting-owner names a principal placeholder that is not {principal:<key>}.');
    });
});
