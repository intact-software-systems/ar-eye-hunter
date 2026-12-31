import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';
import { decodeTemporaryRoomPolicy, type TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { publicRoot } from '../../../../scripts/public-apps/public-root.ts';
import { publicDescription } from '../../../rallar-cards/public-description.ts';
import { eightsGame } from '../../../rallar-cards/server/eights-game.ts';
import { heartsGame } from '../../../rallar-cards/server/hearts-game.ts';
import { seats } from '../../../rallar-cards/src/card-seats.ts';
import { nightEventPolicy } from '../../../rallar-game-night/night-event-policy.ts';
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

export const gameOrigins = {
    night: new URL(publicRoot('rallar-game-night')).origin,
    table: new URL(publicRoot(checkersCourt.binding.applicationId)).origin,
    cards: new URL(publicRoot(heartsGame.binding.applicationId)).origin,
    party: new URL(publicRoot(triviaGame.binding.applicationId)).origin
};

export const gameNight = nightEventPolicy(gameOrigins);

export const hostedGames: readonly HostedGame[] = [
    { binding: checkersCourt.binding, install: (api) => installTemporaryGame(api, checkersCourt) },
    hostedRoom(heartsGame, publicDescription.capacity),
    hostedRoom(eightsGame, seats.length),
    hostedRoom(triviaGame, capacity),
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
