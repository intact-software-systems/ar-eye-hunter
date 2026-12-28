import { describe, expect, it } from 'vitest';

import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { resolveAlmSevereCells } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cells.ts';

/** The families of the lane that a cell of the profile may be of, as the lane creates them on the carrier. */
function createLaneCells(carrier: AlmConformanceCarrier) {
    return createAlmConformanceRecipes({
        group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        carrier,
        typeId: 'type',
        senderConnection: 'sender',
        receiverConnection: 'receiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent', 'three-agent'],
        principalIdsByRole: { sender: 'a', receiver: 'b', 'recipient-b': 'c' }
    });
}

describe('the lane cells of a severe-environment run', () => {
    it('show receipts, ordering and the rejoin on every carrier, and the hand-over where there is a carrier to take over', () => {
        const [ws, rtc, fallback] = ALM_CONFORMANCE_CARRIERS.map((carrier) => resolveAlmSevereCells(carrier).map(({ feature }) => feature));

        expect(ws).toEqual(['receipts', 'ordering', 'rejoin after a reload']);
        expect(rtc).toEqual(ws);
        expect(fallback).toEqual(['receipts', 'ordering', 'carrier hand-over', 'rejoin after a reload']);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('are cells the lane has over %s, of the family and the roles stated here', (carrier) => {
        const inLane = new Map(createLaneCells(carrier).map((scenario) => [scenario.scenarioKey, scenario]));

        for (const { scenarioKey, laneFamily, roles } of resolveAlmSevereCells(carrier)) {
            expect(inLane.get(scenarioKey)).toMatchObject({ laneFamily, roles });
        }
    });
});
