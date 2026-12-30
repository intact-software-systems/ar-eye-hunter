import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { signIn, type AccountEntry } from '../account/sign-in.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import type { Studio } from '../world/studio.ts';
import { disconnectRoom, type RoomEntry } from './connect-room.ts';
import { RoomSession } from './room-session.ts';

interface RoomEntrance {
    readonly studio: Studio;
    readonly account: AccountEntry;
    readonly room: RoomEntry;
    /** What a host shares. */
    readonly world: FjordWorld;
    readonly signal: AbortSignal;
}

/**
 * Left is a refusal for the form to show. Signs in before the studio opens the room, because opening replaces the page
 * and with it the form.
 */
export async function enterRoom(entrance: RoomEntrance): Promise<Either<Error, void>> {
    const { studio, account, room, world, signal } = entrance;
    if (!room.roomId && hasSoloDesign(world)) {
        return Either.ofLeft(new Error(soloDesignNotice));
    }
    try {
        await signIn(account, signal);
    }
    catch (error) {
        return Either.ofLeft(toError(error));
    }
    await (signal.aborted ? disconnectRoom() : studio.join(() => RoomSession.open(room, world)));
    return Either.ofRight(undefined);
}
