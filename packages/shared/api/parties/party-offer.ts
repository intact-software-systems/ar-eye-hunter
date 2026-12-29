import { discoveryAliases, type DiscoveryAlias } from '../discovery/discovery-aliases.ts';
import { requireEpoch, requireExactKeys, requireOneOf, requireRecord } from '../exact-object-decoding.ts';
import { decodePartyRef, type PartyRef } from './party.ts';

export type PartyOfferIntent =
    | Readonly<{ action: 'publish-offer' | 'hide-offer'; expectedPartyRevision: number; }>
    | Readonly<{ action: 'set-offer-alias'; expectedPartyRevision: number; alias: DiscoveryAlias | null; }>;

export interface PartyOffer {
    readonly label: 'Party';
    readonly availability: 'open' | 'full';
    readonly aliases: readonly DiscoveryAlias[];
}

export interface PartyOffers {
    readonly offers: readonly PartyOffer[];
}

export interface PartyOfferSettings {
    readonly ref: PartyRef;
    readonly rosterRevision: number;
    readonly expectedPartyRevision: number;
    readonly published: boolean;
    readonly alias: DiscoveryAlias | null;
}

export interface PartyOfferSettingsResponse {
    readonly settings: PartyOfferSettings | null;
}

export function decodePartyOffers(value: unknown): PartyOffers {
    const response = requireRecord(value, 'Party offers');
    requireExactKeys(response, ['offers'], 'Party offers');
    if (!Array.isArray(response.offers) || response.offers.length > 24) {
        throw new TypeError('Invalid party offer page');
    }
    const offers = response.offers.map((item): PartyOffer => {
        const offer = requireRecord(item, 'Party offer');
        requireExactKeys(offer, ['label', 'availability', 'aliases'], 'Party offer');
        if (!Array.isArray(offer.aliases) || offer.aliases.length > 16) {
            throw new TypeError('Invalid party offer aliases');
        }
        return {
            label: requireOneOf(offer.label, ['Party'], 'Party label'),
            availability: requireOneOf(offer.availability, ['open', 'full'], 'Party availability'),
            aliases: offer.aliases.map((alias) => requireOneOf(alias, discoveryAliases, 'Public alias'))
        };
    });
    return { offers };
}

export function decodePartyOfferSettingsResponse(value: unknown): PartyOfferSettingsResponse {
    const response = requireRecord(value, 'Party offer settings response');
    requireExactKeys(response, ['settings'], 'Party offer settings response');
    if (response.settings === null) {
        return { settings: null };
    }
    const settings = requireRecord(response.settings, 'Party offer settings');
    requireExactKeys(
        settings,
        ['ref', 'expectedPartyRevision', 'rosterRevision', 'published', 'alias'],
        'Party offer settings'
    );
    requireEpoch(settings.expectedPartyRevision, 'Party revision');
    requireEpoch(settings.rosterRevision, 'Party roster revision');
    if (typeof settings.published !== 'boolean' || (!settings.published && settings.alias !== null)) {
        throw new TypeError('Invalid party publication or alias');
    }
    return {
        settings: {
            ref: decodePartyRef(settings.ref),
            expectedPartyRevision: settings.expectedPartyRevision,
            rosterRevision: settings.rosterRevision,
            published: settings.published,
            alias: settings.alias === null ? null : requireOneOf(settings.alias, discoveryAliases, 'Public alias')
        }
    };
}
