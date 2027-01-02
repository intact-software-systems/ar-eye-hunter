import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';
import type { GroupScope } from '@shared/api/group-types.ts';
import { decodeTemporaryRoomPolicy, type TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import { cardsScope, publicDescription as hearts } from '../../../rallar-cards/public-description.ts';
import { nightEventPolicy } from '../../../rallar-game-night/night-event-policy.ts';
import { sketchGame } from '../../../rallar-party/server/sketch-game.ts';
import { triviaGame } from '../../../rallar-party/server/trivia-game.ts';
import { sketchCapacity } from '../../../rallar-party/sketch.ts';
import { capacity } from '../../../rallar-party/trivia.ts';
import type { ConfiguredApi } from '../runtime/start-configured-api.ts';
import { installTemporaryGame } from './serve-temporary-game.ts';
import { temporaryPlayerRoomPolicy } from './temporary-game-environment.ts';

export interface HostedGame {
    readonly binding: RoomOwnedAppData.Binding;
    install(api: ConfiguredApi): void;
}

const night = publicOrigins('rallar-game-night');
const table = publicOrigins('rallar-table');
const cards = publicOrigins(cardsScope.applicationId);
const party = publicOrigins(triviaGame.binding.applicationId);

export const gameOrigins = [...night, ...table, ...cards, ...party];

// A launch starts and ends on the public address only, so Game Night on its workers.dev address is refused one.
export const gameNight = nightEventPolicy({ night: night[0], table: table[0], cards: cards[0], party: party[0] });

/** The rooms of every app whose players come with a temporary account, also where the players' pages judge the game. */
export const hostedRooms: Readonly<Record<string, TemporaryRoomPolicy>> = Object.fromEntries([
    toHostedRoom(cardsScope, hearts.capacity),
    toHostedRoom(triviaGame.binding, capacity),
    toHostedRoom(sketchGame.binding, sketchCapacity),
    toHostedRoom({ applicationId: 'rallar-party-beacon', workspaceId: 'default' }, 6)
]);

export const hostedGames: readonly HostedGame[] = [toHostedGame(triviaGame), toHostedGame(sketchGame)];

function toHostedRoom({ applicationId, workspaceId }: GroupScope, capacity: number): [string, TemporaryRoomPolicy] {
    return [applicationId, decodeTemporaryRoomPolicy({ ...temporaryPlayerRoomPolicy(capacity), workspaceId })];
}

function toHostedGame<State>(game: TemporaryGame<State>): HostedGame {
    return { binding: game.binding, install: (api) => installTemporaryGame(api, game) };
}
