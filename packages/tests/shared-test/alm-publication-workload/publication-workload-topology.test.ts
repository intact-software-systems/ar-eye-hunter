import { describe, expect, it } from 'vitest';

import type { PublicationWorkloadStatedTopology } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/topology/validate-publication-workload-topology.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/mod.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toNestedCommands } from '../to-nested-commands.ts';
import { createRecipes, createRoles, expectAdmittedRecipe, GRANTED_POINT, ONE_CHURNER, POINT } from './publication-workload-test-point.ts';

/** A room of five on the API's own defaults is planned as a tree: tree from 5 sessions, mesh from 16. */
const STATED: PublicationWorkloadStatedTopology = {
    kind: 'stated',
    effective: { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 5, meshMinSize: 16, meshParamK: 2 },
    layout: 'tree'
};
const STATED_POINT: PublicationWorkloadParameters = { ...POINT, participantCount: 5, topology: STATED };
const GROUP_PATH = '/api/state/apps/workload-app/workspaces/workload-workspace/groups/workload-room';
const CONFIG_IDS = ['publication-workload-publisher-topology-config', 'publication-workload-publisher-assert-topology-config'];
const LAYOUT_IDS = [
    'publication-workload-publisher-topology-view',
    'publication-workload-publisher-assert-topology-view-config',
    'publication-workload-publisher-assert-topology-layout'
];
/** The stated config as another serializer would order its fields. */
const REORDERED_EFFECTIVE = { meshParamK: 2, meshMinSize: 16, treeMinSize: 5, degreeLimit: 5, topologyKind: 'auto' };
const { meshParamK: _meshParamK, ...EFFECTIVE_WITHOUT_MESH_PARAM } = STATED.effective;
const UNKNOWN_TOPOLOGY_KIND: string = 'pinned';
const UNKNOWN_LAYOUT: string = 'ring';

function toTopologyCommands(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return toNestedCommands(recipe.commands).filter((command) => command.commandId?.includes('topology'));
}

function toIndexOf(recipe: RallarBlackBoxTestRecipe, commandId: string): number {
    const index = recipe.commands.findIndex((command) => command.commandId === commandId);
    if (index < 0) {
        throw new Error(`The recipe ${recipe.recipeId} holds no command ${commandId}.`);
    }
    return index;
}

/** The outcome of the owner's `commandIds` run as a recipe of their own against an API that answers every read `body`. */
async function runOwnerCommands(commandIds: readonly string[], body: ApiJsonValue) {
    const { publisher } = createRecipes(STATED_POINT);
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        fetch: async () => new Response(JSON.stringify(body), { status: 200 })
    });
    await runtime.run({ kind: 'configure', config: { runId: 'topology-check', agentId: 'owner', apiBaseUrl: 'https://api.example.test' } });
    const result = await runtime.run({
        kind: 'recipe.run',
        commandId: 'topology-check',
        recipe: {
            schemaVersion: 1,
            recipeId: 'topology-check',
            name: 'The owner\'s topology check alone',
            continueOnFailure: false,
            commands: publisher.recipe.commands.filter((command) => commandIds.includes(command.commandId ?? ''))
        }
    });
    const cache = runtime.state().resultCache;
    return { result, statuses: commandIds.map((commandId) => cache[commandId]?.status), cache };
}

