import { decodeGuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { checkersCourt, protocol } from './checkers-court.ts';

export function checkersEventPolicy(origin: string, host: string) {
    const { applicationId, workspaceId, namespace, storeName } = checkersCourt.binding;
    return decodeGuestEventPolicy({
        workspaceId: 'default',
        courtActivities: [storeName],
        maximumCourts: 1,
        defaultCapacity: 2,
        maximumCapacity: 6,
        courtDestinations: [{
            activity: storeName,
            destination: { applicationId, workspaceId },
            launchUrl: origin + '/checkers-court',
            returnUrl: host + '/',
            protocol,
            authority: applicationId,
            namespace,
            storeName,
            capacity: 2
        }]
    });
}
