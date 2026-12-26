import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../../packages/shared/api/exact-object-decoding.ts';
import { isRoomGuestDisplayName } from '../../../../packages/shared/api/room-guests/invitation.ts';

import { entrantNameLength, tournamentTitleLength, type TournamentCommand } from '../../src/tournament/roster.ts';

export function isTournamentCommand(command: unknown): command is TournamentCommand {
    if (!isApiJsonObject(command)) {
        return false;
    }
    const { type, title, name, publicName, id, present } = command;
    const target = typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
    switch (type) {
        case 'read':
            return hasExactKeys(command, ['type']);
        case 'create':
            return hasExactKeys(command, ['type', 'title']) && isRoomGuestDisplayName(title) &&
                title.length <= tournamentTitleLength;
        case 'add':
        case 'register':
        case 'rename':
            return isRoomGuestDisplayName(name) && name.length <= entrantNameLength &&
                typeof publicName === 'boolean' &&
                (type === 'rename'
                    ? target && hasExactKeys(command, ['type', 'id', 'name', 'publicName'])
                    : hasExactKeys(command, ['type', 'name', 'publicName']));
        case 'attendance':
            return target && typeof present === 'boolean' && hasExactKeys(command, ['type', 'id', 'present']);
        case 'claim':
        case 'approve':
        case 'reject':
        case 'withdraw':
            return target && hasExactKeys(command, ['type', 'id']);
        default:
            return false;
    }
}
