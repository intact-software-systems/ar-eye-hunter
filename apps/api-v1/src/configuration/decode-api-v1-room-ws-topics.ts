import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { validateRallarWsUserTopicId, type RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import { isNamedGrantedRallarWsTopicId } from '@shared/api/ws-topic-policy/is-named-granted-rallar-ws-topic-id.ts';
import {
    RALLAR_SERVER_WS_FANOUTS,
    type RallarServerWsFanout
} from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    ApiV1Configuration,
    ApiV1GrantedWsTopicConfiguration,
    ApiV1RoomScopedWsTopicConfiguration,
    ApiV1RoomWsTopicConfiguration
} from './api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from './decode-api-v1-configuration-values.ts';

type Issues = RallarValidationIssue[];

type RoomWsTopicDecoder<T> = (
    entry: ApiJsonObject,
    path: string,
    shape: RoomWsTopicShape
) => Either<readonly RallarValidationIssue[], T>;

/** One kind of configured room topic: its name, as a sentence starts it, and the keys an entry may name. */
interface RoomWsTopicShape {
    readonly name: 'Granted' | 'Room-scoped';
    readonly keys: ReadonlySet<string>;
}

/** One configured list of room topics: its configuration field, its issue code, its shape and how one entry decodes. */
interface RoomWsTopicList<T extends ApiV1RoomWsTopicConfiguration> {
    readonly field: 'grantedWsTopics' | 'roomScopedWsTopics';
    readonly code: string;
    readonly shape: RoomWsTopicShape;
    readonly decodeTopic: RoomWsTopicDecoder<T>;
}

const ROOM_TOPIC_KEYS = ['topicId', 'typeId', 'fanout'] as const;

const ROOM_SCOPED_TOPIC: RoomWsTopicShape = {
    name: 'Room-scoped',
    keys: new Set([...ROOM_TOPIC_KEYS, 'allowsFast'])
};

const GRANTED_TOPIC: RoomWsTopicShape = {
    name: 'Granted',
    keys: new Set([...ROOM_TOPIC_KEYS, 'serverProducerIds'])
};

const GRANTED_TOPICS: RoomWsTopicList<ApiV1GrantedWsTopicConfiguration> = {
    field: 'grantedWsTopics',
    code: 'invalid-granted-ws-topic',
    shape: GRANTED_TOPIC,
    decodeTopic: decodeGrantedWsTopic
};

const ROOM_SCOPED_TOPICS: RoomWsTopicList<ApiV1RoomScopedWsTopicConfiguration> = {
    field: 'roomScopedWsTopics',
    code: 'invalid-room-scoped-ws-topic',
    shape: ROOM_SCOPED_TOPIC,
    decodeTopic: decodeRoomScopedWsTopic
};

/**
 * The two configured lists of room topics api-v1 installs. A topic id has one participation on the router, so a
 * room-scoped topic id that the granted list also names, or that is granted by its name (D1515), is refused; an invalid
 * list is reported and decodes empty.
 */
export function decodeApiV1RoomWsTopics(
    decoder: ApiV1ConfigurationValueDecoder
): Pick<ApiV1Configuration, 'grantedWsTopics' | 'roomScopedWsTopics'> {
    const grantedWsTopics = readRoomWsTopicList(decoder, GRANTED_TOPICS, () => false);
    const grantedTopicIds = new Set(grantedWsTopics.map((topic) => topic.topicId));
    return {
        grantedWsTopics,
        roomScopedWsTopics: readRoomWsTopicList(
            decoder,
            ROOM_SCOPED_TOPICS,
            (topicId) => isNamedGrantedRallarWsTopicId(topicId) || grantedTopicIds.has(topicId)
        )
    };
}

function readRoomWsTopicList<T extends ApiV1RoomWsTopicConfiguration>(
    decoder: ApiV1ConfigurationValueDecoder,
    list: RoomWsTopicList<T>,
    isGrantedElsewhere: (topicId: string) => boolean
): readonly T[] {
    const decoded = decodeRoomWsTopicList(decoder.sourceValue(list.field), list, isGrantedElsewhere);
    if (decoded.left) {
        decoder.sourceIssue(
            list.field,
            list.code,
            `${list.shape.name} WS topics are invalid: ${
                decoded.left.map((issue) => `${issue.path} ${issue.code}`).join(', ')
            }.`
        );
        return [];
    }
    return decoded.right!;
}

