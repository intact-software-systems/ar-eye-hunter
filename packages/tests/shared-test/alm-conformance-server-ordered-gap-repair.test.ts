import { expect, it } from 'vitest';

import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const SIBLING = 'alm-ws-server-ordered-gap-repair-sibling';

it('loses the second write at the sibling\'s page before any write, and hands it over only once that page asked the server', () => {
    const scenario = createAlmConformanceRecipes(toConformanceInput('ws'))
        .find(({ scenarioId }) => scenarioId === 'server-ordered-gap-repair')!;
    const commands = scenario.sibling!.commands;
    const names = commands.map(({ commandId }) => commandId?.replace(`${SIBLING}-`, ''));
    const body = commands.slice(names.indexOf('withhold-lost'), names.indexOf('each-write-once') + 1);

    expect(body.map(({ commandId }) => commandId?.replace(`${SIBLING}-`, ''))).toEqual([
        'withhold-lost',
        'profile-1-arrived',
        'asked-server',
        'receive-all',
        'profile-2-arrived',
        'profile-3-arrived',
        'asked-for-lost',
        'profile-2-arrived-after-asked-server',
        'profile-3-arrived-after-profile-2-arrived',
        'each-write-once'
    ]);
    expect(body[0]).toMatchObject({
        kind: 'fault.inject',
        carrier: 'product-socket',
        action: {
            withholdReceived: '-ws-server-ordered-gap-repair-sender-profile-2:principal-state:event:'
        }
    });
    expect(body[2]).toMatchObject({
        kind: 'wait',
        match: {
            topic: 'rallar.browser.alm.inbound_diagnostics',
            payloadFields: {
                'data.kind': 'claim-settled',
                'data.payloadKind': 'send-control',
                'data.typeId': 'al.control.repair.v3',
                'data.outcome': 'completed'
            }
        }
    });
    expect(body.at(-1)).toMatchObject({
        kind: 'wait',
        count: 3,
        match: { contains: '-ws-server-ordered-gap-repair-sender-profile-' }
    });
});
