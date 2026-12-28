import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupPublicationGrant } from '@shared/api/group-publication/group-publication-grants.ts';
import type {
    Group,
    GroupMember,
    GroupPresenceSession,
    GroupPresenceSummary,
    GroupRef,
    GroupSnapshot
} from '@shared/api/group-types.ts';
import { hasOffCourtOrganizer } from '@shared/api/room-events/room-event-binding.ts';
import { readRoomLobbyPolicy } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import { isLogicallyActiveSession } from '../../presence/session-expiry.ts';
import { isGuestAdmissionRequest } from '../mutation/membership/group-guest-admission.ts';
import { groupStateGroupStorageKey } from './aggregate/group-aggregate-storage-keys.ts';
import { compareGenerationOrder } from './validate-persisted-group-presence.ts';

export type GroupStateSnapshotAssemblyInput = Readonly<{
    group: Group;
    members: readonly GroupMember[];
    summary: GroupPresenceSummary | undefined;
    authoritativeSessions: readonly GroupPresenceSession[];
    /** In principal order; a row for a principal the group does not list fails the assembly. */
    publicationGrants: readonly GroupPublicationGrant[];
    groupRevision: number;
    observedAtEpochMs: number;
    /**
     * 'authoritative' carries the liveness plane without revision movement:
     * emitted sessions take lastHeartbeatAtEpochMs/expiresAtEpochMs from the
     * authoritative rows, so a summary frozen at the last transition stays
     * truthful between transitions. 'summary-frozen' reproduces the stored
     * summary copies bit-for-bit.
     */
    sessionLeaseFields: 'summary-frozen' | 'authoritative';
}>;

export interface GroupStateScopeSnapshotRead {
    readonly groupsBefore: readonly RuntimeStateEntryValue<Group>[];
    readonly groupsAfter: readonly RuntimeStateEntryValue<Group>[];
    readonly membersByGroupId: ReadonlyMap<string, readonly GroupMember[]>;
    readonly summariesByGroupId: ReadonlyMap<string, GroupPresenceSummary>;
    readonly sessionsByGroupId: ReadonlyMap<string, readonly GroupPresenceSession[]>;
    readonly publicationGrantsByGroupId: ReadonlyMap<string, readonly GroupPublicationGrant[]>;
}

export interface GroupStateSnapshotPageGroup {
    readonly entry: Readonly<{ key: string; revision: number; }>;
    readonly group: Group;
}

export interface GroupStateSnapshotPageScan {
    readonly groups: readonly GroupStateSnapshotPageGroup[];
    readonly hasMore: boolean;
}

interface SnapshotInvariantContext {
    readonly storageKey: string;
    readonly invariantError: (storageKey: string, message: string) => Error;
}

export function collectGroupStateValuesByGroupId<T extends GroupRef>(
    values: readonly T[]
): Map<string, T[]> {
    const valuesByGroupId = new Map<string, T[]>();
    for (const value of values) {
        const current = valuesByGroupId.get(value.groupId) ?? [];
        current.push(value);
        valuesByGroupId.set(value.groupId, current);
    }
    return valuesByGroupId;
}

export function assembleGroupStateSnapshot(
    input: GroupStateSnapshotAssemblyInput,
    invariantError: (storageKey: string, message: string) => Error
): GroupSnapshot {
    const activeMembers = input.members.filter((member) => member.status === 'active');
    const activeMemberIds = new Set(activeMembers.map((member) => member.principalId));
    const activeSessions = readActiveSessions(input, activeMemberIds);
    const presenceRevision = input.summary?.causalRevision.presenceRevision ?? 0;
    const causalRevision = {
        groupRevision: input.groupRevision,
        presenceRevision
    };
    const activePrincipals = new Set(activeSessions.map((session) => session.principalId));
    const invariantContext = {
        storageKey: groupStateGroupStorageKey(input.group),
        invariantError
    };
    assertStoredRoster(input, activeMembers, invariantContext);
    const snapshot: GroupSnapshot = {
        causalRevision,
        group: { ...input.group, presenceVersion: presenceRevision },
        members: input.members,
        activeSessions,
        memberCount: activeMembers.length,
        onlineMemberCount: activeMembers.filter((member) => activePrincipals.has(member.principalId))
            .length,
        publicationGrants: input.publicationGrants
    };
    assertValidSnapshot(snapshot, input.group, invariantContext);
    // Validate every stored row. Private guest requests can expire without advancing the public revision.
    return { ...snapshot, members: snapshot.members.filter((member) => !isGuestAdmissionRequest(input.group, member)) };
}

