import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { AppTopics } from '../api-config.ts';
import { requireExactKeys, requireOneOf, requireRecord, requireString } from '../exact-object-decoding.ts';
import { assertRoomDeadlineName } from '../group-deadlines/room-deadline.ts';
import { decodeStateScope, type StateScope } from '../state-types.ts';
import { hasServerRoomSnapshotTopic } from './server-room-snapshot.ts';

export namespace ViewInvalidation {
    export interface ScopedAccount {
        readonly version: 1;
        readonly resource:
            | 'party'
            | 'matchmaking'
            | 'room-lobby'
            | 'friends'
            | 'sessions'
            | 'tournament-catalog'
            | 'tournament'
            | 'room-move';
        readonly scope: StateScope;
        readonly principalId: string;
        readonly changeId: string;
    }
    interface RoomAccount {
        readonly version: 1;
        readonly scope: StateScope;
        readonly principalId: string;
        readonly groupId: string;
        readonly changeId: string;
    }
    export interface GuestBooking extends RoomAccount {
        readonly resource: 'guest-booking';
    }
    export interface RoomAccess extends RoomAccount {
        readonly resource: 'room-access';
    }
    export interface RoomEvent extends RoomAccount {
        readonly resource: 'room-event' | 'room-event-organizer';
    }
    export interface RoomMoveList extends RoomAccount {
        readonly resource: 'room-move-list';
    }
    export interface RoomViewing extends RoomAccount {
        readonly resource: 'room-viewing';
    }
    export interface RoomProgram extends RoomAccount {
        readonly resource: 'room-program';
        readonly name: string;
    }

    export interface PublicCatalog {
        readonly version: 1;
        readonly resource: 'tournament-catalog' | 'party-offers';
        readonly scope: StateScope;
        readonly principalId: null;
        readonly changeId: string;
    }
    export interface Account {
        readonly version: 1;
        readonly resource: 'friends';
        readonly scope: null;
        readonly principalId: string;
        readonly changeId: string;
    }
}

export type ViewInvalidation =
    | ViewInvalidation.GuestBooking
    | ViewInvalidation.RoomAccess
    | ViewInvalidation.RoomEvent
    | ViewInvalidation.RoomMoveList
    | ViewInvalidation.RoomProgram
    | ViewInvalidation.RoomViewing
    | ViewInvalidation.ScopedAccount
    | ViewInvalidation.Account
    | ViewInvalidation.PublicCatalog;

const scopedAccountResources = [
    'party',
    'matchmaking',
    'room-lobby',
    'friends',
    'sessions',
    'tournament-catalog',
    'tournament',
    'room-move'
] as const;

/** A hint to read authority again, never a replacement snapshot or permission to access a resource. */
export function decodeViewInvalidation(value: unknown): ViewInvalidation {
    const record = requireRecord(value, 'View invalidation');
    const resource = record.resource;
    const roomScoped = resource === 'guest-booking' || resource === 'room-access' || resource === 'room-event' ||
        resource === 'room-event-organizer' || resource === 'room-move-list' || resource === 'room-program' ||
        resource === 'room-viewing';
    const keys = ['version', 'resource', 'scope', 'principalId', 'changeId'];
    if (roomScoped) {
        keys.push('groupId');
    }
    if (record.resource === 'room-program') {
        keys.push('name');
    }
    requireExactKeys(record, keys, 'View invalidation');
    if (record.version !== 1) {
        throw new TypeError('Unsupported view invalidation version');
    }
    requireString(record.changeId, 'View change identity');
    if (record.principalId === null) {
        if (resource !== 'tournament-catalog' && resource !== 'party-offers') {
            throw new TypeError('Only public catalogs permit scope-wide invalidations');
        }
        return {
            version: 1,
            resource,
            scope: decodeStateScope(record.scope),
            principalId: null,
            changeId: record.changeId
        };
    }
    requireString(record.principalId, 'View principal');
    if (record.scope === null) {
        if (resource !== 'friends') {
            throw new TypeError('Only friends list invalidations can be account-wide');
        }
        return { version: 1, resource, scope: null, principalId: record.principalId, changeId: record.changeId };
    }
    const account = {
        version: 1 as const,
        scope: decodeStateScope(record.scope),
        principalId: record.principalId,
        changeId: record.changeId
    };
    if (roomScoped) {
        requireString(record.groupId, 'View room');
        if (resource !== 'room-program') {
            return { ...account, resource, groupId: record.groupId };
        }
        assertRoomDeadlineName(record.name);
        return { ...account, resource, groupId: record.groupId, name: record.name };
    }
    return {
        ...account,
        resource: requireOneOf(record.resource, scopedAccountResources, 'View resource')
    };
}

