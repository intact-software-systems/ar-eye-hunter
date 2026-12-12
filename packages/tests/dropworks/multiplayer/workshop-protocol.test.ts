import { describe, expect, it } from 'vitest';

import {
    decodeWorkshopPacket,
    WORKSHOP_PROTOCOL
} from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';

describe('Dropworks workshop protocol', () => {
    it('asks a player whose catalog predates one-line boards to reload before joining', () => {
        const hello = { type: 'hello', protocol: 6, directorEpoch: 1, join: 1, epoch: 1, revision: -1, sequence: 0 };
        expect(decodeWorkshopPacket(hello).left).toBe('other-protocol-hello');
    });

    it('refuses a board change whose board is not a key', () => {
        const command = { kind: 'board', board: 'train', seq: 1, join: 1, epoch: 1, sequence: 1 };
        const action = { type: 'action', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, command };
        expect(decodeWorkshopPacket(action).right).toMatchObject({ command: { kind: 'board', board: 'train' } });
        expect(decodeWorkshopPacket({ ...action, command: { ...command, board: 4 } }).left).toBe('malformed-packet');
    });
});
