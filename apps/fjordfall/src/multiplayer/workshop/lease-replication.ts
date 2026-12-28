import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { LeaseGrant, Signal } from '../channels/room-protocol.ts';
import { duration } from './lease-claims.ts';
import type { RoomLeases } from './room-leases.ts';

export function applyGrants(leases: RoomLeases, grants: readonly LeaseGrant[]) {
    for (const entry of leases.active.values()) {
        if (!grants.some((grant) => grant.token === entry.grant.token)) {
            leases.remove(entry);
        }
    }
    for (const grant of grants) {
        if (
            leases.active.has(grant.object) ||
            grant.owner === leases.own && leases.attempt?.request.id !== grant.request
        ) {
            continue;
        }
        leases.active.set(grant.object, { grant, until: 0 });
        if (grant.owner === leases.own) {
            leases.attempt?.result.resolve(true);
        }
        leases.session.changed();
    }
}
export function receivePreview(leases: RoomLeases, sender: string, data: Extract<Signal, { kind: 'lease-live'; }>) {
    leases.prune();
    const now = performance.now();
    if (data.round !== leases.session.round() || leases.host && (data.stamp > now || now - data.stamp > duration)) {
        return;
    }
    for (const entry of leases.active.values()) {
        if (entry.grant.owner === sender && entry.grant.token === data.token) {
            // Bound the lifetime to the echoed host pulse, not the time a delayed packet arrived.
            entry.until = Math.max(entry.until, data.stamp + duration);
            if (data.preview && !jsonEquals(data.preview, entry.preview)) {
                entry.preview = data.preview;
                leases.session.changed();
            }
        }
    }
}
