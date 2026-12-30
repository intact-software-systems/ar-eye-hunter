import { expect, it } from 'vitest';

import {
    decodeGamePublicationIntent,
    decodeGamePublications,
    decodeGamePublicationSettingsResponse
} from '@shared/api/discovery/game-publication.ts';

const version = 'a'.repeat(64);
const id = 'b42a6120-6721-4e7a-bf65-34bf45d65731';

it('separates consent, alias and host visibility choices and rejects claimed identities', () => {
    const consent = { action: 'consent', version, alias: null };
    expect(decodeGamePublicationIntent(consent)).toEqual(consent);
    for (const fields of [{ alias: 'Private name' }, { principalId: 'someone' }, { watch: true }, { version: '' }]) {
        expect(() => decodeGamePublicationIntent({ ...consent, ...fields })).toThrow();
    }
    const listing = { action: 'publish', version, watch: false, exhibition: true };
    expect(decodeGamePublicationIntent(listing)).toEqual(listing);
    expect(() => decodeGamePublicationIntent({ ...listing, watch: 'yes' })).toThrow();
});

it('accepts only opaque public references and approved aliases with no room or player metadata', () => {
    const game = { id, aliases: ['Fox'], watch: true, exhibition: false };
    expect(decodeGamePublications({ publications: [game] })).toEqual({ publications: [game] });
    for (const fields of [{ id: '../room' }, { aliases: ['alice'] }, { groupId: 'secret' }, { hand: [] }]) {
        expect(() => decodeGamePublications({ publications: [{ ...game, ...fields }] })).toThrow();
    }
    expect(() => decodeGamePublications({ publications: [game, game] })).toThrow();
});

it('fails closed for impossible consent totals or an alias on an unverified seat', () => {
    const settings = {
        version,
        occurrence: version,
        host: true,
        consented: false,
        alias: null,
        consents: 1,
        players: 4,
        published: false,
        watch: false,
        exhibition: false
    };
    expect(decodeGamePublicationSettingsResponse({ settings })).toEqual({ settings });
    for (const fields of [{ consents: 5 }, { alias: 'Fox' }, { published: true }, { watch: true }]) {
        expect(() => decodeGamePublicationSettingsResponse({ settings: { ...settings, ...fields } })).toThrow();
    }
});
