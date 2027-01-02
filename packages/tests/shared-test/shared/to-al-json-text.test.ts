import { expect, it } from 'vitest';

import { toALJsonText } from '@shared-test/shared/to-al-json-text.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';

import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';

const MESSAGE = newALUntargetedMessage({
    createdAtEpochMs: 1,
    senderId: 'a',
    route: newALRoute('room.notes', 'room-1', 'resource-1'),
    typeId: 'room.notes',
    resource: { text: 'hello' }
});

it('writes a message in the slim form out as JSON', () => {
    expect(JSON.parse(toALJsonText(toALWireText(MESSAGE)))).toEqual(JSON.parse(JSON.stringify(MESSAGE)));
});

it.each(['{ "id":  1 }', 'time-sync 1 2', '', 'al5{"id":'])('leaves %j as it is', (text) => {
    expect(toALJsonText(text)).toBe(text);
});
