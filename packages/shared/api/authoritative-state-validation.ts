import { toScopedOverlayId } from './api-type-utils.ts';
import { assertActor, assertAudit, nullableAudit } from './authoritative-state/audit-fields.ts';
import {
    causalRevision,
    decodeAuthoritativeGroup,
    decodeAuthoritativeGroupMember,
    sameGroupRef
} from './authoritative-state/group-fields.ts';
import {
    decodeArray,
    decodeRecord,
    decodeStringArray,
    exact,
    fail,
    nonEmptyString,
    nonNegativeInteger,
    nullableNonNegativeInteger,
    nullablePositiveInteger,
    nullableString,
    positiveInteger,
    type WireObject,
    type WireValue
} from './authoritative-state/wire-fields.ts';
import type {
    ClientEvent,
    ClientPrincipalRef,
    ClientSnapshot
} from './client-types.ts';
import { requireOneOf } from './exact-object-decoding.ts';
import { toClientSnapshotLastSeenAtEpochMs } from './group-client-views.ts';
import { decodeGroupPresencePublicationKey } from './group-presence/decode-group-presence-publication-key.ts';
import { decodeGroupPublicationGrantList } from './group-publication/group-publication-grants.ts';
import {
    GROUP_PRESENCE_SESSION_KEYS,
    type GroupEvent,
    type GroupRef,
    type GroupSnapshot
} from './group-types.ts';
import { RALLAR_RTC_TOPOLOGY_KINDS, type RallarOverlayTopologySnapshot } from './overlay-topology.ts';
import { formatRallarValidation } from './rallar-validation.ts';
import { hasOffCourtOrganizer } from './room-events/room-event-binding.ts';
import { assertRoomGuestManager } from './room-guests/invitation.ts';
import { decodeRoomLobbyPolicy, ROOM_LOBBY_METADATA_KEY } from './room-lobbies/room-lobby-policy.ts';
import type { StateEventPage } from './state-event-types.ts';
import type { StateScope } from './state-types.ts';

export { validateGroupActivationStatusPayload } from './authoritative-state/group-fields.ts';
export type { WireObject, WireValue } from './authoritative-state/wire-fields.ts';

const CLIENT_PRINCIPAL_KEYS = [
    'applicationId',
    'workspaceId',
    'principalId',
    'username',
    'displayName',
    'avatarUrl',
    'authProvider',
    'externalSubjectId',
    'status',
    'disabled',
    'deleted',
    'roles',
    'metadata',
    'snapshotVersion',
    'profileVersion',
    'presenceVersion',
    'created',
    'updated',
    'lastSeenAtEpochMs'
];
const CLIENT_INSTANCE_KEYS = [
    'applicationId',
    'workspaceId',
    'principalId',
    'clientInstanceId',
    'status',
    'platform',
    'deviceLabel',
    'appVersion',
    'userAgent',
    'capabilities',
    'registered',
    'updated',
    'revoked'
];
const CLIENT_SESSION_KEYS = [
    'applicationId',
    'workspaceId',
    'principalId',
    'clientInstanceId',
    'sessionId',
    'generationId',
    'generationVersion',
    'status',
    'presenceState',
    'transport',
    'connectionId',
    'authenticatedAtEpochMs',
    'connectedAtEpochMs',
    'lastHeartbeatAtEpochMs',
    'expiresAtEpochMs',
    'disconnectedAtEpochMs',
    'disconnectReason'
];
const CLIENT_EVENT_KEYS = [
    'applicationId',
    'workspaceId',
    'principalId',
    'eventId',
    'eventType',
    'snapshotVersion',
    'clientInstanceId',
    'sessionId',
    'occurredAtEpochMs',
    'actor',
    'reason',
    'traceId',
    'requestId',
    'payload'
];
const GROUP_EVENT_KEYS = [
    'applicationId',
    'workspaceId',
    'groupId',
    'eventId',
    'eventType',
    'snapshotVersion',
    'causalRevision',
    'occurredAtEpochMs',
    'actor',
    'reason',
    'traceId',
    'requestId',
    'payload'
];
const CLIENT_EVENT_TYPES = [
    'principal-created',
    'principal-updated',
    'principal-disabled',
    'principal-deleted',
    'instance-registered',
    'instance-updated',
    'instance-revoked',
    'session-authenticated',
    'session-connected',
    'session-heartbeat',
    'session-disconnected',
    'session-expired'
];
const GROUP_EVENT_TYPES = [
    'group-created',
    'group-updated',
    'group-activation-status-changed',
    'group-archived',
    'group-deleted',
    'member-invited',
    'member-admission-requested',
    'member-joined',
    'member-left',
    'member-removed',
    'member-banned',
    'member-unbanned',
    'member-role-changed',
    'ownership-transferred',
    'publication-grant-changed',
    'session-connected',
    'session-heartbeat',
    'session-draining',
    'session-disconnected'
];