describe('the topology a point of the publication workload family states', () => {
    it('gives a point that states none no topology command in any role', () => {
        expect(createRoles({ ...POINT, participantCount: 5 }).flatMap((role) => toTopologyCommands(role.recipe))).toEqual([]);
    });

    it('has only the room\'s owner read the effective config, after its own connect and before any member is let in', () => {
        const roles = createRoles(STATED_POINT);
        const { publisher } = createRecipes(STATED_POINT);
        const [read, assert] = CONFIG_IDS.map((commandId) => publisher.recipe.commands[toIndexOf(publisher.recipe, commandId)]);

        expect(roles.filter((role) => toTopologyCommands(role.recipe).length > 0).map((role) => role.role)).toEqual(['publisher']);
        expect(toTopologyCommands(publisher.recipe).map((command) => command.commandId)).toEqual([...CONFIG_IDS, ...LAYOUT_IDS]);
        expect(toIndexOf(publisher.recipe, CONFIG_IDS[0])).toBe(toIndexOf(publisher.recipe, 'publication-workload-publisher-connect') + 1);
        expect(toIndexOf(publisher.recipe, CONFIG_IDS[1])).toBe(toIndexOf(publisher.recipe, CONFIG_IDS[0]) + 1);
        expect(publisher.recipe.commands[toIndexOf(publisher.recipe, CONFIG_IDS[1]) + 1])
            .toMatchObject({ kind: 'barrier', barrierId: 'publication-workload-group-created' });
        expect(read).toMatchObject({
            kind: 'http.request',
            request: { method: 'GET', path: `${GROUP_PATH}/topology/config` },
            response: { body: 'json', acceptedStatusCodes: [200] }
        });
        expect(assert).toEqual({
            kind: 'assert',
            commandId: CONFIG_IDS[1],
            source: `resultCache.${CONFIG_IDS[0]}.value.body.effective`,
            operator: 'matchesShapeComplete',
            expected: STATED.effective
        });
    });

    // A room of five with two publishers: the owner, one joining publisher and three subscribers.
    it('gives a joining publisher, which sends frames as the owner does, no topology command', () => {
        const roles = createRoles({ ...STATED_POINT, publisherCount: 2 });

        expect(roles.map((role) => [role.role, toTopologyCommands(role.recipe).length])).toEqual([
            ['publisher', CONFIG_IDS.length + LAYOUT_IDS.length],
            ['joining-publisher', 0],
            ['subscriber', 0]
        ]);
    });

    it('has every role wait at the group-created barrier through the owner\'s config read as well as the setup\'s own allowance', () => {
        const toGroupCreatedTimeouts = (parameters: PublicationWorkloadParameters): readonly (number | undefined)[] =>
            createRoles(parameters).map(({ recipe }) =>
                recipe.commands.find((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-group-created')
                    ?.timeoutMs
            );
        const { publisher } = createRecipes(STATED_POINT);
        const readTimeoutMs = publisher.recipe.commands[toIndexOf(publisher.recipe, CONFIG_IDS[0])].timeoutMs!;

        expect(toGroupCreatedTimeouts({ ...STATED_POINT, topology: { kind: 'not-checked' } }))
            .toEqual([STATED_POINT.readyTimeoutMs, STATED_POINT.readyTimeoutMs]);
        expect(toGroupCreatedTimeouts(STATED_POINT))
            .toEqual([STATED_POINT.readyTimeoutMs + readTimeoutMs, STATED_POINT.readyTimeoutMs + readTimeoutMs]);
    });

    it('has the owner read the accepted layout once the room is settled and before its first frame, inside the complete barrier\'s wait', () => {
        const { publisher, subscriber } = createRecipes(STATED_POINT);
        const unchecked = createRecipes({ ...STATED_POINT, topology: { kind: 'not-checked' } });
        const [read, configAssert, assert] = LAYOUT_IDS.map((commandId) => publisher.recipe.commands[toIndexOf(publisher.recipe, commandId)]);
        const toCompleteTimeoutMs = (recipe: RallarBlackBoxTestRecipe): number | undefined =>
            recipe.commands.find((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-complete')?.timeoutMs;

        expect(publisher.recipe.commands[toIndexOf(publisher.recipe, LAYOUT_IDS[0]) - 1])
            .toMatchObject({ kind: 'barrier', barrierId: 'publication-workload-setup-complete' });
        expect(LAYOUT_IDS.map((commandId) => toIndexOf(publisher.recipe, commandId) - toIndexOf(publisher.recipe, LAYOUT_IDS[0])))
            .toEqual([0, 1, 2]);
        expect(toIndexOf(publisher.recipe, 'publication-workload-publisher-frames')).toBe(toIndexOf(publisher.recipe, LAYOUT_IDS[2]) + 1);
        expect(read).toMatchObject({
            kind: 'http.request',
            request: { method: 'GET', path: `${GROUP_PATH}/topology` },
            response: { body: 'json', acceptedStatusCodes: [200] }
        });
        // The same read answers the room's config again, so a config written since the first read fails here.
        expect(configAssert).toEqual({
            kind: 'assert',
            commandId: LAYOUT_IDS[1],
            source: `resultCache.${LAYOUT_IDS[0]}.value.body.config.effective`,
            operator: 'matchesShapeComplete',
            expected: STATED.effective
        });
        expect(assert).toEqual({
            kind: 'assert',
            commandId: LAYOUT_IDS[2],
            source: `resultCache.${LAYOUT_IDS[0]}.value.body.acceptedSnapshot.topology`,
            operator: 'equals',
            expected: 'tree'
        });
        // A subscriber waits at the complete barrier through the owner's read as well as its window.
        expect(toCompleteTimeoutMs(subscriber.recipe)).toBe(toCompleteTimeoutMs(publisher.recipe));
        expect(toCompleteTimeoutMs(subscriber.recipe))
            .toBe(toCompleteTimeoutMs(unchecked.subscriber.recipe)! + read.timeoutMs!);
    });

    it('keeps every recipe of a stated point one the schema, the control validation and the preflight admit', () => {
        for (const { recipe } of createRoles(STATED_POINT)) {
            expectAdmittedRecipe(recipe);
        }
    });

    it.each([
        { name: 'in the stated order', effective: STATED.effective },
        { name: 'with its fields in another order', effective: REORDERED_EFFECTIVE }
    ])('passes the config check when the API answers the stated effective config $name', async ({ effective }) => {
        const { result, statuses } = await runOwnerCommands(CONFIG_IDS, { serverDefaults: STATED.effective, effective });

        expect(statuses).toEqual(['ok', 'ok']);
        expect(result.ok).toBe(true);
    });

    it.each([
        { name: 'a mesh threshold another run left', effective: { ...STATED.effective, meshMinSize: 51 } },
        { name: 'a pinned kind', effective: { ...STATED.effective, topologyKind: 'mesh' } },
        { name: 'another degree limit', effective: { ...STATED.effective, degreeLimit: 3 } },
        { name: 'another tree threshold', effective: { ...STATED.effective, treeMinSize: 4 } },
        { name: 'another mesh parameter', effective: { ...STATED.effective, meshParamK: 3 } },
        { name: 'no mesh parameter', effective: EFFECTIVE_WITHOUT_MESH_PARAM }
    ])('fails the owner\'s recipe at the config assert when the effective config holds $name', async ({ effective }) => {
        const { result, statuses, cache } = await runOwnerCommands(CONFIG_IDS, { serverDefaults: STATED.effective, effective });

        expect(statuses).toEqual(['ok', 'failed']);
        expect(cache[CONFIG_IDS[1]]?.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ASSERT_FAILED',
            message: `Assert failed for resultCache.${CONFIG_IDS[0]}.value.body.effective.`,
            details: { actual: effective, expected: STATED.effective }
        });
        expect(result).toMatchObject({
            ok: false,
            error: { code: 'RALLAR_BLACK_BOX_RECIPE_FAILED', message: `Recipe failed at command ${CONFIG_IDS[1]}.` }
        });
    });

    it.each([
        { name: 'a tree', acceptedSnapshot: { topology: 'tree' }, effective: REORDERED_EFFECTIVE, statuses: ['ok', 'ok', 'ok'], ok: true },
        { name: 'a mesh', acceptedSnapshot: { topology: 'mesh' }, effective: STATED.effective, statuses: ['ok', 'ok', 'failed'], ok: false },
        { name: 'no accepted layout', acceptedSnapshot: null, effective: STATED.effective, statuses: ['ok', 'ok', 'failed'], ok: false },
        {
            name: 'a tree on a config written since the first read',
            acceptedSnapshot: { topology: 'tree' },
            effective: { ...STATED.effective, meshMinSize: 51 },
            statuses: ['ok', 'failed', undefined],
            ok: false
        }
    ])('answers the layout check of a room whose accepted layout is $name', async ({ acceptedSnapshot, effective, statuses, ok }) => {
        const outcome = await runOwnerCommands(LAYOUT_IDS, { acceptedSnapshot, config: { effective } });

        expect(outcome.statuses).toEqual(statuses);
        expect(outcome.result.ok).toBe(ok);
    });

    it('returns the issue of a topology of an unknown kind, of a stated layout that is no layout kind, and of a stated config that is none', () => {
        const toIssues = (topology: PublicationWorkloadParameters['topology']) =>
            validatePublicationWorkloadParameters({ ...STATED_POINT, topology }).map(({ path, code }) => ({ path, code }));

        expect(toIssues(STATED)).toEqual([]);
        expect(toIssues({ kind: UNKNOWN_TOPOLOGY_KIND } as PublicationWorkloadParameters['topology']))
            .toEqual([{ path: '$.topology', code: 'invalid-topology' }]);
        expect(toIssues({ ...STATED, layout: UNKNOWN_LAYOUT as PublicationWorkloadStatedTopology['layout'] }))
            .toEqual([{ path: '$.topology.layout', code: 'invalid-topology-layout' }]);
        expect(toIssues({ ...STATED, effective: {} as PublicationWorkloadStatedTopology['effective'] }))
            .toEqual([{ path: '$.topology.effective', code: 'invalid-topology-effective' }]);
    });

    // The owner's layout read stands between the setup-complete barrier and its first frame, and a churner's first
    // stretch is counted from that barrier.
    it('returns one issue for a stated topology in a point that churns, of membership or of subscription', () => {
        const toIssues = (change: Partial<PublicationWorkloadParameters>) =>
            validatePublicationWorkloadParameters({ ...STATED_POINT, ...change }).map(({ path, code }) => ({ path, code }));
        const issue = { path: '$.topology', code: 'stated-topology-with-churn' };

        expect(toIssues({ churn: ONE_CHURNER })).toEqual([issue]);
        expect(toIssues({ topic: GRANTED_POINT.topic, churn: { ...ONE_CHURNER, of: 'subscription' } })).toEqual([issue]);
        expect(toIssues({ churn: ONE_CHURNER, topology: { kind: 'not-checked' } })).toEqual([]);
    });
});
