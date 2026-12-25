import type { ApiV1Configuration } from '@api-v1/src/configuration/api-v1-configuration.ts';
import { createApiV1ProcessConfigurationInput } from '@api-v1/src/configuration/create-api-v1-process-configuration-input.ts';
import { readApiV1Configuration } from '@api-v1/src/configuration/read-api-v1-configuration.ts';
import { bindTournamentGameProfile } from '@shared-server/rallar-system/tournaments/tournament-game-profile.ts';

import { ARENA_TOURNAMENT_GAME_PROFILE } from './create-arena-tournament-services.ts';

/** This process's API-v1 configuration, with the arena tournament bound to its game profile. */
export async function readArEyeHunterServerConfiguration(): Promise<ApiV1Configuration> {
    const configured = await readApiV1Configuration(createApiV1ProcessConfigurationInput());
    return {
        ...configured,
        tournaments: {
            ...configured.tournaments,
            profiles: bindTournamentGameProfile(configured.tournaments.profiles, ARENA_TOURNAMENT_GAME_PROFILE)
        }
    };
}
