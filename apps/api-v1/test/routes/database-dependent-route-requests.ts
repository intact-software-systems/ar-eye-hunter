import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

export const TEST_SCOPE = { applicationId: 'rallar-server', workspaceId: 'workspace' };

const SCOPE_PATH = '/apps/:applicationId/workspaces/:workspaceId';
const STATE_PATH = `/api/state${SCOPE_PATH}`;
const GROUP_PATH = `${STATE_PATH}/groups/:groupId`;
const GATHERING_PATH = `/api/matchmaking${SCOPE_PATH}/gatherings/:groupId`;
const GROUP_SESSION_PATH = `${GROUP_PATH}/sessions/:sessionId`;
const CLIENT_SESSION_PATH = `${STATE_PATH}/clients/:principalId/instances/:clientInstanceId/sessions/:sessionId`;
const REQUEST_ID = '00000000-0000-4000-8000-000000000001';
const SECRET = 'a'.repeat(64);
const OTHER_SECRET = 'b'.repeat(64);
const PARTY_REF = { ...TEST_SCOPE, partyId: 'party' };
export const ROOM_REF = { ...TEST_SCOPE, groupId: 'room' };
const DOCUMENT = { ...TEST_SCOPE, scope: 'room', roomRef: ROOM_REF, documentType: 'notes', documentId: 'document' };
const GENERATION = { generationId: 'generation' };
const PUBLICATION_GRANT = { topicId: 'room.topic', publish: true, subscribe: true };
const SUBSCRIPTION = { topicId: 'room.topic', connectionGenerationId: 'generation' };
const WEEKLY_SCHEDULE = { firstDate: '2030-01-07', endDate: '2030-01-28', localTime: '18:00', timeZone: 'Europe/Oslo' };
const SESSION_CHANGE = { action: 'reserve', expectedScheduleRevision: 1, startsAtEpochMs: null };
const QUEUE_KEY = { topicId: 'topic', resourceId: 'resource', contextId: 'context' };
const REBUILD = { document: DOCUMENT, projectionId: 'summary' };
const ARCHIVE = { document: DOCUMENT, lifecycle: 'archived' };
const ERASE = { document: DOCUMENT, mode: 'destroy-document' };

/** Routes, by method and path, that answer without the database. Each states why it needs none. */
export const ROUTES_WITHOUT_DATABASE: ReadonlyMap<string, string> = new Map([
    [`GET ${GROUP_PATH}/session/guest/watch`, 'its socket reads the booking after the upgrade'],
    ['GET /api/room-viewings/:viewingId/watch', 'its socket finds the viewing after the upgrade'],
    ['GET /api/config', 'configuration of the process'],
    ['GET /api/time', 'clock of the process'],
    ['GET /api/room-event-alerts/public-key', 'configuration of the process'],
    ['GET /api/openapi.json', 'static document'],
    ['GET /openapi.json', 'static document'],
    ['GET /api/docs', 'static page'],
    ['GET /swagger-ui', 'static page'],
    ['GET /*', 'redirect to the static page']
]);

/** Routes that read the caller's session and nothing after it. */
export const ROUTES_OF_THE_SESSION_ALONE: ReadonlyMap<string, string> = new Map([
    ['POST /api/black-box/control-token', 'signs a token for the session'],
    ['GET /api/webrtc/ice', 'configuration of the process or of the ICE provider'],
    ['POST /api/admin/operations/metrics/reset', 'metrics held in memory'],
    [`GET ${STATE_PATH}/graphs/global`, 'graph held in memory']
]);

/** Routes that a guest of the room calls with the credential of its seat. */
export const ROUTES_OF_A_ROOM_GUEST: ReadonlySet<string> = new Set([
    `GET ${GATHERING_PATH}`,
    `POST ${GATHERING_PATH}/requests/:requestId`,
    `GET ${GROUP_PATH}/nearby/applicants`,
    `POST ${GROUP_PATH}/nearby/requests/:requestId`
]);

