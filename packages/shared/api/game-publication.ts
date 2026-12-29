import { discoveryAliases, type DiscoveryAlias } from './discovery-aliases.ts';
import { requireEpoch, requireExactKeys, requireOneOf, requireRecord, requireString } from './exact-object-decoding.ts';
import type { GroupScope } from './group-types.ts';

export { type DiscoveryAlias as GamePublicationAlias, discoveryAliases as gamePublicationAliases };

export interface GamePublication {
    readonly id: string;
    readonly aliases: readonly DiscoveryAlias[];
    readonly watch: boolean;
    readonly exhibition: boolean;
}

export interface GamePublicationSettings {
    readonly version: string;
    readonly occurrence: string;
    readonly host: boolean;
    readonly consented: boolean;
    readonly alias: DiscoveryAlias | null;
    readonly consents: number;
    readonly players: number;
    readonly published: boolean;
    readonly watch: boolean;
    readonly exhibition: boolean;
}

export type GamePublicationIntent =
    | Readonly<{ version: string; action: 'consent'; alias: DiscoveryAlias | null; }>
    | Readonly<{ version: string; action: 'publish'; watch: boolean; exhibition: boolean; }>
    | Readonly<{ version: string; action: 'withdraw' | 'hide' | 'remove-alias'; }>;

export function gamePublicationPath(scope: GroupScope) {
    return '/api/games/' + encodeURIComponent(scope.applicationId) + '/' + encodeURIComponent(scope.workspaceId);
}

export function isGamePublicationId(value: unknown): value is string {
    return typeof value === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function requireVersion(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
        throw new TypeError('Invalid match publication revision');
    }
    return value;
}

function readAlias(alias: unknown) {
    return alias === null ? null : requireOneOf(alias, discoveryAliases, 'Public alias');
}

function permissions(value: Record<string, unknown>) {
    const { watch, exhibition } = value;
    if (typeof watch !== 'boolean' || typeof exhibition !== 'boolean') {
        throw new TypeError('Missing viewing decision');
    }
    return { watch, exhibition };
}

export function decodeGamePublicationIntent(raw: unknown): GamePublicationIntent {
    const value = requireRecord(raw, 'Publication choice');
    const version = requireVersion(value.version);
    if (value.action === 'consent') {
        requireExactKeys(value, ['version', 'action', 'alias'], 'Consent');
        return { version, action: value.action, alias: readAlias(value.alias) };
    }
    if (value.action === 'publish') {
        requireExactKeys(value, ['version', 'action', 'watch', 'exhibition'], 'Publication');
        return { version, action: value.action, ...permissions(value) };
    }
    requireExactKeys(value, ['version', 'action'], 'Withdrawal');
    return { version, action: requireOneOf(value.action, ['withdraw', 'hide', 'remove-alias'], 'Withdrawal') };
}

export function decodeGamePublicationSettingsResponse(raw: unknown): { settings: GamePublicationSettings | null; } {
    const response = requireRecord(raw, 'Match publication');
    requireExactKeys(response, ['settings'], 'Match publication');
    if (response.settings === null) {
        return { settings: null };
    }
    const value = requireRecord(response.settings, 'Publication settings');
    requireExactKeys(value, [
        'occurrence',
        'version',
        'host',
        'consented',
        'alias',
        'players',
        'consents',
        'published',
        'watch',
        'exhibition'
    ], 'Publication settings');
    const { host, consented, players, consents, published } = value;
    const alias = readAlias(value.alias);
    const { watch, exhibition } = permissions(value);
    requireEpoch(players, 'Players');
    requireEpoch(consents, 'Consents');
    if (
        typeof host !== 'boolean' || typeof published !== 'boolean' || typeof consented !== 'boolean' ||
        players < 2 || consents > players || (consented ? !consents : alias !== null || consents === players) ||
        (published ? consents !== players : watch || exhibition)
    ) {
        throw new TypeError('Invalid publication settings');
    }
    return {
        settings: {
            occurrence: requireVersion(value.occurrence),
            version: requireVersion(value.version),
            host,
            consented,
            players,
            consents,
            published,
            alias,
            watch,
            exhibition
        }
    };
}

export function decodeGamePublicationResult(raw: unknown): { error: string | null; } {
    const response = requireRecord(raw, 'Publication result');
    requireExactKeys(response, ['error'], 'Publication result');
    const { error } = response;
    if (error !== null) {
        requireString(error, 'Publication error');
    }
    return { error };
}

export function decodeGamePublications(raw: unknown): { publications: readonly GamePublication[]; } {
    const response = requireRecord(raw, 'Public matches');
    requireExactKeys(response, ['publications'], 'Public matches');
    if (!Array.isArray(response.publications) || response.publications.length > 24) {
        throw new TypeError('Invalid public match list');
    }
    const ids = new Set<string>();
    const publications = response.publications.map((item): GamePublication => {
        const value = requireRecord(item, 'Public match');
        requireExactKeys(value, ['id', 'aliases', 'watch', 'exhibition'], 'Public match');
        const { id, aliases } = value;
        if (!isGamePublicationId(id) || ids.has(id) || !Array.isArray(aliases) || aliases.length > 6) {
            throw new TypeError('Invalid public match');
        }
        ids.add(id);
        return {
            id,
            aliases: aliases.map((alias) => requireOneOf(alias, discoveryAliases, 'Public alias')),
            ...permissions(value)
        };
    });
    return { publications };
}

export function decodeGamePublicationView(raw: unknown) {
    const response = requireRecord(raw, 'Match display');
    requireExactKeys(response, ['view'], 'Match display');
    return { view: requireRecord(response.view, 'Public match view') };
}
