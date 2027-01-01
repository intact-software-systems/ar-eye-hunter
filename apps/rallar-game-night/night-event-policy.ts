import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { heartsGame } from '../rallar-cards/server/hearts-game.ts';
import { protocol as heartsProtocol } from '../rallar-cards/server/hearts-match.ts';
import { beaconAuthority, beaconCapacity, beaconProtocol } from '../rallar-party/beacon-protocol.ts';
import { beaconGame } from '../rallar-party/server/beacon-game.ts';
import { triviaGame } from '../rallar-party/server/trivia-game.ts';
import { triviaProtocol } from '../rallar-party/trivia.ts';
import { checkersCourt, protocol as checkersProtocol } from '../rallar-table/server/checkers-court.ts';
import { courtCapacities, typingActivities } from './night-activities.ts';

interface NightOrigins {
    readonly night: string;
    readonly table: string;
    readonly cards: string;
    readonly party: string;
}

export function nightEventPolicy(origins: NightOrigins) {
    const games = [
        {
            binding: checkersCourt.binding,
            launchUrl: origins.table + '/checkers-court',
            protocol: checkersProtocol,
            capacity: courtCapacities.checkers,
            authority: checkersCourt.binding.applicationId
        },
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
            requireFullCourt: true
        }
    ];
    const fixed = games.map(({ binding, ...game }) => {
        const { applicationId, workspaceId, namespace, storeName } = binding;
        return {
            ...game,
            activity: storeName,
            destination: { applicationId, workspaceId },
            returnUrl: origins.night + '/',
            namespace,
            storeName
        };
    });
    const { applicationId, workspaceId, namespace, storeName } = beaconGame.binding;
    const typing = typingActivities.map((activity) => ({
        activity,
        destination: { applicationId, workspaceId },
        namespace,
        storeName,
        launchUrl: origins.party + '/beacon-dash',
        returnUrl: origins.night + '/',
        protocol: beaconProtocol,
        authority: beaconAuthority,
        requireFullCourt: true,
        minimumCapacity: 2,
        capacity: beaconCapacity
    }));
    const courtDestinations = [...fixed, ...typing];
    return decodeGuestEventPolicy({
        workspaceId: 'default',
        courtActivities: courtDestinations.map(({ activity }) => activity),
        maximumCourts: fixed.length + 1,
        defaultCapacity: courtCapacities.trivia,
        maximumCapacity: courtCapacities.trivia,
        courtDestinations
    });
}
