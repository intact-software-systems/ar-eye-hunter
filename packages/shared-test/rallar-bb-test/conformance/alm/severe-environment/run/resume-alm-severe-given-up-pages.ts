import { readUntil } from '@shared/resilience/timing/read-until.ts';

import { ALM_SEVERE_PLAYER_ROLES, type AlmSeverePlayerRole } from './create-alm-severe-stream-recipes.ts';
import type { AlmSeverePageWaitDependencies } from './wait-for-alm-severe-pages.ts';

export interface ResumeAlmSevereGivenUpPagesInput extends AlmSeverePageWaitDependencies {
    /** Presses reconnect on the player's page. */
    readonly resume: (playerId: AlmSeverePlayerRole) => Promise<void>;
    readonly untilEpochMs: number;
}

const GIVEN_UP_POLL_MS = 100;

/**
 * From the network's return until the end of the recovery phase, the player presses reconnect on each page whose own
 * way back has ended without a connection: at once on one that gave up before, and on one whose last attempt was still
 * under way as soon as it gives up. Each giving up is answered once, and none of a page that connected again since.
 */
export async function resumeAlmSevereGivenUpPages(
    { timers, readWatch, resume, untilEpochMs }: ResumeAlmSevereGivenUpPagesInput
): Promise<void> {
    const answered = new Map<AlmSeverePlayerRole, number>();
    await readUntil({
        timers,
        intervalMs: GIVEN_UP_POLL_MS,
        deadlineAtMs: untilEpochMs,
        read: async () => {
            const watch = readWatch();
            const givenUp = ALM_SEVERE_PLAYER_ROLES.filter((playerId) => {
                const gaveUpAtEpochMs = watch.getGaveUpAtEpochMs(playerId);
                const isNew = gaveUpAtEpochMs !== undefined && gaveUpAtEpochMs !== answered.get(playerId);
                if (isNew) {
                    answered.set(playerId, gaveUpAtEpochMs);
                }
                return isNew;
            });
            await Promise.all(givenUp.map(resume));
        },
        // Another page can give up until the phase ends.
        accept: () => false
    });
}
