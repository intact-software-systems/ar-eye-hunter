import type { GroupRef, GroupStateCausalRevision } from '@shared/api/group-types.ts';

import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from './api-json-value.ts';
import type { RallarValidationIssue } from './rallar-validation.ts';
import type { RallarServerWsTopicPolicy } from './ws-topic-policy/rallar-server-ws-topic-policy.ts';

/** The browser keeps a dropped edge open for its 15 s overlay transition grace, so a longer overlap could never take effect. */
export const MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS = 15_000;

export interface ApiConfig {
    readonly apiBaseUrl: string;
    readonly wsBaseUrl: string;
    /** A separately identified node clock. A server with one shared identity uses its WS peer id for both. */
    readonly clockPeerId?: string;
    readonly endpoints: {
        readonly createWs: string;
    };
    readonly rtcReplacedLayoutOverlapMs: number;
}

/**
 * What `/api/config` serves: the configuration, the peer id a client addresses the WS server by (D57 as applied), and
 * the WS server's topic policy as declared when the request was answered.
 */
export interface ApiConfigResponse extends ApiConfig {
    readonly serverPeerId: string;
    readonly wsTopicPolicy: RallarServerWsTopicPolicy;
}

/** The commit a process was started or a page was built from, with that commit's committer time to order two builds. */
export interface PlatformBuild {
    /** The full commit id. */
    readonly id: string;
    readonly committedAtEpochMs: number;
}

/** An issue with a stated build; its path names the field it is about. */
export interface PlatformBuildIssue extends RallarValidationIssue {
    readonly path: keyof PlatformBuild;
}

/**
 * The first rule every reader of a build applies, a server process or a page's build: it states both its commit id
 * and its commit time, or neither. An issue names the field that is missing.
 */
export function validatePlatformBuildCompleteness(
    stated: Readonly<Record<keyof PlatformBuild, boolean>>
): readonly PlatformBuildIssue[] {
    return stated.id === stated.committedAtEpochMs ? [] : [{
        path: stated.id ? 'committedAtEpochMs' : 'id',
        code: 'incomplete-build',
        message: 'A build states both its commit id and its commit time, or neither.'
    }];
}

/** The rule a build stated by a server process and one baked into a page both meet. */
export function validatePlatformBuild(build: PlatformBuild): readonly PlatformBuildIssue[] {
    const { id, committedAtEpochMs } = build;
    // What `git rev-parse HEAD` prints: a SHA-1 or a SHA-256 object name. A page compares ids for equality.
    const isFullCommitId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id);
    const isCommitTime = Number.isSafeInteger(committedAtEpochMs) && committedAtEpochMs >= 0;
    const issues: PlatformBuildIssue[] = [];
    if (!isFullCommitId) {
        issues.push({
            path: 'id',
            code: 'invalid-commit-id',
            message: 'Value must be a full lower-case hexadecimal commit id.'
        });
    }
    if (!isCommitTime) {
        issues.push({
            path: 'committedAtEpochMs',
            code: 'invalid-commit-time',
            message: 'Value must be a safe integer greater than or equal to 0.'
        });
    }
    return issues;
}

/**
 * Whether `candidate` is a build other than `reference` and committed after it (D1116 Q1). A different build
 * committed at the same time is not newer. Both sides state a build: where either states `null`, nothing is newer,
 * and the caller does not ask.
 */
export function computeIsNewerPlatformBuild(candidate: PlatformBuild, reference: PlatformBuild): boolean {
    return candidate.id !== reference.id && candidate.committedAtEpochMs > reference.committedAtEpochMs;
}

/** A fresh observation from the configured Rallar server, never a cacheable configuration value. */
export interface ServerTimeResponse {
    readonly serverPeerId: string;
    readonly serverNowEpochMs: number;
    /** Null when the process was started without one, as in local development and tests. */
    readonly build: PlatformBuild | null;
}

/**
 * Undefined unless the reply is from the expected server and states all three fields: a reply without a build, or
 * with one the build rule refuses, breaks the contract as a bad time does, and the clock refuses it the same way.
 */
