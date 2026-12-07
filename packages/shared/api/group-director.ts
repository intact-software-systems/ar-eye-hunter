import { readGroupSessionSchedule } from './group-sessions/group-session-schedule.ts';
import { readRoomDirectorSuccession } from './room-directors/room-director-succession-record.ts';
import type { AuthSession } from './api-config.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from './api-json-value.ts';
import type { GroupMember, GroupMemberStatus, GroupRef, GroupRole, GroupSnapshot } from './group-types.ts';

export const RALLAR_GROUP_DIRECTOR_METADATA_KEY = 'rallarDirector';
export const RALLAR_GROUP_DIRECTOR_VERSION = 1;
export const DEFAULT_RALLAR_GROUP_DIRECTOR_HEARTBEAT_TTL_MS = 5_000;

export type RallarGroupDirectorMode = 'appointed-spa';

export type RallarGroupDirectorAppointment = Readonly<{
    version: typeof RALLAR_GROUP_DIRECTOR_VERSION;
    mode: RallarGroupDirectorMode;
    sessionId: string;
    principalId: string;
    epoch: number;
    appointedAtEpochMs: number;
    heartbeatTtlMs: number;
}>;

export type RallarGroupDirectorFreshness = 'none' | 'fresh' | 'stale';

export type RallarGroupDirectorAppointmentEligibilityStatus =
    | 'allowed'
    | 'not-authorized'
    | 'not-ready'
    | 'no-local-peer';

export type RallarGroupDirectorAppointmentEligibility = Readonly<{
    allowed: boolean;
    status: RallarGroupDirectorAppointmentEligibilityStatus;
    reason?: string;
    localPrincipalId?: string;
    localPeerId?: string;
    localRole?: GroupRole;
    localMemberStatus?: GroupMemberStatus;
}>;

export type RallarGroupDirectorMetadataPatch = Readonly<{
    rallarDirector?: RallarGroupDirectorAppointment;
}>;

export function readRallarGroupDirectorAppointment(
    metadata: ApiJsonObject | undefined
): RallarGroupDirectorAppointment | undefined {
    const value = metadata?.[RALLAR_GROUP_DIRECTOR_METADATA_KEY];
    if (!isApiJsonObject(value)) {
        return undefined;
    }

    if (
        value.version !== RALLAR_GROUP_DIRECTOR_VERSION ||
        value.mode !== 'appointed-spa' ||
        typeof value.sessionId !== 'string' ||
        typeof value.principalId !== 'string' ||
        typeof value.epoch !== 'number' ||
        typeof value.appointedAtEpochMs !== 'number' ||
        !isValidRallarGroupDirectorHeartbeatTtlMs(value.heartbeatTtlMs)
    ) {
        return undefined;
    }

    return {
        version: RALLAR_GROUP_DIRECTOR_VERSION,
        mode: 'appointed-spa',
        sessionId: value.sessionId,
        principalId: value.principalId,
        epoch: Math.max(0, Math.floor(value.epoch)),
        appointedAtEpochMs: value.appointedAtEpochMs,
        heartbeatTtlMs: normalizeRallarGroupDirectorHeartbeatTtlMs(
            value.heartbeatTtlMs
        )
    };
}

export function readRallarGroupDirectorFromSnapshot(
    snapshot: Pick<GroupSnapshot, 'group'> | undefined
): RallarGroupDirectorAppointment | undefined {
    return readRallarGroupDirectorAppointment(snapshot?.group.metadata);
}

export function createRallarGroupDirectorAppointment(
    input: Readonly<{
        session: Pick<AuthSession, 'clientId' | 'sessionId'>;
        previous?: RallarGroupDirectorAppointment;
        now?: number;
        heartbeatTtlMs?: number;
    }>
): RallarGroupDirectorAppointment {
    return {
        version: RALLAR_GROUP_DIRECTOR_VERSION,
        mode: 'appointed-spa',
        sessionId: input.session.sessionId,
        principalId: input.session.clientId,
        epoch: (input.previous?.epoch ?? 0) + 1,
        appointedAtEpochMs: input.now ?? Date.now(),
        heartbeatTtlMs: normalizeRallarGroupDirectorHeartbeatTtlMs(
            input.heartbeatTtlMs ??
                input.previous?.heartbeatTtlMs ??
                DEFAULT_RALLAR_GROUP_DIRECTOR_HEARTBEAT_TTL_MS
        )
    };
}

