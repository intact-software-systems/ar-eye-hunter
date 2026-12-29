import { randomInt } from 'node:crypto';

import { ScreenPairing } from '../../../packages/shared-server/game/screen-pairing/screen-pairing.ts';
import type { Timers } from '../../../packages/shared/resilience/timers.ts';

import type { EventCourts } from './event-courts.ts';
import { isPaused } from './tournament/pilot.ts';
import { readTableEvent } from './verify-round.ts';

export function createTableScreenPairing(target: string, timers: Timers, courts: EventCourts): ScreenPairing {
    return new ScreenPairing({
        onOrganizerChange: 'retain',
        timers,
        code: () => String(randomInt(100000, 1000000)),
        paused: () => isPaused('pairing'),
        readEvent: (ticket) => readTableEvent(target, ticket),
        publicView: (event) => courts.publicView(event),
        station(event, { station }) {
            const owner = courts.activeTournament(event);
            if (!owner || (station !== 1 && station !== 2)) {
                return;
            }
            return {
                role: 'station',
                owner,
                station,
                pair: () => owner.pairStation(station),
                revoke: () => owner.revokeStation(station),
                async read(current, request) {
                    if (courts.activeTournament(current) === owner) {
                        return owner.stationView(station, request);
                    }
                }
            };
        }
    });
}
