import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';
import type { GuestEventPolicy, TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import { decodeTemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import { publicRoot } from '../../../../../scripts/public-apps/public-root.ts';
import type { ConfiguredApi } from '../../runtime/start-configured-api.ts';
import { installTemporaryGame, temporaryPlayerRoomPolicy } from '../serve-temporary-game.ts';

export interface HostedGame {
    readonly binding: RoomOwnedAppData.Binding;
    readonly origins: readonly string[];
    readonly room?: TemporaryRoomPolicy;
    readonly event?: GuestEventPolicy;
    install(api: ConfiguredApi): void;
}

export function hostedGame<State>(game: TemporaryGame<State>, capacity: number): HostedGame {
    const { binding } = game;
    return {
        binding,
        origins: [new URL(publicRoot(binding.applicationId)).origin],
        room: decodeTemporaryRoomPolicy({
            ...temporaryPlayerRoomPolicy({ capacity, spectatorCapacity: 1 }),
            workspaceId: binding.workspaceId
        }),
        install: (api) => installTemporaryGame(api, game)
    };
}
