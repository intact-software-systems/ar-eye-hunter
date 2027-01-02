import type { GroupScope } from '@shared/api/group-types.ts';
import { decodeTemporaryRoomPolicy, type TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import { cardsScope, publicDescription as hearts } from '../../../rallar-cards/public-description.ts';
import { nightEventPolicy } from '../../../rallar-game-night/night-event-policy.ts';
import {
    beaconDescription as beacon,
    beaconScope,
    publicDescription as trivia,
    triviaRoom
} from '../../../rallar-party/public-description.ts';
import { temporaryPlayerRoomPolicy } from './temporary-game-environment.ts';

const night = publicOrigins('rallar-game-night');
const table = publicOrigins('rallar-table');
const cards = publicOrigins(cardsScope.applicationId);
const party = publicOrigins(triviaRoom.scope.applicationId);

export const gameOrigins = [...night, ...table, ...cards, ...party];

// A launch starts and ends on the public address only, so Game Night on its workers.dev address is refused one.
export const gameNight = nightEventPolicy({ night: night[0], table: table[0], cards: cards[0], party: party[0] });

/** The rooms of every app whose players come with a temporary account. */
export const hostedRooms: Readonly<Record<string, TemporaryRoomPolicy>> = Object.fromEntries([
    toHostedRoom(cardsScope, hearts.capacity),
    toHostedRoom(triviaRoom.scope, trivia.capacity),
    toHostedRoom(beaconScope, beacon.capacity)
]);

function toHostedRoom({ applicationId, workspaceId }: GroupScope, capacity: number): [string, TemporaryRoomPolicy] {
    return [applicationId, decodeTemporaryRoomPolicy({ ...temporaryPlayerRoomPolicy(capacity), workspaceId })];
}