export function parseAuthoritativeClientSnapshot(
    serialized: string,
    scope?: StateScope
): ClientSnapshot {
    const value: WireValue = JSON.parse(serialized);
    validateAuthoritativeClientSnapshot(value, scope);
    return value;
}

export function parseAuthoritativeGroupSnapshot(
    serialized: string,
    scope?: StateScope
): GroupSnapshot {
    const value: WireValue = JSON.parse(serialized);
    validateAuthoritativeGroupSnapshot(value, scope);
    return value;
}

export function parseAuthoritativeOverlayTopologySnapshot(
    serialized: string,
    scope?: StateScope
): RallarOverlayTopologySnapshot {
    const value: WireValue = JSON.parse(serialized);
    validateAuthoritativeOverlayTopologySnapshot(value, scope);
    return value;
}

export function validateAuthoritativeClientSnapshot(
    value: unknown,
    scope?: StateScope
): asserts value is ClientSnapshot {
    const snapshot = decodeRecord(value, 'ClientSnapshot');
    exact(
        snapshot,
        [
            'stateRevision',
            'principal',
            'instances',
            'activeSessions',
            'isOnline',
            'activeSessionCount',
            'lastSeenAtEpochMs'
        ],
        'ClientSnapshot'
    );
    nonNegativeInteger(snapshot.stateRevision, 'ClientSnapshot.stateRevision');
    const { ref, principalLastSeenAtEpochMs } = decodeClientPrincipal(snapshot, scope);
    const instanceIds = decodeClientInstances(snapshot, ref);
    const activeSessionHeartbeats = decodeClientSessions(snapshot, ref, instanceIds);
    nonNegativeInteger(snapshot.activeSessionCount, 'ClientSnapshot.activeSessionCount');
    if (snapshot.activeSessionCount !== activeSessionHeartbeats.length) {
        fail('ClientSnapshot activeSessionCount is inconsistent');
    }
    if (typeof snapshot.isOnline !== 'boolean') {
        fail('ClientSnapshot.isOnline is invalid');
    }
    if (snapshot.isOnline !== activeSessionHeartbeats.length > 0) {
        fail('ClientSnapshot isOnline is inconsistent');
    }
    const lastSeenAtEpochMs = snapshot.lastSeenAtEpochMs;
    nullableNonNegativeInteger(lastSeenAtEpochMs, 'ClientSnapshot.lastSeenAtEpochMs');
    if (
        lastSeenAtEpochMs !==
            toClientSnapshotLastSeenAtEpochMs(principalLastSeenAtEpochMs, activeSessionHeartbeats)
    ) {
        fail('ClientSnapshot.lastSeenAtEpochMs is inconsistent');
    }
}

function decodeClientPrincipal(snapshot: WireObject, scope?: StateScope) {
    const principal = decodeRecord(snapshot.principal, 'ClientSnapshot.principal');
    exact(principal, CLIENT_PRINCIPAL_KEYS, 'ClientSnapshot.principal');
    const ref = clientRef(principal, 'ClientSnapshot.principal', scope);
    requireOneOf(principal.status, ['active', 'disabled', 'deleted'], 'ClientSnapshot.principal.status');
    nonEmptyString(principal.username, 'ClientSnapshot.principal.username');
    for (const key of ['displayName', 'avatarUrl', 'authProvider', 'externalSubjectId'] as const) {
        nullableString(principal[key], `ClientSnapshot.principal.${key}`);
    }
    decodeStringArray(principal.roles, 'ClientSnapshot.principal.roles');
    decodeRecord(principal.metadata, 'ClientSnapshot.principal.metadata');
    for (const key of ['snapshotVersion', 'profileVersion', 'presenceVersion'] as const) {
        positiveInteger(principal[key], `ClientSnapshot.principal.${key}`);
    }
    assertAudit(principal.created, 'ClientSnapshot.principal.created');
    assertAudit(principal.updated, 'ClientSnapshot.principal.updated');
    nullableAudit(principal.disabled, 'ClientSnapshot.principal.disabled');
    nullableAudit(principal.deleted, 'ClientSnapshot.principal.deleted');
    if (
        principal.status === 'active' &&
        (principal.disabled !== null || principal.deleted !== null)
    ) {
        fail('ClientSnapshot principal lifecycle is invalid');
    }
    if (
        principal.status === 'disabled' &&
        (principal.disabled === null || principal.deleted !== null)
    ) {
        fail('ClientSnapshot principal lifecycle is invalid');
    }
    if (principal.status === 'deleted' && principal.deleted === null) {
        fail('ClientSnapshot principal lifecycle is invalid');
    }
    const principalLastSeenAtEpochMs = principal.lastSeenAtEpochMs;
    nullableNonNegativeInteger(
        principalLastSeenAtEpochMs,
        'ClientSnapshot.principal.lastSeenAtEpochMs'
    );
    return { ref, principalLastSeenAtEpochMs };
}