export function normalizeRallarGroupDirectorHeartbeatTtlMs(
    value: number
): number {
    if (!isValidRallarGroupDirectorHeartbeatTtlMs(value)) {
        throw new TypeError('Invalid director heartbeat TTL.');
    }

    return Math.floor(value);
}

export function mergeRallarGroupDirectorMetadata(
    metadata: ApiJsonObject | undefined,
    appointment: RallarGroupDirectorAppointment
): ApiJsonObject {
    return { ...metadata, [RALLAR_GROUP_DIRECTOR_METADATA_KEY]: appointment };
}

export function isRallarGroupDirectorSessionActive(
    snapshot: {
        readonly group: { readonly metadata?: ApiJsonObject };
        readonly members: readonly Pick<GroupMember, 'principalId' | 'status' | 'role'>[];
        readonly activeSessions: readonly Pick<GroupSnapshot['activeSessions'][number], 'principalId' | 'sessionId' | 'expiresAtEpochMs'>[];
    } | undefined,
    appointment: RallarGroupDirectorAppointment | undefined,
    nowEpochMs?: number
): boolean {
    if (!snapshot || !appointment) {
        return false;
    }

    const succession = readRoomDirectorSuccession(snapshot.group.metadata);
    if (succession) {
        const current = readRallarGroupDirectorAppointment(snapshot.group.metadata);
        if (current?.epoch !== appointment.epoch || current.sessionId !== appointment.sessionId ||
            current.principalId !== appointment.principalId || succession.loss?.directorEpoch === appointment.epoch) return false;
        if (nowEpochMs !== undefined && succession.directorLeaseExpiresAtEpochMs !== null &&
            succession.directorLeaseExpiresAtEpochMs <= nowEpochMs) return false;
    }
    if (
        !snapshot.members.some((member) =>
            member.principalId === appointment.principalId && member.status === 'active' &&
            (member.role !== 'spectator' || succession?.spectatorDirectorEpoch === appointment.epoch)
        )
    ) {
        return false;
    }
    return snapshot.activeSessions.some((session) =>
        session.sessionId === appointment.sessionId &&
        session.principalId === appointment.principalId &&
        (nowEpochMs === undefined || session.expiresAtEpochMs > nowEpochMs)
    );
}

/** The room's leader: the appointed director session while the snapshot holds it present, else none (D164). */
export function resolveRallarGroupLeaderSessionId(snapshot: GroupSnapshot): string | undefined {
    const appointment = readRallarGroupDirectorFromSnapshot(snapshot);
    return isRallarGroupDirectorSessionActive(snapshot, appointment) ? appointment?.sessionId : undefined;
}

