import { expect, it } from 'vitest';

import { decodePartyOffers, decodePartyOfferSettingsResponse } from '@shared/api/parties/party-offer.ts';

it('rejects personal fields, arbitrary aliases and unbounded party listings on the wire', () => {
    const offer = { label: 'Party', availability: 'open', aliases: ['Otter'] };
    expect(decodePartyOffers({ offers: [offer] })).toEqual({ offers: [offer] });
    expect(() => decodePartyOffers({ offers: [], count: 3 })).toThrow();
    expect(() => decodePartyOffers({ offers: Array(25).fill(offer) })).toThrow();
    for (
        const unexpected of [{ partyId: 'private' }, { members: [] }, { aliases: ['Alice'] }, { availability: 'watch' }, { label: 'Private Hearts' }, {
            aliases: Array(17).fill('Otter')
        }]
    ) {
        expect(() => decodePartyOffers({ offers: [{ ...offer, ...unexpected }] })).toThrow();
    }
});

it('accepts only complete personal publication settings with a scoped reference and current revisions', () => {
    const settings = {
        ref: { applicationId: 'game', workspaceId: 'default', partyId: 'one' },
        expectedPartyRevision: 2,
        rosterRevision: 1,
        published: true,
        alias: 'Otter'
    };
    expect(decodePartyOfferSettingsResponse({ settings })).toEqual({ settings });
    expect(decodePartyOfferSettingsResponse({ settings: null })).toEqual({ settings: null });
    for (const invalid of [{ published: false }, { alias: 'Alice' }, { expectedPartyRevision: -1 }, { ref: { partyId: 'one' } }, { principalId: 'alice' }]) {
        expect(() => decodePartyOfferSettingsResponse({ settings: { ...settings, ...invalid } })).toThrow();
    }
});