function decodeClientInstances(snapshot: WireObject, ref: ClientPrincipalRef): ReadonlySet<string> {
    const instances = decodeArray(snapshot.instances, 'ClientSnapshot.instances');
    const instanceIds = new Set<string>();
    for (const item of instances) {
        const instance = decodeRecord(item, 'ClientSnapshot.instance');
        exact(instance, CLIENT_INSTANCE_KEYS, 'ClientSnapshot.instance');
        sameClientRef(instance, ref, 'ClientSnapshot.instance');
        nonEmptyString(instance.clientInstanceId, 'ClientSnapshot.instance.clientInstanceId');
        if (instanceIds.has(instance.clientInstanceId)) {
            fail('ClientSnapshot has duplicate instances');
        }
        instanceIds.add(instance.clientInstanceId);
        requireOneOf(instance.status, ['active', 'revoked', 'retired'], 'ClientSnapshot.instance.status');
        requireOneOf(
            instance.platform,
            ['web', 'ios', 'android', 'desktop', 'server', 'unknown'],
            'ClientSnapshot.instance.platform'
        );
        for (const key of ['deviceLabel', 'appVersion', 'userAgent'] as const) {
            nullableString(instance[key], `ClientSnapshot.instance.${key}`);
        }
        decodeStringArray(instance.capabilities, 'ClientSnapshot.instance.capabilities');
        assertAudit(instance.registered, 'ClientSnapshot.instance.registered');
        assertAudit(instance.updated, 'ClientSnapshot.instance.updated');
        nullableAudit(instance.revoked, 'ClientSnapshot.instance.revoked');
        if ((instance.status === 'active') !== (instance.revoked === null)) {
            fail('ClientSnapshot instance lifecycle is invalid');
        }
    }
    return instanceIds;
}

function decodeClientSessions(snapshot: WireObject, ref: ClientPrincipalRef, instanceIds: ReadonlySet<string>) {
    const sessions = decodeArray(snapshot.activeSessions, 'ClientSnapshot.activeSessions');
    const sessionIds = new Set<string>();
    const activeSessionHeartbeats: Array<{ lastHeartbeatAtEpochMs: number; }> = [];
    for (const item of sessions) {
        const session = decodeRecord(item, 'ClientSnapshot.session');
        exact(session, CLIENT_SESSION_KEYS, 'ClientSnapshot.session');
        sameClientRef(session, ref, 'ClientSnapshot.session');
        nonEmptyString(session.clientInstanceId, 'ClientSnapshot.session.clientInstanceId');
        nonEmptyString(session.sessionId, 'ClientSnapshot.session.sessionId');
        nonEmptyString(session.generationId, 'ClientSnapshot.session.generationId');
        if (sessionIds.has(session.sessionId)) {
            fail('ClientSnapshot has duplicate active sessions');
        }
        sessionIds.add(session.sessionId);
        if (!instanceIds.has(session.clientInstanceId)) {
            fail('ClientSnapshot active session instance is missing');
        }
        positiveInteger(session.generationVersion, 'ClientSnapshot.session.generationVersion');
        requireOneOf(
            session.presenceState,
            ['online', 'offline', 'away', 'busy'],
            'ClientSnapshot.session.presenceState'
        );
        requireOneOf(
            session.transport,
            ['ws', 'http', 'rtc', 'unknown'],
            'ClientSnapshot.session.transport'
        );
        nullableString(session.connectionId, 'ClientSnapshot.session.connectionId');
        activeSessionHeartbeats.push({ lastHeartbeatAtEpochMs: decodeActiveClientSessionTimes(session) });
    }
    return activeSessionHeartbeats;
}

