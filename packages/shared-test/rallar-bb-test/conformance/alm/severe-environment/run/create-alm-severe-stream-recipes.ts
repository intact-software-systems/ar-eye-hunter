import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../../distributed-run.ts';
import type { RallarBlackBoxTestRecipe } from '../../../../rallar-black-box-test-contracts.ts';
import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import {
    createPublicationWorkloadWindowRecipes,
    type PublicationWorkloadRecipeRole,
    type PublicationWorkloadRoomRecipes
} from '../../publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '../../publication-workload/validate-publication-workload-parameters.ts';
import type { AlmSevereMessageKind } from '../measures/alm-severe-run-record.ts';
import type { AlmSeverePhaseLengths } from './decode-alm-severe-run-parameters.ts';

export interface CreateAlmSevereStreamRecipesInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly carrier: AlmConformanceCarrier;
    readonly phaseLengths: AlmSeverePhaseLengths;
    readonly payloadBytes: number;
}

/** The three players of the profile, each named by the recipe its page runs. */
export const ALM_SEVERE_PLAYER_ROLES = [
    'publisher',
    'joining-publisher',
    'subscriber'
] as const satisfies readonly PublicationWorkloadRecipeRole[];

export type AlmSeverePlayerRole = typeof ALM_SEVERE_PLAYER_ROLES[number];

export const ALM_SEVERE_PUBLISHER_ROLES: readonly AlmSeverePlayerRole[] = ['publisher', 'joining-publisher'];

export const ALM_SEVERE_STREAM_INTERVALS_MS: Readonly<Record<AlmSevereMessageKind, number>> = {
    live: 200,
    command: 1000
};

export const ALM_SEVERE_STREAM_LIFETIMES_MS: Readonly<Record<AlmSevereMessageKind, number>> = {
    live: 1000,
    command: 30_000
};

/**
 * The streams go on this long after the phases, so that a second publisher that started a moment later, or a restore
 * whose timer ran late, still leaves a whole recovery phase. What they send in it falls in the judging tail.
 */
const STREAM_MARGIN_MS = 2000;

export function computeAlmSevereStreamWindowMs({ settledMs, badMs, recoveryMs }: AlmSeverePhaseLengths): number {
    return settledMs + badMs + recoveryMs + STREAM_MARGIN_MS;
}

/**
 * The publication workload's observed window as the profile runs it, with the way back stated on each page's connect.
 * The publishers' pages record every ALM diagnostic, since only a work batch's names the resends a receipt timeout
 * made, and the third page its admissions alone, which name the copies it refused.
 */
export function createAlmSevereStreamRecipes(
    input: CreateAlmSevereStreamRecipesInput
): Either<readonly RallarValidationIssue[], PublicationWorkloadRoomRecipes> {
    return createPublicationWorkloadWindowRecipes(toStreamPoint(input), {
        kind: 'observed',
        commandIntervalMs: ALM_SEVERE_STREAM_INTERVALS_MS.command,
        commandTtlMs: ALM_SEVERE_STREAM_LIFETIMES_MS.command
    }).mapRight(({ rooms: [room] }) => ({
        ...room,
        roles: room.roles.map((role) => ({ ...role, recipe: toRejoiningRecipe(role.recipe) }))
    }));
}

function toStreamPoint(
    { group, carrier, phaseLengths, payloadBytes }: CreateAlmSevereStreamRecipesInput
): PublicationWorkloadParameters {
    return {
        groups: [group],
        participantCount: ALM_SEVERE_PLAYER_ROLES.length,
        publisherCount: ALM_SEVERE_PUBLISHER_ROLES.length,
        carrier,
        publishIntervalMs: ALM_SEVERE_STREAM_INTERVALS_MS.live,
        windowMs: computeAlmSevereStreamWindowMs(phaseLengths),
        publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
        payloadBytes,
        ttlMs: ALM_SEVERE_STREAM_LIFETIMES_MS.live,
        // The gates these two feed are not in an observed window.
        minReceiveRatio: 1,
        minSendSuccessRatio: 1,
        readyTimeoutMs: 45_000,
        arrival: { kind: 'together' },
        loss: { kind: 'none' },
        churn: { kind: 'none' },
        topic: { kind: 'room' },
        subscriberAlmDiagnostics: 'admissions',
        lateness: { kind: 'measured' },
        topology: { kind: 'not-checked' },
        clock: { kind: 'own' }
    };
}

/** The games' way back, which a page that only receives needs: nothing else on it would connect again. */
function toRejoiningRecipe(recipe: RallarBlackBoxTestRecipe): RallarBlackBoxTestRecipe {
    return {
        ...recipe,
        commands: recipe.commands.map((command) =>
            command.kind === 'rtc.connect'
                ? { ...command, rallar: { ...command.rallar, rejoin: 'after-suspension' } }
                : command
        )
    };
}
