import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';
import { decodeTemporaryRoomPolicy, type TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import { publicDescription } from '../../../rallar-cards/public-description.ts';
import { eightsGame } from '../../../rallar-cards/server/eights-game.ts';
import { heartsGame } from '../../../rallar-cards/server/hearts-game.ts';
import { seats } from '../../../rallar-cards/src/card-seats.ts';
import { nightEventPolicy } from '../../../rallar-game-night/night-event-policy.ts';
import { beaconCapacity } from '../../../rallar-party/beacon-protocol.ts';
import { beaconGame } from '../../../rallar-party/server/beacon-game.ts';
import { sketchGame } from '../../../rallar-party/server/sketch-game.ts';
import { triviaGame } from '../../../rallar-party/server/trivia-game.ts';
import { sketchCapacity } from '../../../rallar-party/sketch.ts';
import { capacity } from '../../../rallar-party/trivia.ts';
import { checkersCourt } from '../../../rallar-table/server/checkers-court.ts';
import type { ConfiguredApi } from '../runtime/start-configured-api.ts';
import { installTemporaryGame } from './serve-temporary-game.ts';
import { temporaryPlayerRoomPolicy } from './temporary-game-environment.ts';

export interface HostedGame {
    readonly binding: RoomOwnedAppData.Binding;
    readonly room?: TemporaryRoomPolicy;
    install(api: ConfiguredApi): void;
}

const night = publicOrigins('rallar-game-night');
const table = publicOrigins(checkersCourt.binding.applicationId);
const cards = publicOrigins(heartsGame.binding.applicationId);
const party = publicOrigins(triviaGame.binding.applicationId);

export const gameOrigins = [...night, ...table, ...cards, ...party];

// A launch starts and ends on the public address only, so Game Night on its workers.dev address is refused one.
export const gameNight = nightEventPolicy({ night: night[0], table: table[0], cards: cards[0], party: party[0] });

export const hostedGames: readonly HostedGame[] = [
    { binding: checkersCourt.binding, install: (api) => installTemporaryGame(api, checkersCourt) },
    hostedRoom(heartsGame, publicDescription.capacity),
    hostedRoom(eightsGame, seats.length),
    hostedRoom(triviaGame, capacity),
    hostedRoom(beaconGame, beaconCapacity),
    hostedRoom(sketchGame, sketchCapacity)
];

function hostedRoom<State>(game: TemporaryGame<State>, capacity: number): HostedGame {
    const { binding } = game;
    return {
        binding,
        room: decodeTemporaryRoomPolicy({
            ...temporaryPlayerRoomPolicy({ capacity, spectatorCapacity: 1 }),
            workspaceId: binding.workspaceId
        }),
        install: (api) => installTemporaryGame(api, game)
    };
}
