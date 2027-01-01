import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { heartsGame } from '../rallar-cards/server/hearts-game.ts';
import { protocol as heartsProtocol } from '../rallar-cards/server/hearts-match.ts';
import { triviaGame } from '../rallar-party/server/trivia-game.ts';
import { minimumPlayers, triviaProtocol } from '../rallar-party/trivia.ts';
import { tableGames, tableRulesId } from '../rallar-table/public-description.ts';
import { courtCapacities } from './night-activities.ts';

interface NightOrigins {
    readonly night: string;
    readonly table: string;
    readonly cards: string;
    readonly party: string;
}

export function nightEventPolicy(origins: NightOrigins) {
    const serverGames = [
        {
            binding: heartsGame.binding,
            launchUrl: origins.cards + '/',
            protocol: heartsProtocol,
            capacity: courtCapacities.hearts,
            authority: heartsGame.binding.applicationId
        },
        {
            binding: triviaGame.binding,
            launchUrl: origins.party + '/',
            protocol: triviaProtocol,
            capacity: courtCapacities.trivia,
            authority: 'trivia',
            minimumPlayers
        }
    ];
    const returnUrl = origins.night + '/';
    const courtDestinations = [
        ...tableGames.map(({ id: activity }) => ({
            activity,
            destination: { applicationId: 'rallar-table', workspaceId: 'default' },
            launchUrl: origins.table + (activity === 'checkers' ? '/checkers-court' : '/table-court/' + activity),
            returnUrl,
            protocol: tableRulesId(activity),
            capacity: courtCapacities.table,
            result: { from: 'player-agreement' }
        })),
        ...serverGames.map(({ binding, authority, ...game }) => {
            const { applicationId, workspaceId, namespace, storeName } = binding;
            return {
                ...game,
                activity: storeName,
                destination: { applicationId, workspaceId },
                returnUrl,
                result: { from: 'room-save', authority, namespace, storeName }
            };
        })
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
