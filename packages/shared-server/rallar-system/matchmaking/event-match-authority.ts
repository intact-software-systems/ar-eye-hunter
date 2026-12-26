import {
    sameEventMatchFormat,
    type EventMatchFormat,
    type EventMatchSnapshot
} from '@shared/api/matchmaking/event-match.ts';
import type { EventInvitationService } from '../room-events/invitations/event-invitation-service.ts';
import type { GatheringAuthority, GatheringManager } from '../room-events/invitations/read-event-invitation.ts';
import type { MatchmakingCommand } from './matchmaking-command.ts';
import {
    canMatchGatherings,
    compareMatchmakingSearches,
    type MatchmakingGathering,
    type MatchmakingPool,
    type MatchmakingSearch
} from './matchmaking-pool.ts';

export interface EventMatchAuthority {
    readonly manager: GatheringAuthority;
    readonly stale: readonly string[];
    readonly gathering: MatchmakingGathering | null;
    readonly opponent: GatheringAuthority | null;
}

export interface EventMatchRead {
    readonly invitations: Pick<EventInvitationService, 'readAvailableGathering'>;
    readonly pool: MatchmakingPool;
    readonly now: number;
    readonly formats: readonly EventMatchFormat[];
}

function liveTicket(pool: MatchmakingPool, groupId: string, now: number) {
    const proposal = pool.proposals.find((row) =>
        row.expiresAtEpochMs > now && row.participants.some((ticket) => ticket.gathering?.groupId === groupId)
    );
    const search = proposal?.participants.find((ticket) => ticket.gathering?.groupId === groupId) ??
        pool.searching.find((ticket) => ticket.gathering?.groupId === groupId && ticket.expiresAtEpochMs > now);
    return { search, proposal };
}

async function readOpponent(input: EventMatchRead, ticket: MatchmakingSearch) {
    const gathering = ticket.gathering;
    if (!gathering) {
        return null;
    }
    const source = { ...input.pool.scope, groupId: gathering.groupId };
    const manager = await input.invitations.readAvailableGathering({
        source,
        principalId: ticket.principalId,
        sessionId: ticket.sessionId
    }, input.now);
    return manager?.available && manager.revision === gathering.rosterRevision ? manager : null;
}

export async function currentTicket(input: EventMatchRead, actor: GatheringManager, manager: GatheringAuthority) {
    const { search, proposal } = liveTicket(input.pool, actor.source.groupId, input.now);
    if (!search?.gathering) {
        return null;
    }
    const gathering = search.gathering;
    const stale = { stale: search.principalId };
    if (
        !manager.available || search.sessionId !== actor.sessionId || gathering.rosterRevision !== manager.revision ||
        !input.formats.some((format) => sameEventMatchFormat(format, gathering))
    ) {
        return stale;
    }
    const other = proposal?.participants.find((member) => member.searchId !== search.searchId);
    const opponent = other ? await readOpponent(input, other) : null;
    if (other && !opponent) {
        return stale;
    }
    return { search, gathering, proposal, other, opponent };
}

export async function readEventMatchView(
    input: EventMatchRead,
    actor: GatheringManager
): Promise<EventMatchSnapshot | null> {
    const manager = await input.invitations.readAvailableGathering(actor, input.now);
    if (!manager) {
        return null;
    }
    const current = await currentTicket(input, actor, manager);
    const view = {
        source: actor.source,
        rosterRevision: manager.revision,
        size: manager.members.length,
        observedAtEpochMs: input.now
    };
    if (!current || 'stale' in current) {
        return {
            ...view,
            status: 'idle',
            searchId: null,
            activity: null,
            opponentSize: null,
            host: false,
            expiresAtEpochMs: null
        };
    }
    const { search, gathering, proposal, other } = current;
    return {
        ...view,
        status: proposal ? 'proposed' : 'searching',
        searchId: search.searchId,
        activity: gathering.activity,
        opponentSize: other?.gathering?.size ?? null,
        host: proposal?.leaderPrincipalId === actor.principalId,
        expiresAtEpochMs: proposal?.expiresAtEpochMs ?? search.expiresAtEpochMs
    };
}

/** Only read compatible candidates up to the first live opponent. Retire stale predecessors in the pool CAS. */
export async function readEventMatchAuthority(
    input: EventMatchRead,
    command: MatchmakingCommand
): Promise<EventMatchAuthority | null> {
    const { groupId, request, principalId, sessionId } = command;
    if (!groupId) {
        return null;
    }
    const actor = { source: { ...command.scope, groupId }, principalId, sessionId };
    const manager = await input.invitations.readAvailableGathering(actor, input.now);
    if (!manager) {
        return null;
    }
    const stale: string[] = [];
    const empty = { manager, stale, gathering: null, opponent: null };
    if (request.action !== 'start-event' || !manager.available || request.rosterRevision !== manager.revision) {
        return empty;
    }
    const format = command.policy?.eventFormats?.find((candidate) => candidate.activity === request.activity);
    if (!format || !input.formats.some((current) => sameEventMatchFormat(current, format))) {
        return empty;
    }
    const gathering = {
        ...format,
        groupId,
        rosterRevision: manager.revision,
        size: manager.members.length,
        validBeforeEpochMs: manager.validBeforeEpochMs
    };
    const current = await currentTicket(input, actor, manager);
    if (current) {
        if (!('stale' in current)) {
            return { ...empty, gathering };
        }
        stale.push(current.stale);
    }
    for (const ticket of input.pool.searching.toSorted(compareMatchmakingSearches)) {
        if (
            !ticket.gathering || ticket.expiresAtEpochMs <= input.now ||
            !canMatchGatherings(ticket.gathering, gathering)
        ) {
            continue;
        }
        const opponent = await readOpponent(input, ticket);
        if (opponent) {
            return { manager, stale, gathering, opponent };
        }
        stale.push(ticket.principalId);
    }
    return { ...empty, gathering };
}
