import vm from 'node:vm';

import { expect, it } from 'vitest';

import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';

import { bundlePageFrameScript } from '../../../tests/playwright/bundle-page-frame-script.ts';
import type { toFrameText } from '../../../tests/playwright/page-frame.ts';
import { toALSlimWireText } from '../shared/al-contracts/wire-form/to-al-slim-wire-text.ts';

it('gives a page the text of a frame, a message in the slim form as JSON', async () => {
    const page = vm.createContext({ Blob, TextDecoder });
    vm.runInContext(await bundlePageFrameScript(), page);
    const readText: typeof toFrameText = page.toFrameText;
    const message = newALUntargetedMessage({
        createdAtEpochMs: 1,
        senderId: 'a',
        route: newALRoute('room.notes', 'room-1', 'resource-1'),
        typeId: 'room.notes',
        resource: { text: 'hello' }
    });
    const slimText = toALSlimWireText(message);

    expect(readText('{ "protocol": 1 }')).toBe('{ "protocol": 1 }');
    expect(readText(new Blob(['x']))).toBeUndefined();
    expect(JSON.parse(readText(slimText)!)).toEqual(JSON.parse(JSON.stringify(message)));
    expect(JSON.parse(readText(new TextEncoder().encode(slimText))!)).toEqual(JSON.parse(JSON.stringify(message)));
});
