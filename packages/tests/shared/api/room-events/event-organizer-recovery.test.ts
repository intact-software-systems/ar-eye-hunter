import { expect, it } from 'vitest';
import { decodeRoomEvent, decodeRoomEventCommand } from '@shared/api/room-events/decode-room-event.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';

it('persists explicit organizer recovery with independent grace and priority defaults', () => {
    const lobby = { applicationId: 'club', workspaceId: 'venue', groupId: 'pickup' };
    const command = decodeRoomEventCommand({ action: 'create', courts: [{ groupId: 'west', capacity: 2 }], closesAt: 900_000,
        organizerRecovery: { replacementId: 'sam', deputyId: 'pat' } });
    if (command.action !== 'create') throw new Error('Expected event creation');
    const event = createRoomEvent({ lobby, organizerId: 'lee', nowEpochMs: 100, command });
    expect(decodeRoomEvent(event).organizerRecovery).toEqual({
        replacementId: 'sam', deputyId: 'pat', graceMs: 120_000, tierWindowMs: 60_000, policyRevision: 1, loss: null
    });
    expect(() => decodeRoomEventCommand({ ...command, organizerRecovery: { graceMs: Number.MAX_SAFE_INTEGER } })).toThrow();
});
