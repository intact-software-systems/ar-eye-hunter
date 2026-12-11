import { computeUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { Either } from '../resilience/Either.ts';
import type {
    RallarCrdtJsonValue,
    RallarCrdtSnapshotEnvelope,
    RallarCrdtUpdateEnvelope,
    RallarCrdtValidationIssue
} from './crdt-types.ts';

type RallarCrdtJsonDecoding = Either<readonly RallarCrdtValidationIssue[], RallarCrdtJsonValue>;

/** `absent` reads an undefined property as missing, as an optional contract property; `refused` refuses it. */
type UndefinedPropertyRule = 'absent' | 'refused';

/** The one boundary into a CRDT value: every issue of an untrusted value, or the value as CRDT JSON. */
export function decodeRallarCrdtJsonValue(
    value: unknown,
    path = '$'
): RallarCrdtJsonDecoding {
    return decodeJsonNode(value, path, { undefinedProperty: 'refused', ancestors: new Set<object>() });
}

/**
 * The one boundary into a CRDT contract, such as an update or snapshot envelope, decoded whole.
 * An undefined contract property is absent. Every user value in a CRDT contract is its `value` property,
 * and there an undefined property is refused as in {@link decodeRallarCrdtJsonValue}: JSON drops it, so
 * replicas would read different values.
 */
export function decodeRallarCrdtJsonContract(
    value: unknown,
    path = '$'
): RallarCrdtJsonDecoding {
    return decodeJsonNode(value, path, { undefinedProperty: 'absent', ancestors: new Set<object>() });
}

export function canonicalRallarCrdtJson(value: RallarCrdtJsonValue): string {
    return serializeCanonicalJson(value);
}

export function hashRallarCrdtJson(value: RallarCrdtJsonValue): string {
    return hashRallarCrdtCanonicalJson(canonicalRallarCrdtJson(value));
}

export function hashRallarCrdtCanonicalJson(canonicalJson: string): string {
    let hash = 0x811c9dc5;
    const bytes = new TextEncoder().encode(canonicalJson);

    for (const byte of bytes) {
        hash ^= byte;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }

    return `crdt-fnv1a32:${hash.toString(16).padStart(8, '0')}`;
}

export async function hashRallarCrdtCanonicalJsonSha256(
    canonicalJson: string
): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(canonicalJson)
    );
    const hex = Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    return `crdt-sha256:${hex}`;
}

export async function hashRallarCrdtJsonSha256(
    value: RallarCrdtJsonValue
): Promise<string> {
    return await hashRallarCrdtCanonicalJsonSha256(
        canonicalRallarCrdtJson(value)
    );
}

export function hashRallarCrdtUpdateEnvelope(
    envelope: RallarCrdtUpdateEnvelope
): string {
    return hashRallarCrdtJson(toHashableUpdateEnvelope(envelope));
}

export function hashRallarCrdtSnapshotEnvelope(
    envelope: RallarCrdtSnapshotEnvelope<RallarCrdtJsonValue>
): string {
    return hashRallarCrdtJson(toHashableSnapshotEnvelope(envelope));
}

export function byteLengthOfRallarCrdtJson(value: RallarCrdtJsonValue): number {
    return computeUtf8ByteLength(canonicalRallarCrdtJson(value));
}

/** An object property that is undefined is absent, as an optional property of a CRDT contract is. */
function serializeCanonicalJson(value: RallarCrdtJsonValue): string {
    if (value === null || typeof value !== 'object') {
        assertFiniteJsonNumber(value);
        return JSON.stringify(value);
    }

    if (Array.isArray(value)) {
        return `[${value.map(serializeCanonicalJson).join(',')}]`;
    }

    const entries = Object.entries(value)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([left], [right]) => left.localeCompare(right));

    return `{${
        entries
            .map(
                ([key, entryValue]) => `${JSON.stringify(key)}:${serializeCanonicalJson(entryValue)}`
            )
            .join(',')
    }}`;
}

/** The type admits NaN and Infinity; serializing one as null would give two documents one hash. */
function assertFiniteJsonNumber(value: string | number | boolean | null): void {
    if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new Error('CRDT JSON values must not contain non-finite numbers.');
    }
}

