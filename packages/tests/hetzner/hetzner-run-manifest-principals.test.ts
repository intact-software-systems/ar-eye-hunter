import { describe, expect, it } from 'vitest';

import { createPublicationWorkloadRecipes } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import { resolveAlmConformancePrincipals } from '@shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts';

import {
    resolveHetznerRunManifestPrincipals,
    toHetznerRunManifestPrincipalAgentIds
} from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { GRANTED_POINT, GROUP } from '../shared-test/alm-publication-workload/publication-workload-test-point.ts';

const GRANT_PATH = '/api/state/apps/workload-app/workspaces/workload-workspace/groups/workload-room/publication-grants';

const NAMED_MANIFEST = {
    group: GROUP,
    recipes: [
        {
            agentIds: ['controller-01'],
            recipe: {
                recipeId: 'owner',
                commands: [
                    { kind: 'http.request', request: { path: `${GRANT_PATH}/{principal:controller-02}/grant/requests/a` } },
                    {
                        kind: 'parallel',
                        groups: [{ commands: [{ kind: 'http.request', request: { body: { principalId: '{principal:controller-03}' } } }] }]
                    },
                    { kind: 'http.request', request: { path: `${GRANT_PATH}/{principal:controller-02}/grant/requests/b` } }
                ]
            }
        },
        { agentIds: ['controller-02'], recipe: { recipeId: 'member', commands: [{ kind: 'stats' }] } }
    ]
};

describe('a hosted manifest\'s principal placeholders', () => {
    it('lists each agent its recipes name once, sorted', () => {
        expect(toHetznerRunManifestPrincipalAgentIds(NAMED_MANIFEST)).toEqual(['controller-02', 'controller-03']);
    });

    it('lists no agent for a manifest that names none, or for a value that is no manifest', () => {
        expect(toHetznerRunManifestPrincipalAgentIds({ group: GROUP, recipes: [{ recipe: { recipeId: 'r', commands: [] } }] }))
            .toEqual([]);
        expect(toHetznerRunManifestPrincipalAgentIds(null)).toEqual([]);
    });

    it('replaces every placeholder and ignores the map\'s other agents', () => {
        const resolved = resolveHetznerRunManifestPrincipals(NAMED_MANIFEST, {
            'controller-02': 'client-two',
            'controller-03': 'client-three',
            'controller-09': 'client-nine'
        });

        expect(resolved.right).toEqual({
            group: GROUP,
            recipes: [
                {
                    agentIds: ['controller-01'],
                    recipe: {
                        recipeId: 'owner',
                        commands: [
                            { kind: 'http.request', request: { path: `${GRANT_PATH}/client-two/grant/requests/a` } },
                            {
                                kind: 'parallel',
                                groups: [{ commands: [{ kind: 'http.request', request: { body: { principalId: 'client-three' } } }] }]
                            },
                            { kind: 'http.request', request: { path: `${GRANT_PATH}/client-two/grant/requests/b` } }
                        ]
                    }
                },
                { agentIds: ['controller-02'], recipe: { recipeId: 'member', commands: [{ kind: 'stats' }] } }
            ]
        });
    });

    it('returns a manifest that names no principal as it is', () => {
        const manifest = { group: GROUP, recipes: [{ recipe: { recipeId: 'r', commands: [] } }] };

        expect(resolveHetznerRunManifestPrincipals(manifest, {}).right).toBe(manifest);
    });

    it('names every agent the map lacks and every agent whose principal id it refuses', () => {
        const manifest = {
            group: GROUP,
            recipes: [{
                recipe: {
                    recipeId: 'owner',
                    commands: ['a', 'b', 'c', 'd', 'e', 'f'].map((suffix) => ({
                        kind: 'http.request',
                        request: { path: `${GRANT_PATH}/{principal:controller-${suffix}}` }
                    }))
                }
            }]
        };

        expect(
            resolveHetznerRunManifestPrincipals(manifest, {
                'controller-a': 'client-a',
                'controller-c': ' ',
                'controller-d': 'client-{d}',
                'controller-e': 5
            }).left
        ).toEqual({
            missingAgentIds: ['controller-b', 'controller-f'],
            invalidAgentIds: ['controller-c', 'controller-d', 'controller-e']
        });
    });

    it('resolves a granted point\'s recipes as the lane\'s resolver does', () => {
        const created = createPublicationWorkloadRecipes(GRANTED_POINT);
        if (created.right === undefined) {
            throw new Error(`The point is not valid: ${JSON.stringify(created.left)}`);
        }
        const roles = created.right.rooms[0].roles;
        const principalIdsByAgentId = Object.fromEntries(
            [1, 2, 3, 4, 5].map((index) => [`agent-${index}`, `00000000-0000-4000-8000-00000000000${index}`])
        );
        const manifest = { group: GROUP, recipes: roles.map((role) => ({ recipe: role.recipe })) };

        expect(toHetznerRunManifestPrincipalAgentIds(manifest)).not.toEqual([]);
        expect(resolveHetznerRunManifestPrincipals(manifest, principalIdsByAgentId).right).toEqual({
            group: GROUP,
            recipes: roles.map((role) => ({ recipe: resolveAlmConformancePrincipals(role.recipe, principalIdsByAgentId) }))
        });
    });
});
