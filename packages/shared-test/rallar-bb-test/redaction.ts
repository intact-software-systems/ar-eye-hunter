import type {
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestRedactionOptions
} from './rallar-black-box-test-contracts.ts';
import { WAIT_TIMEOUT_FROM_PATTERN_SOURCE } from './wait/wait-timeout-from-pattern-source.ts';

export const RALLAR_BLACK_BOX_REDACTED_VALUE = '<redacted>';

const DEFAULT_KEY_SUBSTRINGS = [
    'authorization',
    'cookie',
    'password',
    'secret',
    'token',
    'ticket',
    'apikey',
    'api-key',
    'access_token',
    'refresh_token',
    'keyring',
    'privatekey',
    'ciphertext',
    'encrypted',
    'encryption'
];

/** Names an earlier result instead of holding a value, and a schema can require this form. */
const RESULT_REFERENCE = new RegExp(WAIT_TIMEOUT_FROM_PATTERN_SOURCE);

interface RedactionPolicy {
    readonly exactKeys: ReadonlySet<string>;
    readonly keySubstrings: readonly string[];
    readonly secretValues: readonly string[];
    readonly replacement: string;
    /** The names already judged for this value: evidence repeats a few names many times. */
    readonly judgedKeys: Map<string, boolean>;
}

/** A copied object or list whose members are still those of the original. */
interface AnswerPart {
    readonly copy: object;
    /** Whether it lies under a secret name. */
    readonly hidden: boolean;
}

/**
 * The copy is typed as the value passed in although a redacted leaf becomes the replacement text: callers only
 * serialize or display redacted evidence, and every container keeps its shape.
 */
export function redactRallarBlackBoxValue<T>(
    value: T,
    options: RallarBlackBoxTestRedactionOptions = {}
): T {
    return toRedactedValue(value, toRedactionPolicy(options)) as T;
}

/**
 * For a reader that decodes what it gets: under a secret name only the texts are replaced, so an object, a list, a
 * number or a flag keeps its type. An empty text and a reference to an earlier result stay as they are. The value is one that JSON can carry; it is copied without
 * recursion, because an accepted command can be nested deeper than a call can go.
 */
export function redactRallarBlackBoxAnswer<T>(value: T): T {
    const policy = toRedactionPolicy({});
    const answer = { value };
    const pending: AnswerPart[] = [{ copy: answer, hidden: false }];
    for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
        const { copy } = part;
        for (const key of Array.isArray(copy) ? copy.keys() : Object.keys(copy)) {
            const child = Reflect.get(copy, key);
            const hidden = part.hidden || (typeof key === 'string' && isRedactedKey(key, policy));
            if (isRedactableRecord(child)) {
                const childCopy = Array.isArray(child) ? child.slice() : { ...child };
                Reflect.set(copy, key, childCopy);
                pending.push({ copy: childCopy, hidden });
            }
            else if (hidden && typeof child === 'string' && child !== '' && !RESULT_REFERENCE.test(child)) {
                Reflect.set(copy, key, policy.replacement);
            }
        }
    }
    return answer.value;
}

function toRedactionPolicy(options: RallarBlackBoxTestRedactionOptions): RedactionPolicy {
    return {
        exactKeys: new Set((options.keys ?? []).map(toNormalizedKey)),
        keySubstrings: (options.keySubstrings ?? DEFAULT_KEY_SUBSTRINGS).map(toNormalizedKey),
        secretValues: (options.secretValues ?? []).filter((secret) => secret.length > 0),
        replacement: options.replacement ?? RALLAR_BLACK_BOX_REDACTED_VALUE,
        judgedKeys: new Map()
    };
}

/** Evidence of any shape reaches redaction, so each level is narrowed before it is copied. */
function toRedactedValue(
    value: RallarBlackBoxTestRecord[string],
    policy: RedactionPolicy
): RallarBlackBoxTestRecord[string] {
    if (typeof value === 'string') {
        return hasSecretValue(value, policy) ? policy.replacement : value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => toRedactedValue(item, policy));
    }
    if (!isRedactableRecord(value)) {
        return value;
    }
    return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
            key,
            isRedactedKey(key, policy) ? policy.replacement : toRedactedValue(child, policy)
        ])
    );
}

/** An error or class instance is copied by its own enumerable fields, like a plain record. */
function isRedactableRecord(value: unknown): value is RallarBlackBoxTestRecord {
    return typeof value === 'object' && value !== null;
}

function toNormalizedKey(key: string): string {
    return key.toLowerCase().replaceAll(/[^a-z0-9_-]/g, '');
}

function isRedactedKey(key: string, policy: RedactionPolicy): boolean {
    const judged = policy.judgedKeys.get(key);
    if (judged !== undefined) {
        return judged;
    }
    const normalized = toNormalizedKey(key);
    const redacted = key.length > 0 && (
        policy.exactKeys.has(normalized) ||
        policy.keySubstrings.some((substring) => normalized.includes(substring))
    );
    policy.judgedKeys.set(key, redacted);
    return redacted;
}

function hasSecretValue(value: string, policy: RedactionPolicy): boolean {
    return policy.secretValues.some((secret) => value.includes(secret));
}
