import { decodeRoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import { describe, expect, it } from 'vitest';

const append = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'go' };
const rolling = { ...append, roll: { dice: 2, sides: 6 } };
const command = {
    roomRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
    principalId: 'ada',
    sessionId: 'ada-session',
    requestId: 'move-list-request-0001',
    change: rolling
};

describe('a stored room move list command', () => {
    it('carries the values rolled for its move', () => {
        const stored = { ...command, rolled: [1, 6] };
        expect(decodeRoomMoveListCommand(stored)).toStrictEqual(stored);
    });

    it.each([
        ['values for a move without a roll', { change: append, rolled: [1, 6] }],
        ['too few values', { rolled: [1] }],
        ['too many values', { rolled: [1, 2, 3] }],
        ['a value above the sides', { rolled: [1, 7] }]
    ])('is invalid with %s', (_name, facts) => {
        expect(() => decodeRoomMoveListCommand({ ...command, ...facts })).toThrow(/rolled value/i);
    });
});