export function resolveRallarGroupDirectorAppointmentEligibility(
    input: Readonly<{
        snapshot: GroupSnapshot | undefined;
        principalId?: string;
        sessionId?: string;
    }>
): RallarGroupDirectorAppointmentEligibility {
    const localPrincipalId = input.principalId;
    const localPeerId = input.sessionId;
    if (!localPrincipalId || !localPeerId) {
        return {
            allowed: false,
            status: 'no-local-peer',
            reason: 'Cannot appoint a director without a local session.',
            localPrincipalId,
            localPeerId
        };
    }

    const snapshot = input.snapshot;
    if (!snapshot) {
        return {
            allowed: false,
            status: 'not-ready',
            reason: 'Cannot confirm local room membership yet.',
            localPrincipalId,
            localPeerId
        };
    }

    const member = snapshot.members.find((entry) => entry.principalId === localPrincipalId);
    if (!member) {
        return {
            allowed: false,
            status: 'not-ready',
            reason: 'Cannot confirm local room membership yet.',
            localPrincipalId,
            localPeerId
        };
    }

    const localSessionActive = snapshot.activeSessions.some((session) =>
        session.principalId === localPrincipalId &&
        session.sessionId === localPeerId
    );
    if (member.status !== 'active' || member.role === 'spectator' || !localSessionActive) {
        return {
            allowed: false,
            status: 'not-authorized',
            reason: 'Only active room members can appoint the browser director.',
            localPrincipalId,
            localPeerId,
            localRole: member.role,
            localMemberStatus: member.status
        };
    }

    const schedule = readGroupSessionSchedule(snapshot.group.metadata);
    if (schedule?.seriesId) {
        const allowed = (schedule.seriesHostId ?? snapshot.group.ownerPrincipalId) === localPrincipalId;
        return { allowed, status: allowed ? 'allowed' : 'not-authorized',
            ...(allowed ? {} : { reason: 'Only the host of this occurrence may direct play.' }),
            localPrincipalId, localPeerId, localRole: member.role, localMemberStatus: member.status };
    }
    if (isOwnerOrAdmin(member)) {
        return {
            allowed: true,
            status: 'allowed',
            localPrincipalId,
            localPeerId,
            localRole: member.role,
            localMemberStatus: member.status
        };
    }

    if (hasActiveOwnerOrAdminSession(snapshot)) {
        return {
            allowed: false,
            status: 'not-authorized',
            reason: 'Only owners/admins can appoint while an owner/admin is online.',
            localPrincipalId,
            localPeerId,
            localRole: member.role,
            localMemberStatus: member.status
        };
    }

    const appointment = readRallarGroupDirectorFromSnapshot(snapshot);
    if (isRallarGroupDirectorSessionActive(snapshot, appointment)) {
        return {
            allowed: false,
            status: 'not-authorized',
            reason: 'Cannot appoint a fallback director while another director is active.',
            localPrincipalId,
            localPeerId,
            localRole: member.role,
            localMemberStatus: member.status
        };
    }

    return {
        allowed: true,
        status: 'allowed',
        localPrincipalId,
        localPeerId,
        localRole: member.role,
        localMemberStatus: member.status
    };
}

export function isRallarGroupDirectorForSession(
    appointment: RallarGroupDirectorAppointment | undefined,
    session: Pick<AuthSession, 'clientId' | 'sessionId'> | undefined
): boolean {
    return Boolean(
        appointment &&
            session &&
            appointment.sessionId === session.sessionId &&
            appointment.principalId === session.clientId
    );
}

export function compareRallarGroupDirectorEpoch(
    left: RallarGroupDirectorAppointment | undefined,
    right: RallarGroupDirectorAppointment | undefined
): number {
    return (left?.epoch ?? 0) - (right?.epoch ?? 0);
}

export function readRallarGroupDirectorFreshness(
    appointment: RallarGroupDirectorAppointment | undefined,
    lastHeartbeatAtEpochMs: number | undefined,
    now: number = Date.now()
): RallarGroupDirectorFreshness {
    if (!appointment) {
        return 'none';
    }

    const heartbeatAt = lastHeartbeatAtEpochMs ?? appointment.appointedAtEpochMs;
    return now - heartbeatAt <= appointment.heartbeatTtlMs ? 'fresh' : 'stale';
}

export function toRallarGroupDirectorRoomRef(
    snapshot: GroupSnapshot | undefined
): GroupRef | undefined {
    return snapshot?.group;
}

function isValidRallarGroupDirectorHeartbeatTtlMs(value: ApiJsonValue | undefined): value is number {
    return typeof value === 'number' &&
        Number.isFinite(value) &&
        Math.floor(value) >= 1;
}

function hasActiveOwnerOrAdminSession(snapshot: GroupSnapshot): boolean {
    return snapshot.activeSessions.some((session) => {
        const member = snapshot.members.find((entry) => entry.principalId === session.principalId);
        return Boolean(
            member &&
                member.status === 'active' &&
                isOwnerOrAdmin(member)
        );
    });
}

function isOwnerOrAdmin(member: Pick<GroupMember, 'role'>): boolean {
    return member.role === 'owner' || member.role === 'admin';
}
