import type { DiscoveryAlias } from '@shared/api/discovery/discovery-aliases.ts';
import type {
    GamePublicationIntent,
    GamePublicationSettings
} from '@shared/api/discovery/game-publication.ts';
import { Either } from '@shared/resilience/Either.ts';

import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';

export interface PublicationMatch {
    readonly key: string;
    readonly occurrence: string;
    readonly players: readonly string[];
    readonly host: string;
    readonly online: boolean;
}

export interface PlayerConsent {
    readonly sessionId: string;
    readonly principalId: string;
    readonly alias: DiscoveryAlias | null;
}

export interface PublicationRecord {
    readonly key: string;
    readonly occurrence: string;
    readonly revision: number;
    readonly consents: readonly PlayerConsent[];
    readonly id: string | null;
    readonly watch: boolean;
    readonly exhibition: boolean;
}

export interface PublicationChange {
    readonly sessionId: string;
    readonly principalId: string | null;
    readonly intent: GamePublicationIntent;
    readonly id: string;
}

function currentRecord(match: PublicationMatch, stored: PublicationRecord | null): PublicationRecord {
    if (stored && stored.key === match.key && stored.occurrence === match.occurrence) {
        if (
            stored.consents.some((row) => !match.players.includes(row.sessionId)) ||
            stored.id && stored.consents.length !== match.players.length
        ) {
            throw new TypeError('Stored consent does not match this roster');
        }
        return stored;
    }
    return {
        key: match.key,
        occurrence: match.occurrence,
        revision: 0,
        consents: [],
        id: null,
        watch: false,
        exhibition: false
    };
}

export function toPublicationSettings(
    match: PublicationMatch,
    stored: PublicationRecord | null,
    sessionId: string
): GamePublicationSettings {
    const current = currentRecord(match, stored);
    const consent = current.consents.find((row) => row.sessionId === sessionId);
    return {
        occurrence: match.occurrence,
        version: computeSha256CanonicalJson([match.occurrence, current.revision]),
        host: sessionId === match.host,
        players: match.players.length,
        consents: current.consents.length,
        consented: !!consent,
        alias: consent?.alias ?? null,
        published: !!current.id,
        watch: current.watch,
        exhibition: current.exhibition
    };
}

export function computePublicationChange(
    match: PublicationMatch,
    stored: PublicationRecord | null,
    change: PublicationChange
): Either<string, PublicationRecord> {
    const { sessionId, principalId, intent, id } = change;
    const settings = toPublicationSettings(match, stored, sessionId);
    if (!match.players.includes(sessionId) || intent.version !== settings.version) {
        return Either.ofLeft('The match or publication changed. Refresh and try again.');
    }
    const current = currentRecord(match, stored);
    const next = { ...current, revision: current.revision + 1 };
    const own = current.consents.find((row) => row.sessionId === sessionId);
    const others = current.consents.filter((row) => row.sessionId !== sessionId);
    const hidden = { ...next, id: null, watch: false, exhibition: false };
    switch (intent.action) {
        case 'hide':
            return settings.host ? Either.ofRight(hidden) : Either.ofLeft('Only the host may hide a listing.');
        case 'withdraw':
            return Either.ofRight({ ...hidden, consents: others });
        case 'remove-alias':
            return Either.ofRight({
                ...next,
                consents: current.consents.map((row) => row === own ? { ...row, alias: null } : row)
            });
        case 'consent': {
            if (
                !match.online || !principalId || own && own.principalId !== principalId ||
                others.some((row) => row.principalId === principalId)
            ) {
                return Either.ofLeft('Each player must be present and use their own account.');
            }
            const consents = [...others, { sessionId, principalId, alias: intent.alias }].sort((a, b) =>
                a.sessionId < b.sessionId ? -1 : 1
            );
            return Either.ofRight({ ...next, consents });
        }
        case 'publish':
            if (
                !match.online || !settings.host || !own || own.principalId !== principalId ||
                others.length + 1 !== match.players.length
            ) {
                return Either.ofLeft('The host needs approval from every current player.');
            }
            return Either.ofRight({
                ...next,
                id: current.id ?? id,
                watch: intent.watch,
                exhibition: intent.exhibition
            });
    }
}
