import type { ClientPrincipal, ClientSession } from '@shared/api/client-types.ts';
import type { MatchmakingRefusal } from '@shared/api/matchmaking/matchmaking-request.ts';
import { Either } from '@shared/resilience/Either.ts';

import { fenceRuntimeStateEntry } from '../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import {
    CLIENT_STATE_PRINCIPALS_NAMESPACE,
    CLIENT_STATE_SESSIONS_NAMESPACE
} from '../client-state/persistence/client-state-runtime-namespaces.ts';
import { PARTY_RECORDS_NAMESPACE } from '../parties/persistence/party-account.ts';
import type { PartyRepository } from '../parties/persistence/party-repository.ts';
import { isClientSnapshotSessionLive } from '../presence/snapshot-presence.ts';
import type { MatchmakingCommand } from './matchmaking-command.ts';
import type { MatchmakingPartyStart } from './matchmaking-party-search.ts';
import { activeMatchmakingSearches, type MatchmakingActor, type MatchmakingProposal } from './matchmaking-pool.ts';
import type { MatchmakingRepository } from './matchmaking-repository.ts';
import type { MatchmakingService } from './matchmaking-service.ts';

export interface MatchmakingPartyAuthority {
    readonly parties: readonly PartyRepository.Read[];
    readonly presence: readonly PartyMemberPresenceRead[];
}

interface PartyMemberPresenceRead {
    readonly principal: RuntimeStateEntryValue<ClientPrincipal> | undefined;
    readonly sessions: readonly RuntimeStateEntryValue<ClientSession>[];
}

export interface MatchmakingPartyPresence {
    readonly members: readonly MatchmakingActor[];
    readonly guards: readonly RuntimeStateGuardedBatchEffect[];
    readonly validBeforeEpochMs: number | null;
}

export interface MatchmakingPartyAuthorityInput {
    readonly command: MatchmakingCommand;
    readonly pool: MatchmakingRepository.Read;
    readonly requestedParty: PartyRepository.Read | null;
    readonly parties: PartyRepository;
    readonly clients: MatchmakingService.Dependencies['clients'];
    readonly current: MatchmakingProposal | undefined;
    readonly finalConfirmation: boolean;
}

export async function readMatchmakingPartyAuthority(
    input: MatchmakingPartyAuthorityInput
): Promise<MatchmakingPartyAuthority> {
    const { command, pool } = input;
    const actorParty = pool.partyAccounts[command.principalId]?.account.partyId ?? null;
    const proposalSearches = new Set(input.current?.participants.map((player) => player.searchId) ?? []);
    const refs = command.request.action === 'start-party'
        ? actorParty === command.request.partyId ? [{ ...command.scope, partyId: actorParty }] : []
        : pool.partySearches.filter((party) => party.searchIds.some((id) => proposalSearches.has(id))).map((party) =>
            party.ref
        );
    const parties = await Promise.all(refs.map((ref) =>
        input.requestedParty?.ref.partyId === ref.partyId
            ? input.requestedParty
            : input.parties.read(ref)
    ));
    const start = command.request.action === 'start-party' ? parties[0]?.record : null;
    const members = start?.leaderPrincipalId === command.principalId
        ? start.members
        : input.finalConfirmation
        ? parties.flatMap((party) => party.record?.members ?? [])
        : [];
    const presence = await Promise.all(members.map(async ({ principalId }): Promise<PartyMemberPresenceRead> => {
        const client = await input.clients.readPrincipalSnapshot({ ...command.scope, principalId });
        // Snapshots locate connected devices. The session entries supply their own conditional write guards.
        const entries = await Promise.all(
            (client?.snapshot.activeSessions ?? []).map((session) => input.clients.findSessionEntry(session))
        );
        return { principal: client?.principal, sessions: entries.filter((entry) => entry !== undefined) };
    }));
    return { parties, presence };
}

export function findActiveMatchmakingLogin(
    read: MatchmakingService.Read,
    principalId: string,
    sessionId: string
): PersistedAuthSession | undefined {
    return read.sessions.find(({ value }) =>
        value.sessionId === sessionId && value.clientId === principalId && !value.guestRoom &&
        value.expiresAtEpochMs > read.nowEpochMs
    )?.value;
}