interface JsonNodeWalk {
    readonly undefinedProperty: UndefinedPropertyRule;
    readonly ancestors: Set<object>;
}

function decodeJsonNode(
    value: unknown,
    path: string,
    walk: JsonNodeWalk
): RallarCrdtJsonDecoding {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
        return Either.ofRight(value);
    }
    if (typeof value === 'number') {
        return Number.isFinite(value)
            ? Either.ofRight(value)
            : rejectJsonNode(path, 'non-finite-number', 'CRDT JSON values must not contain non-finite numbers.');
    }
    if (typeof value !== 'object') {
        return rejectJsonNode(path, 'unsupported-json-value', `CRDT JSON values must not contain ${typeof value}.`);
    }
    if (walk.ancestors.has(value)) {
        return rejectJsonNode(path, 'cyclic-json-value', 'CRDT JSON values must not contain cycles.');
    }
    if (!Array.isArray(value) && !hasPlainObjectPrototype(value)) {
        return rejectJsonNode(
            path,
            'unsupported-json-object',
            'CRDT JSON values must use plain objects, arrays, and primitives.'
        );
    }

    walk.ancestors.add(value);
    const issues = Array.isArray(value)
        ? value.flatMap((entry, index) => decodeJsonNode(entry, `${path}[${index}]`, walk).left ?? [])
        : Object.entries(value).flatMap(([key, entry]) =>
            entry === undefined
                ? toUndefinedPropertyIssues(`${path}.${key}`, walk.undefinedProperty)
                : decodeJsonNode(entry, `${path}.${key}`, key === 'value' ? toValueWalk(walk) : walk).left ?? []
        );
    walk.ancestors.delete(value);

    return issues.length === 0 ? Either.ofRight(value as RallarCrdtJsonValue) : Either.ofLeft(issues);
}

/** Every user value in a CRDT contract is its `value` property; below it an undefined property is refused. */
function toValueWalk(walk: JsonNodeWalk): JsonNodeWalk {
    return { ...walk, undefinedProperty: 'refused' };
}

function toUndefinedPropertyIssues(path: string, rule: UndefinedPropertyRule): readonly RallarCrdtValidationIssue[] {
    return rule === 'absent'
        ? []
        : [{ path, code: 'undefined-json-value', message: 'CRDT JSON object properties must not be undefined.' }];
}

function hasPlainObjectPrototype(value: object): boolean {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function rejectJsonNode(path: string, code: string, message: string): RallarCrdtJsonDecoding {
    return Either.ofLeft([{ path, code, message }]);
}

function toHashableUpdateEnvelope(
    envelope: RallarCrdtUpdateEnvelope
): Omit<RallarCrdtUpdateEnvelope, 'hash'> {
    return {
        protocolVersion: envelope.protocolVersion,
        document: envelope.document,
        updateId: envelope.updateId,
        replicaId: envelope.replicaId,
        actorId: envelope.actorId,
        sessionId: envelope.sessionId,
        lamport: envelope.lamport,
        parents: envelope.parents,
        schemaVersion: envelope.schemaVersion,
        operationVersion: envelope.operationVersion,
        createdAtEpochMs: envelope.createdAtEpochMs,
        causalFrontier: envelope.causalFrontier,
        payload: envelope.payload
    };
}

function toHashableSnapshotEnvelope(
    envelope: RallarCrdtSnapshotEnvelope<RallarCrdtJsonValue>
): Omit<RallarCrdtSnapshotEnvelope<RallarCrdtJsonValue>, 'hash'> {
    return {
        protocolVersion: envelope.protocolVersion,
        document: envelope.document,
        snapshotId: envelope.snapshotId,
        schemaVersion: envelope.schemaVersion,
        createdAtEpochMs: envelope.createdAtEpochMs,
        maxLamport: envelope.maxLamport,
        includedUpdateIds: envelope.includedUpdateIds,
        updateClock: envelope.updateClock,
        value: envelope.value,
        metadata: envelope.metadata
    };
}