function decodeActiveClientSessionTimes(session: WireObject): number {
    const authenticatedAt = session.authenticatedAtEpochMs;
    const connectedAt = session.connectedAtEpochMs;
    const heartbeatAt = session.lastHeartbeatAtEpochMs;
    const expiresAt = session.expiresAtEpochMs;
    nonNegativeInteger(authenticatedAt, 'ClientSnapshot.session.authenticatedAtEpochMs');
    nonNegativeInteger(connectedAt, 'ClientSnapshot.session.connectedAtEpochMs');
    nonNegativeInteger(heartbeatAt, 'ClientSnapshot.session.lastHeartbeatAtEpochMs');
    nonNegativeInteger(expiresAt, 'ClientSnapshot.session.expiresAtEpochMs');
    if (
        session.status !== 'active' ||
        session.disconnectedAtEpochMs !== null ||
        session.disconnectReason !== null
    ) {
        fail('ClientSnapshot active session lifecycle is invalid');
    }
    if (authenticatedAt > connectedAt || connectedAt > heartbeatAt || heartbeatAt > expiresAt) {
        fail('ClientSnapshot active session timestamps are causally inconsistent');
    }
    return heartbeatAt;
}

export function validateAuthoritativeGroupSnapshot(
    value: unknown,
    scope?: StateScope
): asserts value is GroupSnapshot {
    const snapshot = decodeRecord(value, 'GroupSnapshot');
    exact(
        snapshot,
        [
            'causalRevision',
            'group',
            'members',
            'activeSessions',
            'memberCount',
            'onlineMemberCount',
            'publicationGrants'
        ],
        'GroupSnapshot'
    );
    const causal = causalRevision(snapshot.causalRevision, 'GroupSnapshot.causalRevision');
    positiveInteger(causal.groupRevision, 'GroupSnapshot.causalRevision.groupRevision');
    const { group, metadata, ownerPrincipalId } = decodeAuthoritativeGroup(
        snapshot.group,
        causal,
        'GroupSnapshot.group'
    );
    const ref = groupRef(group, 'GroupSnapshot.group', scope);
    const roomLobby = Object.hasOwn(metadata, ROOM_LOBBY_METADATA_KEY)
        ? decodeRoomLobbyPolicy(metadata[ROOM_LOBBY_METADATA_KEY])
        : null;
    const { activeMemberIds, activeOwnerIds, playerCount } = decodeSnapshotMembers(snapshot, group, ref);
    assertGroupSnapshotPublicationGrants(snapshot.publicationGrants, ref, activeMemberIds);
    const onlinePrincipalIds = decodeSnapshotSessions(snapshot, ref, activeMemberIds);
    nonNegativeInteger(snapshot.memberCount, 'GroupSnapshot.memberCount');
    nonNegativeInteger(snapshot.onlineMemberCount, 'GroupSnapshot.onlineMemberCount');
    if (
        snapshot.memberCount !== activeMemberIds.size ||
        group.activeMemberCount !== activeMemberIds.size ||
        activeOwnerIds.size !== 1 ||
        !activeOwnerIds.has(ownerPrincipalId) ||
        snapshot.onlineMemberCount !== onlinePrincipalIds.size ||
        snapshot.onlineMemberCount > snapshot.memberCount
    ) {
        fail('GroupSnapshot aggregate counts are inconsistent');
    }
    if (!roomLobby && typeof group.maxMembers === 'number' && playerCount > group.maxMembers) {
        fail('GroupSnapshot player count exceeds maxMembers');
    }
    if (group.status !== 'active' && onlinePrincipalIds.size !== 0) {
        fail('GroupSnapshot inactive group has active presence');
    }
}

