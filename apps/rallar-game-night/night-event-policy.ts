import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { cardsScope, heartsRulesId, publicDescription as hearts } from '../rallar-cards/public-description.ts';
import {
    beaconActivity,
    beaconCourses,
    beaconDescription,
    beaconRulesId,
    beaconScope
} from '../rallar-party/public-description.ts';
import { triviaGame } from '../rallar-party/server/trivia-game.ts';
import { minimumPlayers, triviaProtocol, triviaScope } from '../rallar-party/trivia.ts';
import { checkersRulesId, publicDescription as checkers } from '../rallar-table/public-description.ts';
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
        {
            activity: checkers.id,
            destination: { applicationId: 'rallar-table', workspaceId: 'default' },
            launchUrl: origins.table + '/checkers-court',
            returnUrl,
            protocol: checkersRulesId,
            capacity: courtCapacities.checkers,
            result: { from: 'player-agreement' }
        },
        {
            activity: hearts.id,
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
        },
        ...beaconCourses.map((course) => ({
            activity: beaconActivity(course),
            destination: beaconScope,
            launchUrl: origins.party + '/beacon-dash',
            returnUrl,
            protocol: beaconRulesId(course),
            capacity: beaconDescription.capacity,
            minimumPlayers: beaconDescription.minimumPlayers,
            result: { from: 'player-agreement' }
        }))
    ];
    return decodeGuestEventPolicy({
        workspaceId: 'default',
        courtActivities: courtDestinations.map(({ activity }) => activity),
        // The organizer chooses one Beacon Dash course for the evening, beside each other game.
        maximumCourts: Object.keys(courtCapacities).length + 1,
        defaultCapacity: courtCapacities.trivia,
        maximumCapacity: courtCapacities.trivia,
        courtDestinations
    });
}