/** What a route needs in its body to come as far as the database; a route that is not here gets an empty object. */
export const ROUTE_REQUEST_BODIES: ReadonlyMap<string, ApiJsonValue> = new Map<string, ApiJsonValue>([
    ['POST /api/auth/login/requests/:requestId', { username: 'reader', password: 'password' }],
    ['POST /api/auth/register/requests/:requestId', { username: 'newcomer', password: 'long-password-1' }],
    ['POST /api/auth/password/change/requests/:requestId', {
        currentPassword: 'password',
        newPassword: 'long-password-1'
    }],
    ['POST /api/auth/password/reset/requests/:requestId', {
        username: 'reader',
        code: 'AAAA-AAAA-AAAA-AAAA',
        newPassword: 'long-password-1'
    }],
    ['POST /api/auth/agent-session-tickets/requests/:requestId', { agentIds: ['agent'] }],
    ['POST /api/auth/agent-session-tickets/consume/requests/:requestId', { ticket: 'ticket' }],
    [`PUT ${STATE_PATH}/clients/:principalId/principal/requests/:requestId`, { username: 'reader' }],
    [`PUT ${CLIENT_SESSION_PATH}/requests/:requestId`, GENERATION],
    [`POST ${CLIENT_SESSION_PATH}/heartbeat/requests/:requestId`, GENERATION],
    [`POST ${CLIENT_SESSION_PATH}/disconnect/requests/:requestId`, GENERATION],
    [`POST ${STATE_PATH}/groups/requests/:requestId`, { groupId: 'room', kind: 'room', displayName: 'Room' }],
    [`POST ${STATE_PATH}/group-moves/requests/:requestId`, {
        moveId: 'move',
        source: ROOM_REF,
        destination: { ...TEST_SCOPE, groupId: 'other-room' },
        action: 'propose',
        joinCode: null,
        inviteToken: null
    }],
    [`POST ${STATE_PATH}/temporary-rooms/requests/:requestId`, {
        guestSecret: SECRET,
        invitationVerifier: OTHER_SECRET
    }],
    [`POST ${STATE_PATH}/guest-events/requests/:requestId`, {
        guestSecret: SECRET,
        invitationVerifier: OTHER_SECRET,
        courtCapacities: [2]
    }],
    [`POST ${STATE_PATH}/view-watches/:family/requests/:requestId`, {
        resourceId: 'room',
        connectionGenerationId: 'generation',
        expectedRegistrationId: null
    }],
    [`POST ${STATE_PATH}/series/:seriesId/preview`, { scope: 'date', ordinal: 1, schedule: WEEKLY_SCHEDULE }],
    [`POST ${STATE_PATH}/series/:seriesId/requests/:requestId`, {
        action: 'publish',
        schedule: WEEKLY_SCHEDULE,
        capacity: 4,
        displayName: 'Series'
    }],
    [`POST ${GROUP_PATH}/move-list/requests/:requestId`, { action: 'open', listId: 'list', rulesId: 'rules' }],
    [`POST ${GROUP_PATH}/move-list/turn-alerts/requests/:requestId`, {
        action: 'disable',
        endpoint: 'https://web.push.apple.com/device'
    }],
    [`POST ${GROUP_PATH}/viewing/requests/:requestId`, { action: 'withdraw' }],
    [`POST ${GROUP_PATH}/session/requests/:requestId`, SESSION_CHANGE],
    [`POST ${GROUP_PATH}/session/guest/preview`, { guestSecret: SECRET }],
    [`POST ${GROUP_PATH}/session/guest/requests/:requestId`, {
        guestSecret: SECRET,
        action: 'reserve',
        expectedScheduleRevision: 1
    }],
    [`POST ${GROUP_PATH}/guests/requests/:requestId`, { invitationSecret: SECRET, guestSecret: OTHER_SECRET }],
    [`POST ${GROUP_PATH}/guests/preview`, { invitationSecret: SECRET }],
    [`POST ${GROUP_PATH}/nearby/requests/:requestId`, { action: 'advertise', label: 'Room' }],
    [`POST ${GROUP_PATH}/nearby/status`, { guestSecret: SECRET, application: OTHER_SECRET }],
    [`POST ${GROUP_PATH}/nearby/admissions/requests/:requestId`, {
        action: 'request',
        handle: OTHER_SECRET,
        displayName: 'Guest',
        guestSecret: SECRET
    }],
    [`POST ${STATE_PATH}/nearby/resolve`, { handle: OTHER_SECRET }],
    [`POST ${STATE_PATH}/event-invitations/view`, { source: PARTY_REF }],
    [`POST ${STATE_PATH}/event-invitations/requests/:requestId`, {
        source: PARTY_REF,
        request: { action: 'invite', recipientId: 'other', lobby: ROOM_REF }
    }],
    [`POST ${GROUP_PATH}/event/launch/:action`, { groupId: 'court', occurrence: 1 }],
    [`POST ${GROUP_PATH}/event/guest/status`, { guestSecret: SECRET }],
    [`POST ${GROUP_PATH}/event/guest/requests/:requestId`, { action: 'cancel-transfer', guestSecret: SECRET }],
    [`POST ${GROUP_PATH}/event/requests/:requestId`, { action: 'claim-organizer', lossId: 'loss' }],
    [`POST ${GROUP_PATH}/lifecycle/connect/requests/:requestId`, {
        expectedFormationEpoch: 0,
        expectedLayout: { groupRevision: 1, presenceRevision: 1, version: 1, state: 'active' }
    }],
    [`POST ${GROUP_PATH}/owner/transfer/requests/:requestId`, { newOwnerPrincipalId: 'other' }],
    [`PUT ${GROUP_PATH}/members/:principalId/requests/:requestId`, { status: 'active' }],
    [`PUT ${GROUP_PATH}/members/:principalId/role/requests/:requestId`, { role: 'member' }],
    [`POST ${GROUP_PATH}/publication-grants/:principalId/grant/requests/:requestId`, PUBLICATION_GRANT],
    [`POST ${GROUP_PATH}/publication-grants/:principalId/revoke/requests/:requestId`, PUBLICATION_GRANT],
    [`PUT ${GROUP_SESSION_PATH}/requests/:requestId`, {
        ...GENERATION,
        principalId: 'reader',
        connectionGenerationId: 'generation',
        publicationKey: null
    }],
    [`POST ${GROUP_SESSION_PATH}/heartbeat/requests/:requestId`, { ...GENERATION, publicationKey: null }],
    [`POST ${GROUP_SESSION_PATH}/drain/requests/:requestId`, GENERATION],
    [`POST ${GROUP_SESSION_PATH}/disconnect/requests/:requestId`, GENERATION],
    [`POST ${GROUP_SESSION_PATH}/subscribe/requests/:requestId`, SUBSCRIPTION],
    [`POST ${GROUP_SESSION_PATH}/unsubscribe/requests/:requestId`, SUBSCRIPTION],
    ['POST /api/friends/requests/:requestId', { action: 'request', username: 'other' }],
    [`POST /api/matchmaking${SCOPE_PATH}/requests/:requestId`, { action: 'start', searchId: 'search' }],
    [`POST ${GATHERING_PATH}/requests/:requestId`, { action: 'cancel', searchId: 'search' }],
    [`POST /api/tournaments${SCOPE_PATH}/tournaments/:tournamentId/requests/:requestId`, { type: 'register' }],
    [`POST /api/parties${SCOPE_PATH}/requests/:requestId`, {
        ref: PARTY_REF,
        expectedRosterRevision: null,
        intent: { action: 'create' }
    }],
    ['POST /api/crdt/catch-up', { document: DOCUMENT }],
    ['POST /api/crdt/admin/documents/integrity', DOCUMENT],
    ['POST /api/crdt/admin/documents/debug-export', { document: DOCUMENT }],
    ['POST /api/crdt/admin/documents/backup-export', DOCUMENT],
    ['POST /api/crdt/admin/documents/rebuild-projection/requests/:requestId', REBUILD],
    ['POST /api/crdt/admin/documents/compact/requests/:requestId', { document: DOCUMENT }],
    ['POST /api/crdt/admin/documents/lifecycle/requests/:requestId', ARCHIVE],
    ['POST /api/crdt/admin/documents/erase/requests/:requestId', ERASE],
    ['POST /api/admin/operations/accounts/block/requests/:requestId', { username: 'player' }],
    ['POST /api/admin/operations/accounts/unblock/requests/:requestId', { username: 'player' }],
    ['POST /api/admin/operations/accounts/password-reset/requests/:requestId', { username: 'player' }],
    ['POST /api/admin/operations/accounts/remove/requests/:requestId', {
        username: 'player',
        confirmUsername: 'player'
    }],
    ['POST /api/admin/operations/crdt/integrity', DOCUMENT],
    ['POST /api/admin/operations/crdt/debug-export', { document: DOCUMENT }],
    ['POST /api/admin/operations/crdt/compact/requests/:requestId', { document: DOCUMENT }],
    ['POST /api/admin/operations/crdt/lifecycle/requests/:requestId', ARCHIVE],
    ['POST /api/admin/operations/crdt/erase/requests/:requestId', ERASE],
    ['POST /api/admin/operations/topology/recompute/requests/:requestId', { groupRef: ROOM_REF }],
    ['POST /api/admin/support/explain/client', { scope: TEST_SCOPE, principalId: 'reader' }],
    ['POST /api/admin/support/explain/group', { groupRef: ROOM_REF }],
    ['POST /api/admin/support/explain/request', { queueKey: QUEUE_KEY }],
    ['POST /api/admin/support/explain/crdt-document', { document: DOCUMENT }],
    ['POST /api/admin/support/explain/queue-item', { queueKey: QUEUE_KEY }]
]);

/** The path a client of `session` would request, with a value for every parameter the routes declare. */
export function toRouteRequestPath(routePath: string, session: AuthSession): string {
    const values: Readonly<Record<string, string>> = {
        ...TEST_SCOPE,
        groupId: 'room',
        requestId: REQUEST_ID,
        deal: '1',
        principalId: session.clientId,
        clientInstanceId: 'browser',
        sessionId: session.sessionId,
        family: 'tournament',
        action: 'collect',
        ordinal: '1',
        outboxId: '00000000-0000-4000-8000-000000000002',
        seriesId: 'series',
        tournamentId: 'tournament'
    };
    // An upgrade is refused before the database without a ticket.
    const query = routePath === '/api/ws/:sessionId' ? '?ticket=ticket' : '';
    return routePath.replace(/:([A-Za-z]+)/g, (_match, name: string) => {
        const value = values[name];
        if (value === undefined) {
            throw new Error(`Give the route parameter ${name} a value here`);
        }
        return value;
    }) + query;
}