function decodeSnapshotMembers(snapshot: WireObject, group: WireObject, ref: GroupRef) {
    const members = decodeArray(snapshot.members, 'GroupSnapshot.members');
    const memberIds = new Set<string>();
    const activeMemberIds = new Set<string>();
    const activeOwnerIds = new Set<string>();
    let playerCount = -Number(hasOffCourtOrganizer(group));
    for (const item of members) {
        const member = decodeAuthoritativeGroupMember(item, ref, 'GroupSnapshot.member');
        if (memberIds.has(member.principalId)) {
            fail('GroupSnapshot has duplicate members');
        }
        memberIds.add(member.principalId);
        assertRoomGuestManager(member, group);
        if (member.status === 'active') {
            activeMemberIds.add(member.principalId);
            if (member.role !== 'spectator') {
                playerCount += 1;
            }
            if (member.role === 'owner') {
                activeOwnerIds.add(member.principalId);
            }
        }
    }
    return { activeMemberIds, activeOwnerIds, playerCount };
}

function decodeSnapshotSessions(
    snapshot: WireObject,
    ref: GroupRef,
    activeMemberIds: ReadonlySet<string>
): ReadonlySet<string> {
    const sessions = decodeArray(snapshot.activeSessions, 'GroupSnapshot.activeSessions');
    const sessionIds = new Set<string>();
    const onlinePrincipalIds = new Set<string>();
    for (const item of sessions) {
        const session = validateAuthoritativeActiveGroupSession(item, ref, 'GroupSnapshot.session');
        if (sessionIds.has(session.sessionId)) {
            fail('GroupSnapshot has duplicate active sessions');
        }
        if (!activeMemberIds.has(session.principalId)) {
            fail('GroupSnapshot active session principal is not an active member');
        }
        sessionIds.add(session.sessionId);
        onlinePrincipalIds.add(session.principalId);
    }
    return onlinePrincipalIds;
}

/** The snapshot and the delta decoders both judge an active session here, so neither admits a shape the other refuses. */
export function validateAuthoritativeActiveGroupSession(
    value: WireValue,
    ref: GroupRef,
    label: string
): Readonly<{ sessionId: string; principalId: string; }> {
    const session = decodeRecord(value, label);
    exact(session, GROUP_PRESENCE_SESSION_KEYS, label);
    sameGroupRef(session, ref, label);
    const { sessionId, principalId, connectedAtEpochMs, lastHeartbeatAtEpochMs, expiresAtEpochMs } = session;
    nonEmptyString(sessionId, `${label}.sessionId`);
    nonEmptyString(principalId, `${label}.principalId`);
    nonEmptyString(session.generationId, `${label}.generationId`);
    nonEmptyString(session.connectionGenerationId, `${label}.connectionGenerationId`);
    decodeGroupPresencePublicationKey(session.publicationKey).foldLeft((issues) =>
        fail(`${label}.publicationKey is invalid: ${formatRallarValidation(issues)}`)
    );
    positiveInteger(session.generationVersion, `${label}.generationVersion`);
    nullablePositiveInteger(session.drainingAtEpochMs, `${label}.drainingAtEpochMs`);
    positiveInteger(connectedAtEpochMs, `${label}.connectedAtEpochMs`);
    positiveInteger(lastHeartbeatAtEpochMs, `${label}.lastHeartbeatAtEpochMs`);
    positiveInteger(expiresAtEpochMs, `${label}.expiresAtEpochMs`);
    if (lastHeartbeatAtEpochMs < connectedAtEpochMs || expiresAtEpochMs < lastHeartbeatAtEpochMs) {
        fail(`${label} timestamps are causally inconsistent`);
    }
    if (session.status !== 'active' || session.disconnectedAtEpochMs !== null || session.disconnectReason !== null) {
        fail(`${label} lifecycle is invalid`);
    }
    return { sessionId, principalId };
}

function assertGroupSnapshotPublicationGrants(
    value: WireValue,
    ref: GroupRef,
    activeMemberIds: ReadonlySet<string>
): void {
    const grants = decodeGroupPublicationGrantList(value, ref).fold(
        (issues) => fail(`GroupSnapshot.publicationGrants is invalid: ${formatRallarValidation(issues)}`),
        (decoded) => decoded
    );
    if (grants.some((grant) => !activeMemberIds.has(grant.principalId))) {
        fail('GroupSnapshot.publicationGrants principal is not an active member');
    }
}

