import { isDeepStrictEqual } from 'node:util';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

/** What a header may leave out of an object, with the value the leaving out stands for; `undefined` where there is none. */
type LeftOutFields = Readonly<Record<string, ApiJsonValue | undefined>>;

/**
 * The slim text of a message, for the tests of its reader: nothing in production writes it yet (RW30). Every default is
 * written out here instead of read from production, so that a default that changes there no longer round trips.
 */
export function toALSlimWireText(message: ALMessage): string {
    const wire = JSON.parse(JSON.stringify(message)) as ApiJsonObject;
    const { msgId, ts, senderId } = message.id;
    const { payload, route } = message;
    const randomPart = msgId.slice(0, 36);
    const { msgId: _msgId, ...idWithoutMsgId } = wire.id as ApiJsonObject;
    const isRawText = payload.resource.isWellFormed();
    const header = {
        ...wire,
        id: toSlimFields(
            msgId === `${randomPart}.${senderId}` ? { random: randomPart, ...idWithoutMsgId } : wire.id,
            { v: 4, traceId: randomPart }
        ),
        route: toSlimFields(wire.route, { resourceId: randomPart, contextId: readTargetGroupId(message) }),
        payload: toSlimFields(wire.payload, {
            typeId: route.topicId,
            contentType: 'application/json',
            resource: isRawText ? payload.resource : undefined
        }),
        ...(message.qos === undefined ? {} : {
            qos: toSlimFields(wire.qos, { durability: { algo: 'volatile' }, expiry: toUsualExpiry(message) })
        })
    };
    const { payload: slimPayload, ...sections } = toSlimFields(header, {
        audit: { createdBy: senderId, createdTs: ts },
        delivery: { ownership: 'shared', reliability: 'best-effort', ack: 'none' }
    });
    const slim = isDeepStrictEqual(slimPayload, {}) ? sections : { ...sections, payload: slimPayload };
    return `al5${JSON.stringify(slim)}\n${isRawText ? payload.resource : ''}`;
}

/** Leaves out each field that has its default, and writes `null` for each one the message does not have. */
function toSlimFields(written: ApiJsonValue, defaults: LeftOutFields): ApiJsonObject {
    if (!isApiJsonObject(written)) {
        throw new TypeError('A message to write has objects where the envelope has them');
    }
    const usual = Object.entries(defaults).filter(([, value]) => value !== undefined);
    const absent = usual.filter(([field]) => !Object.hasOwn(written, field)).map(([field]) => [field, null] as const);
    const kept = Object.entries(written).filter(([field, value]) => defaults[field] === undefined || !isDeepStrictEqual(value, defaults[field]));
    return Object.fromEntries([...kept, ...absent]);
}

function readTargetGroupId({ targets }: ALMessage): string | undefined {
    return targets !== undefined && 'groupRef' in targets ? targets.groupRef?.groupId : undefined;
}

function toUsualExpiry({ constraints, payload }: ALMessage): ApiJsonObject | undefined {
    const expiresAtMs = constraints?.expiresAtMs;
    return expiresAtMs === undefined
        ? undefined
        : { algo: 'expires-at', opts: { expiresAtMs, maxStalenessMs: payload.typeId.endsWith('.typing.v1') ? 5_000 : 60_000 } };
}
