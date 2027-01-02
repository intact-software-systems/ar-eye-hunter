import { expect } from 'vitest';

import {
    createPublicationWorkloadRecipes,
    type PublicationWorkloadRoleRecipe,
    type PublicationWorkloadRoomRecipes
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { distributedRecipePreflight } from '@shared-test/rallar-bb-test/distributed-recipe-preflight/distributed-recipe-preflight.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/mod.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toNestedCommands } from '../to-nested-commands.ts';

export const GROUP = { applicationId: 'workload-app', workspaceId: 'workload-workspace', groupId: 'workload-room' };

/**
 * One room of three agents, one of them sending every 500 ms for 30 seconds on rtc: 30,000 / 500 = 60 frames, and 95 %
 * of 60 is 57 for both ratios.
 */
export const POINT: PublicationWorkloadParameters = {
    groups: [GROUP],
    participantCount: 3,
    publisherCount: 1,
    carrier: 'rtc',
    publishIntervalMs: 500,
    windowMs: 30_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: 256,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    arrival: { kind: 'together' },
    loss: { kind: 'none' },
    churn: { kind: 'none' },
    topic: { kind: 'room' },
    subscriberAlmDiagnostics: false,
    lateness: { kind: 'not-measured' },
    topology: { kind: 'not-checked' },
    clock: { kind: 'own' }
};

/** `{"seq":60,"sentAtEpochMs":9999999999999,"pad":""}` is 49 bytes, so 256 bytes take 207 of filler. */
export const FILLER = 'x'.repeat(207);

export const FRAME_TYPE_ID = 'room.publication-workload.frame.v1';

/** The conformance lane's seeded loss: a quarter of the frames, from seed 7. */
export const QUARTER_LOSS = { kind: 'seeded', ratio: 0.25, seed: 7 } as const;

/** The point on ws under that loss: seed 7 drops 18 of the 60 frames, so a subscriber expects 42 and counts 40. */
export const WS_LOSS_POINT: PublicationWorkloadParameters = { ...POINT, carrier: 'ws', loss: QUARTER_LOSS };

/** One subscriber of each room leaves after 6 s and rejoins 3 s later, twice: 2 x 9,000 ms, as the local churn points do. */
export const ONE_CHURNER = { kind: 'cycles', of: 'membership', churnersPerRoom: 1, cycleCount: 2, presentMs: 6_000, absentMs: 3_000 } as const;

/** The point with one of its two subscribers churning: of the 30 s window, the cycles take 18 s and their rejoins. */
export const CHURN_POINT: PublicationWorkloadParameters = { ...POINT, churn: ONE_CHURNER };

/** A room of six with two of its five subscribers churning. */
export const SIX_AGENT_CHURN_POINT: PublicationWorkloadParameters = {
    ...POINT,
    participantCount: 6,
    churn: { ...ONE_CHURNER, churnersPerRoom: 2 }
};

/**
 * The local granted point's room: of five agents on rtc, one publishes, two subscribe, one holds `subscribe` and never
 * subscribes, and one holds no grant.
 */
export const GRANTED_POINT: PublicationWorkloadParameters = {
    ...POINT,
    participantCount: 5,
    topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 }
};

/** The principal id each agent of a room of five signed in as, in the order the family hands its agents out. */
export const GRANTED_ROOM_PRINCIPAL_IDS = ['principal-1', 'principal-2', 'principal-3', 'principal-4', 'principal-5'];

export function createRooms(parameters: PublicationWorkloadParameters): readonly PublicationWorkloadRoomRecipes[] {
    const created = createPublicationWorkloadRecipes(parameters);
    if (created.right === undefined) {
        throw new Error(`The point is not valid: ${JSON.stringify(created.left)}`);
    }
    return created.right.rooms;
}

/** The roles of the point's first room, in the order the family gives them. */
export function createRoles(parameters: PublicationWorkloadParameters): readonly PublicationWorkloadRoleRecipe[] {
    return createRooms(parameters)[0].roles;
}

/** The first room's publisher that writes the group, and its subscriber. */
export function createRecipes(
    parameters: PublicationWorkloadParameters
): Readonly<Record<'publisher' | 'subscriber', PublicationWorkloadRoleRecipe>> {
    const roles = createRoles(parameters);
    const publisher = roles.find((role) => role.kind === 'publisher');
    const subscriber = roles.find((role) => role.kind === 'subscriber');
    if (publisher === undefined || subscriber === undefined) {
        throw new Error(`The room holds no publisher or no subscriber: ${roles.map((role) => role.kind).join(', ')}`);
    }
    return { publisher, subscriber };
}

/** The recipe of the first room's churning subscriber. */
export function createChurnerRecipe(parameters: PublicationWorkloadParameters): RallarBlackBoxTestRecipe {
    const churner = createRoles(parameters).find((role) => role.role === 'churning-subscriber');
    if (churner === undefined) {
        throw new Error(`The room holds no churning subscriber: ${createRoles(parameters).map((role) => role.role).join(', ')}`);
    }
    return churner.recipe;
}

/** The commands a role runs after the barrier `afterBarrierId`, to the end of its recipe. */
export function toCommandsAfterBarrier(
    recipe: RallarBlackBoxTestRecipe,
    afterBarrierId: string
): readonly RallarBlackBoxTestCommand[] {
    const start = recipe.commands.findIndex((command) => command.kind === 'barrier' && command.barrierId === afterBarrierId);
    if (start < 0) {
        throw new Error(`The recipe ${recipe.recipeId} holds no barrier ${afterBarrierId}.`);
    }
    return recipe.commands.slice(start + 1);
}

/** What an agent's recipe passes before it runs: the recipe schema, the control validation and the preflight. */
export function expectAdmittedRecipe(recipe: RallarBlackBoxTestRecipe): void {
    expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe), recipe.recipeId).toEqual({ ok: true, errors: [] });
    expect(toNestedCommands(recipe.commands).map((command) => validateRallarBlackBoxTestCommand(command)), recipe.recipeId)
        .toEqual(toNestedCommands(recipe.commands).map(() => ({ ok: true })));
    expect(distributedRecipePreflight(recipe).errors, recipe.recipeId).toEqual([]);
}