export interface ViewResync {
    readonly version: 1;
}

export function decodeViewResync(value: unknown): ViewResync {
    const record = requireRecord(value, 'View resync');
    requireExactKeys(record, ['version'], 'View resync');
    if (record.version !== 1) {
        throw new TypeError('Unsupported view resync version');
    }
    return { version: 1 };
}

/** Validates both the payload and that the frame is the server's general call to every page. */
export function decodeViewResyncMessage(message: ALMessage): ViewResync {
    if (message.route.topicId !== AppTopics.viewResync || message.payload.typeId !== AppTopics.viewResync) {
        throw new TypeError('View resync topic and type differ');
    }
    const targets = requireRecord(message.targets, 'View resync targets');
    requireExactKeys(targets, ['mode', 'scope'], 'View resync targets');
    if (targets.mode !== 'broadcast' || targets.scope !== 'all') {
        throw new TypeError('View resync differs from its general target');
    }
    return decodeViewResync(JSON.parse(message.payload.resource));
}

/** Either half naming the topic routes the envelope to the view owner, whose decoder then requires both. */
export function hasViewInvalidatedTopic(message: ALMessage): boolean {
    return message.route.topicId === AppTopics.viewInvalidated || message.payload.typeId === AppTopics.viewInvalidated;
}

/** Only the server publishes these, to sockets it selects itself: no client ingress and no relay to a resolved peer. */
export function hasServerPushedViewTopic(message: ALMessage): boolean {
    return hasViewInvalidatedTopic(message) || hasServerRoomSnapshotTopic(message) ||
        message.route.topicId === AppTopics.viewResync || message.payload.typeId === AppTopics.viewResync;
}

/** Validates both the untrusted payload and the exact own-account transport target. */
export function decodeViewInvalidationMessage(message: ALMessage): ViewInvalidation {
    if (message.route.topicId !== AppTopics.viewInvalidated || message.payload.typeId !== AppTopics.viewInvalidated) {
        throw new TypeError('View invalidation topic and type differ');
    }
    const notice = decodeViewInvalidation(JSON.parse(message.payload.resource));
    const targets = requireRecord(message.targets, 'View targets');
    if (notice.principalId === null) {
        requireExactKeys(targets, ['mode', 'scope'], 'Public catalog targets');
        if (
            targets.mode !== 'broadcast' || targets.scope !== 'world' ||
            message.route.contextId !== notice.scope.applicationId
        ) {
            throw new TypeError('Public catalog differs from its scoped world target');
        }
        return notice;
    }
    if (notice.scope === null) {
        requireExactKeys(targets, ['mode', 'toPeerId'], 'Account view targets');
        if (targets.mode !== 'unicast' || targets.toPeerId !== notice.principalId) {
            throw new TypeError('Account view differs from its exact account target');
        }
        return notice;
    }
    requireExactKeys(targets, ['mode', 'scope', 'principalRef'], 'View targets');
    const principalRef = requireRecord(targets.principalRef, 'View target principal');
    requireExactKeys(principalRef, ['applicationId', 'workspaceId', 'principalId'], 'View target principal');
    if (
        targets.mode !== 'broadcast' || targets.scope !== 'principal' ||
        principalRef.applicationId !== notice.scope.applicationId ||
        principalRef.workspaceId !== notice.scope.workspaceId ||
        principalRef.principalId !== notice.principalId
    ) {
        throw new TypeError('View invalidation differs from its exact account target');
    }
    return notice;
}
