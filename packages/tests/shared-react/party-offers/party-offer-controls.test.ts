// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PartyOfferControls } from '@shared-react/party-offers/party-offer-controls.tsx';
import type { PartyOfferSettings } from '@shared/api/parties/party-offer.ts';
import type { PartyRequest } from '@shared/api/parties/party-request.ts';

const settings: PartyOfferSettings = {
    ref: { applicationId: 'game', workspaceId: 'default', partyId: 'party' },
    rosterRevision: 3,
    expectedPartyRevision: 7,
    published: true,
    alias: null
};
const container = document.createElement('div');
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

it('limits publication to leaders and sends only personal consent at the displayed revisions', async () => {
    const root = createRoot(container);
    const requests: PartyRequest[] = [];
    const submit = (request: PartyRequest) => {
        requests.push(request);
    };
    try {
        await act(async () => root.render(createElement(PartyOfferControls, { settings, leader: false, disabled: false, submit })));
        expect(container.querySelector('button')).toBeNull();
        const select = container.querySelector('select');
        if (!select) {
            throw new Error('Missing alias control');
        }
        await act(async () => {
            select.value = 'Otter';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await act(async () =>
            root.render(createElement(PartyOfferControls, { settings: { ...settings, alias: 'Otter' }, leader: true, disabled: false, submit }))
        );
        await act(async () => {
            select.value = '';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await act(async () => container.querySelector('button')?.click());
        await act(async () =>
            root.render(createElement(PartyOfferControls, { settings: { ...settings, published: false }, leader: true, disabled: false, submit }))
        );
        expect(container.querySelector('select')).toBeNull();
        await act(async () => container.querySelector('button')?.click());
        expect(requests).toEqual([
            { ref: settings.ref, expectedRosterRevision: 3, intent: { action: 'set-offer-alias', expectedPartyRevision: 7, alias: 'Otter' } },
            { ref: settings.ref, expectedRosterRevision: 3, intent: { action: 'set-offer-alias', expectedPartyRevision: 7, alias: null } },
            { ref: settings.ref, expectedRosterRevision: 3, intent: { action: 'hide-offer', expectedPartyRevision: 7 } },
            { ref: settings.ref, expectedRosterRevision: 3, intent: { action: 'publish-offer', expectedPartyRevision: 7 } }
        ]);
    }
    finally {
        await act(async () => root.unmount());
    }
});
