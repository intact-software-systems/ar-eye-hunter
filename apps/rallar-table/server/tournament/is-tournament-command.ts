import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../../packages/shared/api/exact-object-decoding.ts';
import {
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '../../../../packages/shared/api/room-guests/invitation.ts';

import { entrantNameLength, tournamentTitleLength, type TournamentCommand } from '../../src/tournament/roster.ts';
import { modes } from '../../src/tournament/screen.ts';

export function isTournamentCommand(command: unknown): command is TournamentCommand {
    if (!isApiJsonObject(command)) {
        return false;
    }
    const { type, title, name, publicName, id, present } = command;
    const target = typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
    switch (type) {
        case 'format':
            return hasExactKeys(command, ['type', 'format', 'mixedGames']) && typeof command.mixedGames === 'boolean' &&
                (command.format === 'round-robin' ||
                    (!command.mixedGames && (command.format === 'knockout' || command.format === 'winner-stays')));
        case 'screen':
            return hasExactKeys(command, ['type', 'mode', 'invitation']) &&
                modes.some((mode) => mode === command.mode) &&
                (command.invitation === null || isGuestInvitationVerifier(command.invitation));
        case 'lock':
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
            return isCupCommand(command);
    }
}

function isCupCommand(command: ApiJsonObject) {
    const { type, slot, attempt, seat, station, id, revision } = command;
    if (!Number.isSafeInteger(slot) || !Number.isSafeInteger(attempt)) {
        return false;
    }
    const base = ['type', 'slot', 'attempt'];
    switch (type) {
        case 'call':
            return (station === null || station === 1 || station === 2) && hasExactKeys(command, [...base, 'station']);
        case 'report':
            return (seat === 0 || seat === 1) &&
                (command.outcome === 'draw' || Number.isSafeInteger(command.outcome)) &&
                hasExactKeys(command, [...base, 'seat', 'outcome']);
        case 'witness':
        case 'physical':
        case 'reschedule':
            return hasExactKeys(command, base);
        case 'ready':
            return (seat === 0 || seat === 1) && hasExactKeys(command, [...base, 'seat']);
        case 'turn':
            return (seat === 0 || seat === 1) && typeof id === 'string' && Number.isSafeInteger(revision) &&
                hasExactKeys(command, [...base, 'seat', 'id', 'revision', 'action']);
        default:
            return false;
    }
}

export function isStationCommand(command: unknown): command is Extract<TournamentCommand, { type: 'turn' | 'ready'; }> {
    return isTournamentCommand(command) && (command.type === 'turn' || command.type === 'ready');
}
