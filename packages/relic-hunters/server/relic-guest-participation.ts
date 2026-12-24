import type { GroupMember } from '@shared/api/group-types.ts';
import type { RelicGameState } from '../mod.ts';
import type { RelicGameMutationService } from './relic-game-mutation-service.ts';
import { relicMutationPlayerId } from './relic-tournament.ts';

/** A guest plays its room's casual expedition; a new expedition map and tournament play stay with accounts. */
export function relicGuestMutationRefusal(
    read: RelicGameMutationService.Read,
    member: GroupMember
): RelicGameMutationService.RefusalReason | null {
    if (!member.guestLease) {
        return null;
    }
    if (read.tournament !== null) {
        return {
            code: 'guest-tournament-refused',
            message: 'Guests cannot play tournament matches.',
            httpStatus: 403
        };
    }
    return read.ingress.command.operation === 'reset'
        ? { code: 'guest-reset-refused', message: 'Guests cannot reset an expedition.', httpStatus: 403 }
        : null;
}

/** An account plays under its username. A guest has none: it keeps its hunter's name or takes the lowest free number. */
export function computeRelicHunterName(
    read: RelicGameMutationService.Read,
    state: RelicGameState,
    accountUsername: string
): string {
    const clientId = read.ingress.command.actor?.clientId;
    if (!read.group?.snapshot.members.find((member) => member.principalId === clientId)?.guestLease) {
        return accountUsername;
    }
    const playerId = relicMutationPlayerId(read);
    const hunters = [...state.players, ...state.rematch?.hunters ?? []];
    const joined = hunters.find((hunter) => hunter.playerId === playerId);
    if (joined) {
        return joined.username;
    }
    const taken = new Set(hunters.map((hunter) => hunter.username));
    let number = 1;
    while (taken.has(`Guest ${number}`)) {
        number += 1;
    }
    return `Guest ${number}`;
}
