import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { parseAuthoritativeGroupSnapshot } from '../../../packages/shared/api/authoritative-state-validation.ts';
import { decodePartyView } from '../../../packages/shared/api/parties/party-view.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { tableRules } from '../src/private/private-table-rules.ts';
import { readTableParticipants, scope } from '../src/table-participants.ts';

export interface VerifiedPlayer {
    readonly groupId: string;
    readonly principalId: string;
    readonly owner: string;
    readonly gameId: string;
    readonly version: number;
    readonly count: number;
}

export interface TableCredentials {
    readonly principalId: string;
    readonly sessionId: string;
    readonly request: RequestInit;
}

export const workspace = `/apps/${scope.applicationId}/workspaces/${scope.workspaceId}`;

class StateReadThrottled extends Error {}

// A burst of moves can exhaust the State API read budget without revoking the player.
// Retry the pair together so a delayed group read never reuses an earlier session check.
export const verification = TryWithPolicy.defaults()
    .maxAttempts(4)
    .retryIntervalMsecs(500)
    .maxElapsedMsecs(5000)
    .retryIf((cause) => cause instanceof StateReadThrottled);

export function readCredentials(input: ApiJsonValue): TableCredentials | undefined {
    if (!isApiJsonObject(input)) {
        return;
    }
    const { sessionId, principalId, authorization } = input;
    if (
        typeof sessionId !== 'string' || !validateRallarRouteId(sessionId).ok ||
        typeof principalId !== 'string' || !principalId || typeof authorization !== 'string' ||
        !authorization.startsWith('Bearer ')
    ) {
        return;
    }
    const request: RequestInit = {
        headers: { authorization, 'x-client-id': principalId },
        // Workers reject 'error'. Keep credentials on the original URL and require a direct 200.
        redirect: 'manual',
        signal: AbortSignal.timeout(5000)
    };
    return { principalId, sessionId, request };
}

// The party reader authenticates the bearer even before a guest has a room.
export async function verifyAccount(target: string, principalId: string, request: RequestInit) {
    const response = await readState(target + '/api/parties' + workspace, request);
    if (response.status !== 200) {
        await response.body?.cancel();
        return false;
    }
    const account = decodePartyView(await response.json());
    return account.principalId === principalId && account.scope.applicationId === scope.applicationId &&
        account.scope.workspaceId === scope.workspaceId;
}

export async function verifyPlayer(target: string, input: ApiJsonValue): Promise<VerifiedPlayer | undefined> {
    const credentials = readCredentials(input);
    if (!credentials || !isApiJsonObject(input) || typeof input.groupId !== 'string') {
        return;
    }
    return (await verifySeat(target, input.groupId, credentials))?.player;
}

export async function verifySeat(target: string, groupId: string, credentials: TableCredentials) {
    if (!validateRallarRouteId(groupId).ok) {
        return;
    }
    const { principalId } = credentials;
    const path = target + '/api/state' + workspace + '/groups/' + encodeURIComponent(groupId);
    try {
        const snapshot = await verification.run(() => readSeatSnapshot(path, groupId, credentials));
        if (!snapshot) {
            return;
        }
        const { group } = snapshot;
        const rules = tableRules(group);
        if (!rules) {
            return;
        }
        const { gameId, rulesVersion, playerCount } = rules;
        if (
            typeof gameId !== 'string' || typeof rulesVersion !== 'number' || typeof playerCount !== 'number' ||
            group.maxMembers !== playerCount || group.maxSessionsPerMember !== 1
        ) {
            return;
        }
        const player: VerifiedPlayer = {
            groupId,
            principalId,
            owner: group.ownerPrincipalId,
            gameId,
            version: rulesVersion,
            count: playerCount
        };
        return { player, snapshot };
    }
    catch {
        // Fail closed on invalid snapshots, malformed credentials and unreachable Rallar.
        return;
    }
}

async function readSeatSnapshot(path: string, groupId: string, credentials: TableCredentials) {
    const { request, sessionId } = credentials;
    // Unlike the group read, this route always requires the issued session, including in development.
    const identity = await readState(path + '/sessions/' + encodeURIComponent(sessionId) + '/subscriptions', request);
    await identity.body?.cancel();
    if (identity.status !== 200) {
        return;
    }
    return readActivePlayer(path, groupId, credentials);
}

export async function readActivePlayer(path: string, groupId: string, credentials: TableCredentials) {
    const { request, principalId, sessionId } = credentials;
    const response = await readState(path, request);
    if (response.status !== 200 || response.headers.get('Rallar-State-Source') !== 'durable') {
        await response.body?.cancel();
        return;
    }
    const snapshot = parseAuthoritativeGroupSnapshot(await response.text(), scope);
    const { causalRevision } = snapshot;
    if (
        response.headers.get('Rallar-Group-Revision') !== String(causalRevision.groupRevision) ||
        response.headers.get('Rallar-Presence-Revision') !== String(causalRevision.presenceRevision)
    ) {
        return;
    }
    if (snapshot.group.groupId !== groupId) {
        return;
    }
    const participants = readTableParticipants(snapshot, Date.now());
    if (!participants.some((player) => player.principalId === principalId && player.sessionId === sessionId)) {
        return;
    }
    return snapshot;
}

export async function readState(path: string, request: RequestInit) {
    const response = await fetch(path, request);
    if (response.status === 429) {
        await response.body?.cancel();
        throw new StateReadThrottled();
    }
    if (response.status === 408 || response.status >= 500) {
        await response.body?.cancel();
        throw new Error('State read unavailable');
    }
    return response;
}