export function decodeServerTimeResponse(value: ApiJsonValue, expectedPeerId: string): ServerTimeResponse | undefined {
    if (
        !isApiJsonObject(value) || value.serverPeerId !== expectedPeerId ||
        typeof value.serverNowEpochMs !== 'number' || !Number.isSafeInteger(value.serverNowEpochMs) ||
        value.serverNowEpochMs < 0
    ) {
        return undefined;
    }
    const build = decodePlatformBuild(value.build);
    return build === undefined
        ? undefined
        : { serverPeerId: expectedPeerId, serverNowEpochMs: value.serverNowEpochMs, build };
}

/** A stated build, `null` for none, or undefined for a value the build rule refuses. */
export function decodePlatformBuild(value: ApiJsonValue | undefined): PlatformBuild | null | undefined {
    if (value === null) {
        return null;
    }
    if (!isApiJsonObject(value) || typeof value.id !== 'string' || typeof value.committedAtEpochMs !== 'number') {
        return undefined;
    }
    const build: PlatformBuild = { id: value.id, committedAtEpochMs: value.committedAtEpochMs };
    return validatePlatformBuild(build).length === 0 ? build : undefined;
}

/** The storage key the origin's tabs share the stored `AuthSession` under. */
export const AUTH_SESSION_STORAGE_KEY = 'auth.session';

export interface AuthSession {
    /** A guest transport reads only this room and its own session. The server authorizes every operation. */
    readonly guestRoom?: GroupRef;
    /** The lobby a guest returns to; present only while `guestRoom` is a court of that lobby's event. */
    readonly eventLobby?: GroupRef;
    readonly clientId: string;
    readonly accessToken: string;
    readonly username: string;
    readonly sessionId: string;
    readonly expiresAtEpochMs: number;
}

export const EnqueuedType = {
    WS_INBOX: 'WS_INBOX',
    WS_OUTBOX: 'WS_OUTBOX',
    RTC_INBOX: 'RTC_INBOX',
    RTC_OUTBOX: 'RTC_OUTBOX',
    APP_INBOX: 'APP_INBOX',
    APP_OUTBOX: 'APP_OUTBOX'
} as const;

export type EnqueuedType = (typeof EnqueuedType)[keyof typeof EnqueuedType];

export const AppTopics = {
    rtcSignaling: 'rtc-signaling',
    serverRoomSnapshot: 'rallar.server.room-snapshot',
    clientStateSnapshot: 'client-state.snapshot',
    clientStateCoMemberView: 'client-state.co-member-view',
    clientStateEvent: 'client-state.event',
    groupStateSnapshot: 'group-state.snapshot',
    groupStateEvent: 'group-state.event',
    viewInvalidated: 'view.invalidated',
    viewResync: 'view.resync',
    groupDirectorySnapshot: 'group-directory.snapshot',
    overlayTopology: 'overlay.topology',
    rtt: 'rtt',
    rtcDeadLink: 'rtc-dead-link'
} as const;

export type AppTopics = (typeof AppTopics)[keyof typeof AppTopics];

export type PeerId = string;

export interface ClientInfo {
    readonly clientId: PeerId;
    readonly sessionId: string;
    readonly isOnline: boolean;
}

// The ICE response also crosses runtimes without the window-only RTCIceServer type.
interface IceServer {
    urls: string | string[];
    username?: string;
    credential?: string;
}

export interface IceConfig {
    readonly iceServers: readonly IceServer[];
    readonly expiresAtEpochMs: number;
}

export function validateIceServers(value: ApiJsonValue | undefined): readonly string[] {
    return Array.isArray(value)
        ? value.flatMap(validateIceServer)
        : ['ICE configuration must have an iceServers array.'];
}