export function validateAuthoritativeOverlayTopologySnapshot(
    value: unknown,
    scope?: StateScope
): asserts value is RallarOverlayTopologySnapshot {
    const topology = decodeRecord(value, 'RallarOverlayTopologySnapshot');
    exact(
        topology,
        [
            'sourceGroupStateCausalRevision',
            'state',
            'overlayId',
            'groupRef',
            'name',
            'topology',
            'activeSessionIds',
            'nextHopsBySessionId',
            'degreeLimit',
            'version',
            'createdByClientId',
            'createdAtEpochMs',
            'updatedAtEpochMs'
        ],
        'RallarOverlayTopologySnapshot'
    );
    causalRevision(
        topology.sourceGroupStateCausalRevision,
        'RallarOverlayTopologySnapshot.sourceGroupStateCausalRevision'
    );
    const groupLabel = 'RallarOverlayTopologySnapshot.groupRef';
    const overlayRef = decodeRecord(topology.groupRef, groupLabel);
    exact(overlayRef, ['applicationId', 'workspaceId', 'groupId'], groupLabel);
    const ref = groupRef(overlayRef, groupLabel, scope);
    if (topology.state !== 'active' && topology.state !== 'removed') {
        fail('RallarOverlayTopologySnapshot.state is invalid');
    }
    nonEmptyString(topology.overlayId, 'RallarOverlayTopologySnapshot.overlayId');
    if (topology.overlayId !== toScopedOverlayId(ref)) {
        fail('RallarOverlayTopologySnapshot overlayId is not canonical');
    }
    nonEmptyString(topology.name, 'RallarOverlayTopologySnapshot.name');
    requireOneOf(topology.topology, RALLAR_RTC_TOPOLOGY_KINDS, 'RallarOverlayTopologySnapshot.topology');
    nonEmptyString(topology.createdByClientId, 'RallarOverlayTopologySnapshot.createdByClientId');
    assertOverlayRouting(topology);
    nonNegativeInteger(topology.version, 'RallarOverlayTopologySnapshot.version');
    nonNegativeInteger(topology.createdAtEpochMs, 'RallarOverlayTopologySnapshot.createdAtEpochMs');
    nonNegativeInteger(topology.updatedAtEpochMs, 'RallarOverlayTopologySnapshot.updatedAtEpochMs');
    if (topology.createdAtEpochMs > topology.updatedAtEpochMs) {
        fail('RallarOverlayTopologySnapshot timestamps are inverted');
    }
}

function assertOverlayRouting(topology: WireObject): void {
    const activeSessionIds = decodeStringArray(
        topology.activeSessionIds,
        'RallarOverlayTopologySnapshot.activeSessionIds'
    );
    assertCanonicalTopologyIdentifiers(
        activeSessionIds,
        'RallarOverlayTopologySnapshot.activeSessionIds'
    );
    const activeSessionIdSet = new Set(activeSessionIds);
    const nextHops = decodeRecord(
        topology.nextHopsBySessionId,
        'RallarOverlayTopologySnapshot.nextHopsBySessionId'
    );
    const routingSessionIds = Object.keys(nextHops);
    if (
        routingSessionIds.length !== activeSessionIds.length ||
        routingSessionIds.some((sessionId) => !activeSessionIdSet.has(sessionId))
    ) {
        fail('RallarOverlayTopologySnapshot routing keys differ from active sessions');
    }
    for (const [sessionId, peers] of Object.entries(nextHops)) {
        const peerIds = decodeStringArray(
            peers,
            `RallarOverlayTopologySnapshot.nextHopsBySessionId.${sessionId}`
        );
        assertCanonicalTopologyIdentifiers(
            peerIds,
            `RallarOverlayTopologySnapshot.nextHopsBySessionId.${sessionId}`
        );
        for (const peerId of peerIds) {
            if (peerId === sessionId || !activeSessionIdSet.has(peerId)) {
                fail('RallarOverlayTopologySnapshot next hop identity is invalid');
            }
            const reverse = nextHops[peerId];
            if (!Array.isArray(reverse) || !reverse.includes(sessionId)) {
                fail('RallarOverlayTopologySnapshot next hops are not reciprocal');
            }
        }
        if (topology.state === 'removed' && peerIds.length !== 0) {
            fail('RallarOverlayTopologySnapshot removed topology has active edges');
        }
    }
    positiveInteger(topology.degreeLimit, 'RallarOverlayTopologySnapshot.degreeLimit');
    if (topology.state === 'active') {
        assertActiveTopologyGraph(nextHops, activeSessionIdSet, topology.degreeLimit);
    }
}

