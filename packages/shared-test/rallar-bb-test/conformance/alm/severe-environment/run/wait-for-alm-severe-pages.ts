import { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import { resolveAlmSevereRecipeFailure } from '../record/decode-alm-severe-agent-runs.ts';
import type { AlmSeverePageWatch } from './alm-severe-page-watch.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    ALM_SEVERE_PUBLISHER_ROLES,
    type AlmSeverePlayerRole
} from './create-alm-severe-stream-recipes.ts';

export interface AlmSeverePageWaitDependencies {
    /** The wall clock the pages share, and its timers. */
    readonly timers: Timers;
    /** Answers the run's one watch as far as the journal has been read; it throws what ended the reading. */
    readonly readWatch: () => AlmSeverePageWatch;
}

const WAIT_POLL_MS = 100;

/**
 * The first send of the publisher that started last. The left names each page whose recipe ended before both publishers
 * had sent, with the recipe's own error, at once: no stream comes from such a run.
 */
export async function waitForAlmSevereStreamStart(
    { timers, readWatch }: AlmSeverePageWaitDependencies,
    timeoutMs: number
): Promise<Either<readonly string[], number>> {
    const outcome = await readUntil({
        timers,
        intervalMs: WAIT_POLL_MS,
        deadlineAtMs: timers.nowMs() + timeoutMs,
        read: async () => {
            const watch = readWatch();
            return {
                recipeEnds: ALM_SEVERE_PLAYER_ROLES.flatMap((playerId) => toEarlyEnd(playerId, watch)),
                firstSends: ALM_SEVERE_PUBLISHER_ROLES.flatMap((playerId) =>
                    watch.getFirstSendAtEpochMs(playerId) ?? []
                )
            };
        },
        accept: ({ recipeEnds, firstSends }) =>
            recipeEnds.length > 0 || firstSends.length === ALM_SEVERE_PUBLISHER_ROLES.length
    });
    if (outcome.kind === 'timed-out') {
        return Either.ofLeft([`not every publisher sent a message within ${timeoutMs} ms`]);
    }
    const { recipeEnds, firstSends } = outcome.value;
    return recipeEnds.length > 0 ? Either.ofLeft(recipeEnds) : Either.ofRight(Math.max(...firstSends));
}

/** Resolves with each player whose recipe had not ended in time. How a recipe ended is the decoder's to say. */
export async function waitForAlmSevereRecipeEnds(
    { timers, readWatch }: AlmSeverePageWaitDependencies,
    timeoutMs: number
): Promise<readonly AlmSeverePlayerRole[]> {
    const readRunning = (): readonly AlmSeverePlayerRole[] => {
        const watch = readWatch();
        return ALM_SEVERE_PLAYER_ROLES.filter((playerId) => watch.getRecipeEnd(playerId) === undefined);
    };
    const outcome = await readUntil({
        timers,
        intervalMs: WAIT_POLL_MS,
        deadlineAtMs: timers.nowMs() + timeoutMs,
        read: async () => readRunning(),
        accept: (running) => running.length === 0
    });
    return outcome.kind === 'accepted' ? [] : readRunning();
}

function toEarlyEnd(playerId: AlmSeverePlayerRole, watch: AlmSeverePageWatch): readonly string[] {
    const end = watch.getRecipeEnd(playerId);
    if (end === undefined) {
        return [];
    }
    const failure = resolveAlmSevereRecipeFailure(end);
    const outcome = failure === undefined ? 'ended ok' : `failed: ${failure}`;
    return [`the recipe of the ${playerId} ${outcome}, before both publishers had sent a message`];
}