function readActiveSessions(
    input: GroupStateSnapshotAssemblyInput,
    activeMemberIds: ReadonlySet<string>
): readonly GroupPresenceSession[] {
    const groupAllowsLivePresence = input.group.status === 'active' &&
        (input.group.expiresAtEpochMs === null ||
            input.group.expiresAtEpochMs > input.observedAtEpochMs);
    if (!groupAllowsLivePresence) {
        return [];
    }
    const authoritativeSessionsById = new Map(
        input.authoritativeSessions.map((session) => [session.sessionId, session])
    );
    const summarySessions = input.sessionLeaseFields === 'authoritative'
        ? (input.summary?.activeSessions ?? [])
        : toActiveSessions(input.summary?.activeSessions ?? [], input.observedAtEpochMs);
    return summarySessions
        .filter((session) => activeMemberIds.has(session.principalId))
        .flatMap((session) => {
            const authoritative = authoritativeSessionsById.get(session.sessionId);
            if (
                authoritative === undefined ||
                session.disconnectedAtEpochMs !== null ||
                !isPresentAtSummaryGenerationOrLater(session, authoritative) ||
                !isLogicallyActiveSession(authoritative.expiresAtEpochMs, input.observedAtEpochMs)
            ) {
                return [];
            }
            if (input.sessionLeaseFields === 'summary-frozen') {
                return [session];
            }
            return [
                {
                    ...session,
                    lastHeartbeatAtEpochMs: authoritative.lastHeartbeatAtEpochMs,
                    expiresAtEpochMs: authoritative.expiresAtEpochMs
                }
            ];
        });
}

/**
 * A reconnect stores the session's new generation before the summary follows it. Until then the session stays present
 * as the summary's revision lists it: one causal revision has one content, and the session has not left the room.
 */
function isPresentAtSummaryGenerationOrLater(
    summarised: GroupPresenceSession,
    authoritative: GroupPresenceSession
): boolean {
    return authoritative.principalId === summarised.principalId &&
        authoritative.disconnectedAtEpochMs === null &&
        compareGenerationOrder(
                [authoritative.generationVersion, authoritative.generationId],
                [summarised.generationVersion, summarised.generationId]
            ) >= 0;
}

function assertStoredRoster(
    input: GroupStateSnapshotAssemblyInput,
    activeMembers: readonly GroupMember[],
    invariantContext: SnapshotInvariantContext
): void {
    const activeOwners = activeMembers.filter((member) => member.role === 'owner');
    if (
        input.group.activeMemberCount !== activeMembers.length ||
        (input.group.maxMembers !== null && !readRoomLobbyPolicy(input.group.metadata) &&
            activeMembers.filter((member) => member.role !== 'spectator').length -
                        Number(hasOffCourtOrganizer(input.group)) > input.group.maxMembers) ||
        activeOwners.length !== 1 ||
        activeOwners[0]?.principalId !== input.group.ownerPrincipalId
    ) {
        throw invariantContext.invariantError(
            invariantContext.storageKey,
            'Stored group roster facts are inconsistent'
        );
    }
}

function assertValidSnapshot(
    snapshot: GroupSnapshot,
    group: Group,
    invariantContext: SnapshotInvariantContext
): void {
    try {
        validateAuthoritativeGroupSnapshot(snapshot, group);
    }
    catch (error) {
        throw invariantContext.invariantError(
            invariantContext.storageKey,
            error instanceof Error ? error.message : 'Stored group snapshot is invalid'
        );
    }
}

function toActiveSessions(
    sessions: readonly GroupPresenceSession[],
    observedAtEpochMs: number
): readonly GroupPresenceSession[] {
    return sessions.filter(
        (session) =>
            session.disconnectedAtEpochMs === null &&
            isLogicallyActiveSession(session.expiresAtEpochMs, observedAtEpochMs)
    );
}
