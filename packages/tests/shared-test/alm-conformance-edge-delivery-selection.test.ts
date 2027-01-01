import { expect, it } from 'vitest';

import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RallarBlackBoxTestRecord } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
    'names edge delivery on every connect of every %s cell when the lane selects it, and changes nothing else',
    (carrier) => {
        const input = toConformanceInput(carrier);
        const unselected = createAlmConformanceRecipes(input);
        const selected = createAlmConformanceRecipes({ ...input, edgeDelivery: 'default' });
        const connectOptions: RallarBlackBoxTestRecord[] = [];

        const selectedWithoutTheField = JSON.stringify(selected, (key, value) => {
            if (value?.kind === 'rtc.connect') {
                connectOptions.push(value.rallar);
            }
            return key === 'edgeDelivery' ? undefined : value;
        });

        expect(connectOptions.length).toBeGreaterThan(selected.length);
        for (const options of connectOptions) {
            expect(options).toMatchObject({ edgeDelivery: 'default' });
        }
        expect(selectedWithoutTheField).toEqual(JSON.stringify(unselected));
    }
);
