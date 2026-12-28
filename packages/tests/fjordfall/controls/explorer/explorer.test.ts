import { expect, it } from 'vitest';

import { decodeExplorer, defaultExplorer, explorerLooks, explorerOptions } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';

it('starts on Summit and restores all four looks and each independent choice', () => {
    expect(defaultExplorer).toEqual(explorerLooks.Summit);
    expect(Object.keys(explorerLooks)).toEqual(['Summit', 'Robot', 'Fox', 'Diver']);
    for (const look of Object.values(explorerLooks)) {
        expect(decodeExplorer(structuredClone(look))).toEqual(look);
    }
    for (const [field, options] of Object.entries(explorerOptions)) {
        for (const option of options) {
            const value = { ...explorerLooks.Fox, [field]: option };
            expect(decodeExplorer(value)).toEqual(value);
        }
    }
});

it('uses the default explorer when saved choices are missing, invalid or include foreign data', () => {
    const { hair, ...partial } = explorerLooks.Robot;
    for (const value of [undefined, null, 'Robot', [], partial, { ...partial, hair: 'Gold' }, { ...explorerLooks.Diver, extra: true }]) {
        expect(decodeExplorer(value)).toEqual(defaultExplorer);
    }
});