/** Exact keys, a user topic id, a known fanout, each topic and type once, and no topic id granted elsewhere. */
function decodeRoomWsTopicList<T extends ApiV1RoomWsTopicConfiguration>(
    value: unknown,
    list: RoomWsTopicList<T>,
    isGrantedElsewhere: (topicId: string) => boolean
): Either<readonly RallarValidationIssue[], readonly T[]> {
    if (!Array.isArray(value)) {
        return Either.ofLeft([issue('$', 'invalid-list', `${list.shape.name} WS topics must be an array.`)]);
    }
    const decoded = value.map((entry, index) =>
        isApiJsonObject(entry)
            ? list.decodeTopic(entry, `$[${index}]`, list.shape)
            : Either.ofLeft<readonly RallarValidationIssue[], T>([
                issue(`$[${index}]`, 'invalid-record', `A ${toLowerCaseName(list.shape)} WS topic must be an object.`)
            ])
    );
    const issues = decoded.flatMap((topic) => topic.left ?? []);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const topics = decoded.map((topic) => topic.right!);
    const listIssues = [...toDuplicateIssues(topics, list), ...toGrantedTopicIssues(topics, isGrantedElsewhere)];
    return listIssues.length > 0 ? Either.ofLeft(listIssues) : Either.ofRight(topics);
}

function decodeGrantedWsTopic(
    entry: ApiJsonObject,
    path: string,
    shape: RoomWsTopicShape
): Either<readonly RallarValidationIssue[], ApiV1GrantedWsTopicConfiguration> {
    const topic = decodeRoomWsTopic(entry, path, shape);
    const { serverProducerIds } = entry;
    if (!isNonEmptyStringList(serverProducerIds)) {
        return Either.ofLeft([
            ...(topic.left ?? []),
            issue(`${path}.serverProducerIds`, 'invalid-list', 'serverProducerIds must list non-empty strings.')
        ]);
    }
    return topic.left
        ? Either.ofLeft(topic.left)
        : Either.ofRight({ ...topic.right!, serverProducerIds: [...serverProducerIds] });
}

function decodeRoomScopedWsTopic(
    entry: ApiJsonObject,
    path: string,
    shape: RoomWsTopicShape
): Either<readonly RallarValidationIssue[], ApiV1RoomScopedWsTopicConfiguration> {
    const topic = decodeRoomWsTopic(entry, path, shape);
    const { allowsFast, fanout } = entry;
    if (allowsFast === undefined) {
        return topic;
    }
    if (typeof allowsFast !== 'boolean' || (allowsFast && fanout !== 'live-only')) {
        return Either.ofLeft([
            ...(topic.left ?? []),
            issue(
                `${path}.allowsFast`,
                'invalid-allows-fast',
                'allowsFast must be a boolean, and true only beside the fanout live-only.'
            )
        ]);
    }
    return topic.mapRight((decoded) => ({ ...decoded, allowsFast }));
}

function decodeRoomWsTopic(
    entry: ApiJsonObject,
    path: string,
    shape: RoomWsTopicShape
): Either<readonly RallarValidationIssue[], ApiV1RoomWsTopicConfiguration> {
    const { topicId, typeId, fanout } = entry;
    const issues: Issues = [
        ...Object.keys(entry).filter((key) => !shape.keys.has(key))
            .map((key) =>
                issue(`${path}.${key}`, 'unknown-key', `${key} is not a field of a ${toLowerCaseName(shape)} WS topic.`)
            ),
        ...validateRallarWsUserTopicId(topicId, `${path}.topicId`).issues
    ];
    if (typeId !== undefined && !isNonEmptyString(typeId)) {
        issues.push(issue(`${path}.typeId`, 'invalid-string', 'typeId must be a non-empty string.'));
    }
    if (!isFanout(fanout)) {
        issues.push(issue(`${path}.fanout`, 'invalid-fanout', 'fanout must be live-only, outbox or none.'));
    }
    if (issues.length > 0 || !isNonEmptyString(topicId) || !isFanout(fanout)) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({ topicId, ...(isNonEmptyString(typeId) ? { typeId } : {}), fanout });
}

function toDuplicateIssues<T extends ApiV1RoomWsTopicConfiguration>(
    topics: readonly T[],
    list: RoomWsTopicList<T>
): Issues {
    const keys = topics.map((topic) => `${topic.topicId}/${topic.typeId ?? '*'}`);
    return keys.length === new Set(keys).size
        ? []
        : [issue('$', 'duplicate-topic', `Each ${toLowerCaseName(list.shape)} WS topic and type is configured once.`)];
}

function toGrantedTopicIssues(
    topics: readonly ApiV1RoomWsTopicConfiguration[],
    isGrantedElsewhere: (topicId: string) => boolean
): Issues {
    return topics.flatMap((topic, index) =>
        isGrantedElsewhere(topic.topicId)
            ? [issue(
                `$[${index}].topicId`,
                'granted-topic',
                'A topic id that is granted, by its name or the granted list, has no other participation.'
            )]
            : []
    );
}

function toLowerCaseName(shape: RoomWsTopicShape): string {
    return shape.name.toLowerCase();
}

function issue(path: string, code: string, message: string): RallarValidationIssue {
    return { path, code, message };
}

function isFanout(value: ApiJsonValue | undefined): value is RallarServerWsFanout {
    return RALLAR_SERVER_WS_FANOUTS.some((fanout) => fanout === value);
}

function isNonEmptyStringList(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every(isNonEmptyString);
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}