function validateIceServer(server: ApiJsonValue): readonly string[] {
    if (!isApiJsonObject(server)) {
        return ['ICE server must be an object.'];
    }
    const issues: string[] = [];
    const urls = typeof server.urls === 'string' ? [server.urls] : server.urls;
    if (
        !Array.isArray(urls) || urls.length === 0 ||
        urls.some((url) => typeof url !== 'string' || url.trim().length === 0)
    ) {
        issues.push('ICE server must have non-empty URL strings.');
    }
    if (server.username !== undefined && typeof server.username !== 'string') {
        issues.push('ICE server username must be a string.');
    }
    if (server.credential !== undefined && typeof server.credential !== 'string') {
        issues.push('ICE server credential must be a string.');
    }
    return issues;
}

export interface LoginRequest {
    readonly username: string;
    readonly password: string;
}

export interface RegisterRequest {
    readonly username: string;
    readonly password: string;
    readonly displayName?: string;
    /** Needed when the server makes accounts by invitation; every other server ignores it. */
    readonly invitationCode?: string;
}

/** The code of the 403 that refuses a new account. */
export type RegistrationRefusalCode =
    | 'invitation-code-required'
    | 'invitation-code-refused'
    | 'registration-closed';

export interface LoginResponse {
    readonly clientId: PeerId;
    readonly accessToken: string;
    readonly username: string;
    readonly sessionId: string;
    readonly expiresAtEpochMs: number;
}

export interface ChangePasswordRequest {
    readonly currentPassword: string;
    readonly newPassword: string;
}

/** A new password for a player who forgot theirs, with the code an administrator gave them. */
export interface ResetPasswordRequest {
    readonly username: string;
    readonly code: string;
    readonly newPassword: string;
}

export interface PasswordReplacedResponse {
    readonly username: string;
    /** An administrator blocked the account: the new password holds, and no sign-in is accepted until it is unblocked. */
    readonly blocked: boolean;
    /** How many signed-in sessions this request ended. */
    readonly endedSessionCount: number;
}

export interface RegisterResponse {
    readonly clientId: PeerId;
    readonly username: string;
    readonly displayName: string | null;
    readonly registeredAtEpochMs: number;
}

/**
 * The session the logout names. Absent when the caller holds no session, or is an older client that does not send it;
 * the server needs it only to answer a retry whose session no longer authenticates, by reading the recorded logout.
 */
export interface LogoutRequest {
    readonly sessionId?: string;
}

export interface LogoutResponse {
    readonly loggedOut: boolean;
}

export interface WebSocketTicketResponse extends ApiJsonObject {
    readonly ticket: string;
    readonly sessionId: string;
    readonly expiresAtEpochMs: number;
}

export interface AgentSessionTicketRequest {
    readonly agentIds: readonly string[];
}

export interface AgentSessionTicket {
    readonly agentId: string;
    readonly ticket: string;
    readonly sessionId: string;
    readonly expiresAtEpochMs: number;
}

export interface AgentSessionTicketResponse {
    readonly tickets: readonly AgentSessionTicket[];
}

export interface ConsumeAgentSessionTicketRequest {
    readonly ticket: string;
}

export type GroupId = string;

export type OverlayId = string;

/**
 * Where an overlay record came from. Server overlays are authoritative and
 * always supersede bootstrap overlays; a bootstrap overlay never replaces a
 * server overlay (group-formation Phase 1 admission rule).
 */
export type OverlayProvenance = 'server' | 'bootstrap';

export interface OverlayInfo {
    readonly sourceGroupStateCausalRevision: GroupStateCausalRevision;
    readonly provenance: OverlayProvenance;
    readonly state: 'active' | 'removed';
    readonly overlayId: OverlayId;
    readonly groupRef: GroupRef;
    readonly topology: 'star' | 'tree' | 'mesh';
    readonly name: string;
    readonly createdByClientId: string;
    readonly createdAtEpochMs: number;
    readonly nextHopSessionIds: readonly string[];
    readonly degreeLimit: number;
    readonly overlayVersion: number;
    readonly updatedAtEpochMs: number;
    /** The accepted layout's whole adjacency, every session's next hops; undefined for a bootstrap overlay. */
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>> | undefined;
}

export interface RttMeasurementInfo {
    readonly sessionIdFrom: string;
    readonly sessionIdTo: string;
    readonly rttMs: number;
    readonly createdAtEpochMs: number;
    readonly version: number;
}
