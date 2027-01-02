import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import {
    cardsScope,
    heartsCourt,
    heartsRulesId
} from '../rallar-cards/public-description.ts';
import { triviaGame } from '../rallar-party/server/trivia-game.ts';
import {
    minimumPlayers,
    triviaProtocol,
    triviaScope
} from '../rallar-party/trivia.ts';
import { replayedGames, toTableCourtPath, toTableRulesId } from '../rallar-table/public-description.ts';
import { courtCapacities } from './night-activities.ts';

interface NightOrigins {
    readonly night: string;
    readonly table: string;
    readonly cards: string;
    readonly party: string;
}

export function nightEventPolicy(origins: NightOrigins) {
    const { namespace, storeName } = triviaGame.binding;
    const returnUrl = origins.night + '/';
    const courtDestinations = [
        ...replayedGames.map((game) => ({
            activity: game.id,
            destination: { applicationId: 'rallar-table', workspaceId: 'default' },
            launchUrl: origins.table + toTableCourtPath(game.id),
            returnUrl,
            protocol: toTableRulesId(game.id),
            capacity: courtCapacities.table,
            result: { from: 'player-agreement' }
        })),
        {
            activity: heartsCourt.id,
            destination: cardsScope,
            launchUrl: origins.cards + '/',
            returnUrl,
            protocol: heartsRulesId,
            capacity: courtCapacities.hearts,
            result: { from: 'player-agreement' }
        },
        {
            activity: storeName,
            destination: triviaScope,
            launchUrl: origins.party + '/',
            returnUrl,
            protocol: triviaProtocol,
            capacity: courtCapacities.trivia,
            minimumPlayers,
            result: { from: 'room-save', authority: 'trivia', namespace, storeName }
        }
    ];
    return decodeGuestEventPolicy({
        workspaceId: 'default',
        courtActivities: courtDestinations.map(({ activity }) => activity),
        maximumCourts: 3,
        defaultCapacity: courtCapacities.trivia,
        maximumCapacity: courtCapacities.trivia,
        courtDestinations
    });
}