function assertCanonicalTopologyIdentifiers(values: readonly string[], label: string): void {
    for (let index = 1; index < values.length; index += 1) {
        const previous = values[index - 1];
        const current = values[index];
        if (previous === undefined || current === undefined || previous >= current) {
            fail(`${label} is not canonical`);
        }
    }
}

function assertActiveTopologyGraph(
    nextHops: WireObject,
    activeSessionIds: ReadonlySet<string>,
    degreeLimit: number
): void {
    for (const peers of Object.values(nextHops)) {
        if (!Array.isArray(peers) || peers.length > degreeLimit) {
            fail('RallarOverlayTopologySnapshot degree limit is exceeded');
        }
    }
    if (activeSessionIds.size <= 1) {
        return;
    }
    const first = activeSessionIds.values().next().value;
    if (typeof first !== 'string') {
        return;
    }
    const visited = new Set([first]);
    const queue = [first];
    for (let index = 0; index < queue.length; index += 1) {
        const sessionId = queue[index];
        if (sessionId === undefined) {
            continue;
        }
        const peers = nextHops[sessionId];
        if (!Array.isArray(peers)) {
            continue;
        }
        for (const peerId of peers) {
            if (typeof peerId !== 'string' || visited.has(peerId)) {
                continue;
            }
            visited.add(peerId);
            queue.push(peerId);
        }
    }
    if (visited.size !== activeSessionIds.size) {
        fail('RallarOverlayTopologySnapshot active graph is disconnected');
    }
}

export function validateAuthoritativeClientSnapshotList(
    value: unknown,
    scope: StateScope
): asserts value is ClientSnapshot[] {
    const snapshots = decodeArray(value, 'ClientSnapshot list');
    for (const snapshot of snapshots) {
        validateAuthoritativeClientSnapshot(snapshot, scope);
    }
}

export function validateAuthoritativeGroupSnapshotList(
    value: unknown,
    scope: StateScope
): asserts value is GroupSnapshot[] {
    const snapshots = decodeArray(value, 'GroupSnapshot list');
    for (const snapshot of snapshots) {
        validateAuthoritativeGroupSnapshot(snapshot, scope);
    }
}

export function validateAuthoritativeClientEvent(
    value: unknown,
    expected?: StateScope & Readonly<{ principalId?: string; }>
): asserts value is ClientEvent {
    const event = decodeRecord(value, 'ClientEvent');
    exact(event, CLIENT_EVENT_KEYS, 'ClientEvent');
    const ref = clientRef(event, 'ClientEvent', expected);
    if (expected?.principalId !== undefined && ref.principalId !== expected.principalId) {
        fail('ClientEvent is outside the requested principal');
    }
    nonEmptyString(event.eventId, 'ClientEvent.eventId');
    requireOneOf(event.eventType, CLIENT_EVENT_TYPES, 'ClientEvent.eventType');
    positiveInteger(event.snapshotVersion, 'ClientEvent.snapshotVersion');
    nullableString(event.clientInstanceId, 'ClientEvent.clientInstanceId');
    nullableString(event.sessionId, 'ClientEvent.sessionId');
    nonNegativeInteger(event.occurredAtEpochMs, 'ClientEvent.occurredAtEpochMs');
    assertActor(event.actor, 'ClientEvent.actor');
    nullableString(event.reason, 'ClientEvent.reason');
    nullableString(event.traceId, 'ClientEvent.traceId');
    nullableString(event.requestId, 'ClientEvent.requestId');
    decodeRecord(event.payload, 'ClientEvent.payload');
}

export function validateAuthoritativeGroupEvent(
    value: unknown,
    expected?: StateScope & Readonly<{ groupId?: string; }>
): asserts value is GroupEvent {
    const event = decodeRecord(value, 'GroupEvent');
    exact(event, GROUP_EVENT_KEYS, 'GroupEvent');
    const ref = groupRef(event, 'GroupEvent', expected);
    if (expected?.groupId !== undefined && ref.groupId !== expected.groupId) {
        fail('GroupEvent is outside the requested group');
    }
    nonEmptyString(event.eventId, 'GroupEvent.eventId');
    requireOneOf(event.eventType, GROUP_EVENT_TYPES, 'GroupEvent.eventType');
    nonNegativeInteger(event.snapshotVersion, 'GroupEvent.snapshotVersion');
    causalRevision(event.causalRevision, 'GroupEvent.causalRevision');
    nonNegativeInteger(event.occurredAtEpochMs, 'GroupEvent.occurredAtEpochMs');
    assertActor(event.actor, 'GroupEvent.actor');
    nullableString(event.reason, 'GroupEvent.reason');
    nullableString(event.traceId, 'GroupEvent.traceId');
    nullableString(event.requestId, 'GroupEvent.requestId');
    decodeRecord(event.payload, 'GroupEvent.payload');
}