/** A party member can confirm on a different device while remaining online under another active login. */
export function computeMatchmakingPartyPresence(read: MatchmakingService.Read): MatchmakingPartyPresence | undefined {
    const members: MatchmakingActor[] = [];
    const guards: RuntimeStateGuardedBatchEffect[] = [];
    let deadline = Infinity;
    for (const { principal, sessions } of read.partyAuthority.presence) {
        if (principal?.value.status !== 'active') {
            return undefined;
        }
        const { principalId } = principal.value;
        const devices = sessions.filter(({ value }) =>
            isClientSnapshotSessionLive(value, read.nowEpochMs) && value.disconnectedAtEpochMs === null
        );
        const authenticated = devices.flatMap((device) => {
            const login = findActiveMatchmakingLogin(read, principalId, device.value.sessionId);
            return login ? [{ device, login }] : [];
        }).toSorted((left, right) =>
            left.login.sessionId < right.login.sessionId ? -1 : left.login.sessionId > right.login.sessionId ? 1 : 0
        );
        const selected = authenticated.find(({ login }) => login.sessionId === read.command.sessionId) ??
            authenticated[0];
        if (!selected) {
            return undefined;
        }
        const { device, login } = selected;
        guards.push(
            fenceRuntimeStateEntry(CLIENT_STATE_PRINCIPALS_NAMESPACE, principal.entry),
            fenceRuntimeStateEntry(CLIENT_STATE_SESSIONS_NAMESPACE, device.entry)
        );
        deadline = Math.min(deadline, device.value.expiresAtEpochMs, login.expiresAtEpochMs);
        members.push({
            principalId,
            sessionId: login.sessionId,
            sessionIssuedAtEpochMs: login.issuedAtEpochMs,
            sessionExpiresAtEpochMs: login.expiresAtEpochMs
        });
    }
    return { members, guards, validBeforeEpochMs: members.length ? deadline : null };
}

export function computeMatchmakingPartyStart(
    read: MatchmakingService.Read,
    presence: MatchmakingPartyPresence | undefined
): Either<MatchmakingRefusal, MatchmakingPartyStart> {
    const { command, partyAuthority, pool } = read;
    if (command.request.action !== 'start-party') {
        throw new TypeError('Party matchmaking start requires a party request');
    }
    const request = command.request;
    const party = partyAuthority.parties.find((read) => read.ref.partyId === request.partyId)?.record;
    if (
        pool.partyAccounts[command.principalId]?.account.partyId !== command.request.partyId ||
        party?.status !== 'active' || party.rosterRevision !== command.request.rosterRevision ||
        !party.members.some((member) => member.principalId === command.principalId)
    ) {
        return Either.ofLeft('party-changed');
    }
    if (party.leaderPrincipalId !== command.principalId) {
        return Either.ofLeft('party-leader-required');
    }
    if (!presence) {
        return Either.ofLeft('party-member-away');
    }
    return Either.ofRight({
        ref: party.ref,
        rosterRevision: party.rosterRevision,
        leaderPrincipalId: party.leaderPrincipalId,
        members: presence.members
    });
}

export function areMatchmakingPartiesCurrent(input: MatchmakingService.Read): boolean {
    const searches = activeMatchmakingSearches(input.pool.pool);
    return input.partyAuthority.parties.every((read) => {
        const binding = input.pool.partySearches.find((party) => party.ref.partyId === read.ref.partyId);
        if (binding === undefined) {
            return input.command.request.action === 'start-party';
        }
        const party = read.record;
        const members = searches.filter((search) => binding.searchIds.includes(search.searchId)).map((search) =>
            search.principalId
        );
        return party?.status === 'active' && party.rosterRevision === binding.rosterRevision &&
            party.leaderPrincipalId === binding.leaderPrincipalId && party.members.length === members.length &&
            party.members.every((member) => members.includes(member.principalId));
    });
}

export interface MatchmakingAuthority {
    readonly guards: readonly RuntimeStateGuardedBatchEffect[];
    readonly partySettingsPrincipalIds: readonly string[];
}

export function computeMatchmakingPartyGuards(read: MatchmakingService.Read): MatchmakingAuthority {
    const guards: RuntimeStateGuardedBatchEffect[] = [];
    const partySettingsPrincipalIds: string[] = [];
    for (const { entry, record } of read.partyAuthority.parties) {
        if (entry === null || record === null) {
            throw new TypeError('Accepted party search requires an observed party record');
        }
        guards.push(fenceRuntimeStateEntry(PARTY_RECORDS_NAMESPACE, entry));
        if (read.partyOffersEnabled) {
            partySettingsPrincipalIds.push(...record.members.map((member) => member.principalId));
        }
    }
    return { guards, partySettingsPrincipalIds };
}
