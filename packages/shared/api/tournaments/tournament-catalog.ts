import { jsonEquals } from '../../repository/state-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeStateScope, type StateScope } from '../state-types.ts';
import { decodeTournamentRef } from './decode-tournament-match-binding.ts';
import { decodeTournamentTitle, tournamentDecisionReasons, tournamentMatchStatuses } from './decode-tournament.ts';
import type { Tournament, TournamentMatch, TournamentRef } from './tournament-types.ts';

export const tournamentCatalogViews = ['public', 'mine', 'showcase'] as const;
export type TournamentCatalogView = typeof tournamentCatalogViews[number];

export interface PublishedMatch {
    readonly slot: TournamentMatch['slot'];
    readonly status: TournamentMatch['status'];
    readonly scheduledAtEpochMs: number | null;
    readonly result: NonNullable<TournamentMatch['resolution']>['reason'] | null;
}

export interface TournamentCatalogEntry {
    readonly ref: TournamentRef;
    readonly title: string;
    readonly organizerPrincipalId?: string;
    readonly matches?: readonly PublishedMatch[];
    readonly status: Tournament['status'];
    readonly activeEntrantCount?: number;
    readonly nextScheduledAtEpochMs: number | null;
}

export interface TournamentCatalogPage {
    readonly scope: StateScope;
    readonly principalId: string;
    readonly view: TournamentCatalogView;
    readonly observedAtEpochMs: number;
    readonly entries: readonly TournamentCatalogEntry[];
    readonly nextCursor: string | null;
}

export function decodeTournamentCatalogPage(value: unknown): TournamentCatalogPage {
    const page = requireRecord(value, 'Tournament catalogue');
    requireExactKeys(
        page,
        ['scope', 'principalId', 'view', 'observedAtEpochMs', 'entries', 'nextCursor'],
        'Tournament catalogue'
    );
    const scope = decodeStateScope(page.scope);
    const view = requireOneOf(page.view, tournamentCatalogViews, 'Tournament catalogue view');
    requireEpoch(page.observedAtEpochMs, 'Tournament catalogue observation');
    if (!Array.isArray(page.entries) || page.entries.length > 50) {
        throw new TypeError('Tournament catalogue entries are invalid');
    }
    const entries = page.entries.map((entry) => decodeTournamentCatalogEntry(entry, view));
    const ids = entries.map((entry) => entry.ref.tournamentId);
    if (
        new Set(ids).size !== ids.length ||
        entries.some((entry) =>
            !jsonEquals(scope, { applicationId: entry.ref.applicationId, workspaceId: entry.ref.workspaceId })
        )
    ) {
        throw new TypeError('Tournament catalogue entries repeat or differ from the scope');
    }
    if (page.nextCursor !== null) {
        requireString(page.nextCursor, 'Tournament catalogue continuation');
    }
    return {
        scope,
        principalId: assertValidRallarRouteId(page.principalId),
        view,
        observedAtEpochMs: page.observedAtEpochMs,
        entries,
        nextCursor: page.nextCursor
    };
}

function decodeTournamentCatalogEntry(value: unknown, view: TournamentCatalogView): TournamentCatalogEntry {
    const entry = requireRecord(value, 'Tournament catalogue entry');
    requireExactKeys(entry, [
        'ref',
        'title',
        ...(view === 'showcase' ? ['matches'] : ['organizerPrincipalId', 'activeEntrantCount']),
        'status',
        'nextScheduledAtEpochMs'
    ], 'Tournament catalogue entry');
    if (entry.nextScheduledAtEpochMs !== null) {
        requireEpoch(entry.nextScheduledAtEpochMs, 'Tournament next schedule');
    }
    const status = requireOneOf(
        entry.status,
        ['registration', 'active', 'complete', 'cancelled'],
        'Tournament catalogue status'
    );
    return {
        ref: decodeTournamentRef(entry.ref),
        title: decodeTournamentTitle(entry.title),
        ...(view === 'showcase' ? { matches: decodeMatches(entry.matches, status) } : decodeParticipants(entry)),
        status,
        nextScheduledAtEpochMs: entry.nextScheduledAtEpochMs
    };
}

function decodeParticipants(entry: Record<string, unknown>) {
    requireEpoch(entry.activeEntrantCount, 'Tournament active entrant count');
    if (entry.activeEntrantCount > 4) {
        throw new TypeError('Tournament active entrant count exceeds capacity');
    }
    return {
        organizerPrincipalId: assertValidRallarRouteId(entry.organizerPrincipalId),
        activeEntrantCount: entry.activeEntrantCount
    };
}

function decodeMatches(value: unknown, status: Tournament['status']): readonly PublishedMatch[] {
    if (Array.isArray(value) && value.length === 0 && (status === 'registration' || status === 'cancelled')) {
        return [];
    }
    if (status === 'registration' || !Array.isArray(value) || value.length !== 3) {
        throw new TypeError('Expected two semifinals and a final');
    }
    const slots = ['semifinal-1', 'semifinal-2', 'final'] as const;
    return value.map((item, index) => {
        const match = requireRecord(item, 'Published match');
        requireExactKeys(match, ['slot', 'status', 'scheduledAtEpochMs', 'result'], 'Published match');
        const { scheduledAtEpochMs, slot, result } = match;
        if (slot !== slots[index]) {
            throw new TypeError('Unexpected tournament slot');
        }
        if (scheduledAtEpochMs !== null) {
            requireEpoch(scheduledAtEpochMs, 'Published match schedule');
        }
        return {
            slot: slots[index],
            status: requireOneOf(match.status, tournamentMatchStatuses, 'Tournament match status'),
            scheduledAtEpochMs,
            result: result === null ? null : requireOneOf(result, tournamentDecisionReasons, 'Decision')
        };
    });
}
