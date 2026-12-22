import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { parseAuthoritativeGroupSnapshot } from '../../../packages/shared/api/authoritative-state-validation.ts';
import { validateRallarRouteId } from '../../../packages/shared/api/rallar-validation.ts';
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { readTableParticipants, scope } from '../src/table-participants.ts';

export interface VerifiedPlayer {
    readonly groupId: string;
    readonly principalId: string;
    readonly owner: string;
    readonly gameId: string;
    readonly version: number;
    readonly count: number;
}

class StateReadThrottled extends Error {}

// A burst of moves can exhaust the State API read budget without revoking the player.
// Retry the pair together so a delayed group read never reuses an earlier session check.
const verification = TryWithPolicy.defaults()
    .maxAttempts(4)
    .retryIntervalMsecs(500)
    .maxElapsedMsecs(5000)
    .retryIf((cause) => cause instanceof StateReadThrottled);

export async function verifyPlayer(target: string, input: ApiJsonValue): Promise<VerifiedPlayer | undefined> {
    if (!isApiJsonObject(input)) {
        return;
    }
    const { groupId, sessionId, principalId, authorization } = input;
    if (
        typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok ||
        typeof sessionId !== 'string' || !validateRallarRouteId(sessionId).ok ||
        typeof principalId !== 'string' || typeof authorization !== 'string' || !authorization.startsWith('Bearer ')
    ) {
        return;
    }
    const path = `${target}/api/state/apps/${scope.applicationId}/workspaces/${scope.workspaceId}/groups/${
        encodeURIComponent(groupId)
    }`;
    const request: RequestInit = {
        headers: { authorization, 'x-client-id': principalId },
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
    };
    try {
        const snapshot = await verification.run(() => readSeatSnapshot(path, request, sessionId));
        if (!snapshot) {
            return;
        }
        const { group } = snapshot;
        const { gameId, rulesVersion, playerCount } = group.metadata;
        const now = Date.now();
        if (
            group.groupId !== groupId || group.expiresAtEpochMs !== null && group.expiresAtEpochMs <= now ||
            typeof gameId !== 'string' || typeof rulesVersion !== 'number' || typeof playerCount !== 'number' ||
            group.maxMembers !== playerCount || group.maxSessionsPerMember !== 1
        ) {
            return;
        }
        const participants = readTableParticipants(snapshot, now);
        if (!participants.some((player) => player.principalId === principalId && player.sessionId === sessionId)) {
            return;
        }
        return {
            groupId,
            principalId,
            owner: group.ownerPrincipalId,
            gameId,
            version: rulesVersion,
            count: playerCount
        };
    }
    catch {
        // Fail closed on invalid snapshots, malformed credentials and unreachable Rallar.
        return;
    }
}

async function readSeatSnapshot(path: string, request: RequestInit, sessionId: string) {
    // Unlike the group read, this route always requires the issued session, including in development.
    const identity = await readState(path + '/sessions/' + encodeURIComponent(sessionId) + '/subscriptions', request);
    await identity.body?.cancel();
    if (identity.status !== 200) {
        return;
    }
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
    return snapshot;
}

async function readState(path: string, request: RequestInit) {
    const response = await fetch(path, request);
    if (response.status === 429) {
        await response.body?.cancel();
        throw new StateReadThrottled();
    }
    return response;
}