export function validateAuthoritativeClientEventList(
    value: unknown,
    expected: StateScope & Readonly<{ principalId?: string; }>
): asserts value is ClientEvent[] {
    const events = decodeArray(value, 'ClientEvent list');
    for (const event of events) {
        validateAuthoritativeClientEvent(event, expected);
    }
}

export function validateAuthoritativeGroupEventList(
    value: unknown,
    expected: StateScope & Readonly<{ groupId?: string; }>
): asserts value is GroupEvent[] {
    const events = decodeArray(value, 'GroupEvent list');
    for (const event of events) {
        validateAuthoritativeGroupEvent(event, expected);
    }
}

export function validateAuthoritativeClientEventPage(
    value: unknown,
    expected: StateScope & Readonly<{ principalId?: string; }>
): asserts value is StateEventPage<ClientEvent> {
    decodeEventPage(
        value,
        (event) => validateAuthoritativeClientEvent(event, expected),
        'ClientEventPage'
    );
}

export function validateAuthoritativeGroupEventPage(
    value: unknown,
    expected: StateScope & Readonly<{ groupId?: string; }>
): asserts value is StateEventPage<GroupEvent> {
    decodeEventPage(
        value,
        (event) => validateAuthoritativeGroupEvent(event, expected),
        'GroupEventPage'
    );
}

function decodeEventPage(
    value: unknown,
    decodeEvent: (event: WireValue) => void,
    label: string
): void {
    const page = decodeRecord(value, label);
    exact(
        page,
        Object.hasOwn(page, 'nextCursor') ? ['events', 'nextCursor', 'hasMore'] : ['events', 'hasMore'],
        label
    );
    const events = decodeArray(page.events, `${label}.events`);
    for (const event of events) {
        decodeEvent(event);
    }
    if (typeof page.hasMore !== 'boolean') {
        fail(`${label}.hasMore is invalid`);
    }
    if (Object.hasOwn(page, 'nextCursor')) {
        const cursor = decodeRecord(page.nextCursor, `${label}.nextCursor`);
        exact(cursor, ['snapshotVersion', 'occurredAtEpochMs', 'eventId'], `${label}.nextCursor`);
        nonNegativeInteger(cursor.snapshotVersion, `${label}.nextCursor.snapshotVersion`);
        nonNegativeInteger(cursor.occurredAtEpochMs, `${label}.nextCursor.occurredAtEpochMs`);
        nonEmptyString(cursor.eventId, `${label}.nextCursor.eventId`);
    }
}

function clientRef(
    value: WireObject,
    label: string,
    scope?: StateScope
): ClientPrincipalRef {
    nonEmptyString(value.applicationId, `${label}.applicationId`);
    nonEmptyString(value.workspaceId, `${label}.workspaceId`);
    nonEmptyString(value.principalId, `${label}.principalId`);
    requireScope(value, scope, label);
    return {
        applicationId: value.applicationId,
        workspaceId: value.workspaceId,
        principalId: value.principalId
    };
}

function groupRef(
    value: WireObject,
    label: string,
    scope?: StateScope
): GroupRef {
    nonEmptyString(value.applicationId, `${label}.applicationId`);
    nonEmptyString(value.workspaceId, `${label}.workspaceId`);
    nonEmptyString(value.groupId, `${label}.groupId`);
    requireScope(value, scope, label);
    return {
        applicationId: value.applicationId,
        workspaceId: value.workspaceId,
        groupId: value.groupId
    };
}

function sameClientRef(
    value: WireObject,
    ref: ClientPrincipalRef,
    label: string
): void {
    if (
        value.applicationId !== ref.applicationId ||
        value.workspaceId !== ref.workspaceId ||
        value.principalId !== ref.principalId
    ) {
        fail(`${label} scope is inconsistent`);
    }
}

function requireScope(
    value: WireObject,
    scope: StateScope | undefined,
    label: string
): void {
    if (
        scope &&
        (value.applicationId !== scope.applicationId || value.workspaceId !== scope.workspaceId)
    ) {
        fail(`${label} is outside the requested scope`);
    }
}
