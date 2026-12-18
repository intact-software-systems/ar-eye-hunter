import type { ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import {
    GROUP_LAYOUT_IDENTITY_STATES,
    isGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';

/** Null denotes the producer's explicit absence label. Undefined means invalid input. */
export function decodeGroupLayoutLabel(value: ApiJsonValue): GroupLayoutIdentity | null | undefined {
    if (value === 'none') {
        return null;
    }
    if (typeof value !== 'string') {
        return undefined;
    }
    const match = /^group=(0|[1-9]\d*);presence=(0|[1-9]\d*);version=(0|[1-9]\d*);state=([a-z]+)$/.exec(value);
    const state = GROUP_LAYOUT_IDENTITY_STATES.find((candidate) => candidate === match?.[4]);
    if (match === null || state === undefined) {
        return undefined;
    }
    const identity: GroupLayoutIdentity = {
        groupRevision: Number(match[1]),
        presenceRevision: Number(match[2]),
        version: Number(match[3]),
        state
    };
    return isGroupLayoutIdentity(identity) ? identity : undefined;
}
