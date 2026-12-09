import { Either } from '@shared/resilience/Either.ts';

import { ROOM_SEND_RECEIPT_ENDS, type RoomSendReceiptEnd } from './receipt-end/room-send-receipt-end.ts';
import { ROOM_SEND_API_V1_DEFAULTS } from './room-send-api-v1-defaults.ts';
import { ROOM_SEND_CELL_CONSTANTS } from './room-send-cell-constants.ts';
import { ROOM_SEND_ORDERINGS, type RoomSendOrdering } from './room-send-ordering.ts';
import {
    ROOM_SEND_PURPOSES,
    ROOM_SEND_SENDER_RECOVERIES,
    validateRoomSendShapeWithoutOrdering,
    type RoomSendPurpose,
    type RoomSendSenderRecovery,
    type RoomSendShape,
    type RoomSendShapeIssue,
    type RoomSendShapeWithoutOrdering
} from './validate-room-send-shape.ts';

/** Where the run's artifact goes: a file the run names after its start and its shape, or the file `--out` names. */
export type RoomSendArtifactDestination =
    | { readonly kind: 'named-by-run'; }
    | { readonly kind: 'file'; readonly path: string; };

/** What one invocation of the cell asks for. */
export interface RoomSendCellOptions {
    readonly shape: RoomSendShape;
    /** VARIANT ONLY: `--receipt-end`, `direct` when left out. */
    readonly receiptEnd: RoomSendReceiptEnd;
    /** A credential: it goes to the database lifecycle and nowhere else, and is never printed or recorded. */
    readonly databaseUrl: string;
    readonly artifactDestination: RoomSendArtifactDestination;
    /**
     * Each option the command line gave, under its name and as the text it was given, in the order given, without
     * `--database-url`: what tells a value the invocation chose from one the reference shape supplied. `--ordering`
     * is always among them: no reference shape supplies it.
     */
    readonly givenOptions: Readonly<Record<string, string>>;
}

/** An issue names an option of the command or the place of an argument, and never repeats a text it was given. */
export interface RoomSendCellOptionIssue {
    readonly code:
        | 'malformed-argument'
        | 'unknown-option'
        | 'repeated-option'
        | 'invalid-number'
        | 'missing-option'
        | 'empty-option'
        | 'invalid-database-url'
        | 'invalid-receipt-end'
        | RoomSendShapeIssue['code'];
    readonly message: string;
}

/**
 * The shape of the reference run, without its ordering. A shape flag the command line leaves out takes its value from
 * here; the application pool's is the API's own default, so a run that names no pool has the pool an API instance
 * starts with. The ordering has no reference value: a run's sends are on the ordering key or unordered because its
 * command line says so, never by omission.
 */
export const ROOM_SEND_REFERENCE_SHAPE: RoomSendShapeWithoutOrdering = {
    purpose: 'notification',
    sessions: ROOM_SEND_CELL_CONSTANTS.maxSessionCount,
    publishers: 5,
    sendsPerSecond: 2,
    durationS: 20,
    delayMs: 0,
    senderRecovery: 'client-stand-in',
    silentRecipients: 0,
    applicationPoolMaxConnections: ROOM_SEND_API_V1_DEFAULTS.applicationPoolMaxConnections
};

interface OptionValuesRead {
    /** The value of each option of the command the arguments give, as the first argument to name it gives it. */
    readonly values: ReadonlyMap<string, string>;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

interface ShapeDecoded {
    /** Undefined when the command line names no ordering the cell knows: nothing stands in for one. */
    readonly shape: RoomSendShape | undefined;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

interface OrderingDecoded {
    /** Undefined when `--ordering` is absent or names no ordering the cell knows. */
    readonly value: RoomSendOrdering | undefined;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

interface NumberDecoded {
    readonly value: number;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

interface SenderRecoveryDecoded {
    readonly value: RoomSendSenderRecovery;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

interface PurposeDecoded {
    readonly value: RoomSendPurpose;
    readonly issues: readonly RoomSendCellOptionIssue[];
}

const OPTION_NAMES = [
    'ordering',
    'purpose',
    'sessions',
    'publishers',
    'sends-per-second',
    'duration-s',
    'delay-ms',
    'sender-recovery',
    'silent-recipients',
    'application-pool',
    'receipt-end',
    'database-url',
    'out'
];
const OPTION_LIST = '--ordering, --purpose, --sessions, --publishers, --sends-per-second, --duration-s, --delay-ms, ' +
    '--sender-recovery, --silent-recipients, --application-pool, --receipt-end, --database-url and --out';
const ONE_TOKEN_OPTION = /^--([^=]+)=(.*)$/s;
const DATABASE_URL_PROTOCOLS = ['postgres:', 'postgresql:'];
/**
 * What a URL must percent-encode and the URL parser takes as it is. The text removed from an error's message as a URL
 * ends at the first of them (`toRoomSendThrownError`), so the rest of a password that held one would be printed.
 */
const UNENCODED_URL_CHARACTER = /[\s"'`<>]/;
const DECIMAL_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * The options of one invocation, from the arguments after the script's name, or every issue of them at once. Each
 * option is one `--name=value` token. `--ordering` and `--database-url` have no default: an invocation that leaves
 * either out is refused. `--database-url` must be a `postgres:` or `postgresql:` URL with its whitespace, quotes,
 * backticks and angle brackets percent-encoded. `--out` may be left out.
 */
export function decodeRoomSendCellOptions(
    argv: readonly string[]
): Either<readonly RoomSendCellOptionIssue[], RoomSendCellOptions> {
    const read = toOptionValues(argv);
    const decoded = decodeShape(read.values);
    const databaseUrl = read.values.get('database-url');
    const out = read.values.get('out');
    const receiptEnd = decodeReceiptEnd(read.values.get('receipt-end'));

    const issues = [
        ...read.issues,
        ...decoded.issues,
        ...receiptEnd.issues,
        ...validateTextOptions(read.values)
    ];
    if (issues.length > 0 || decoded.shape === undefined || databaseUrl === undefined) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        shape: decoded.shape,
        receiptEnd: receiptEnd.value,
        databaseUrl,
        artifactDestination: out === undefined ? { kind: 'named-by-run' } : { kind: 'file', path: out },
        givenOptions: Object.fromEntries([...read.values].filter(([name]) => name !== 'database-url'))
    });
}

function toOptionValues(argv: readonly string[]): OptionValuesRead {
    const values = new Map<string, string>();
    const issues: RoomSendCellOptionIssue[] = [];
    argv.forEach((argument, index) => {
        const token = ONE_TOKEN_OPTION.exec(argument);
        if (token === null) {
            issues.push({
                code: 'malformed-argument',
                message: `argument ${index + 1} is not one --name=value token`
            });
            return;
        }
        const [, name, value] = token;
        if (!OPTION_NAMES.includes(name)) {
            issues.push({
                code: 'unknown-option',
                message: `argument ${index + 1} names no option of this command: it takes ${OPTION_LIST}`
            });
        }
        else if (values.has(name)) {
            issues.push({ code: 'repeated-option', message: `--${name} is given more than once` });
        }
        else {
            values.set(name, value);
        }
    });
    return { values, issues };
}

/**
 * A flag that does not decode is an issue of its own, and the shape without its ordering is then checked with the
 * reference value in its place. An ordering that is absent or unknown leaves no shape, and its other fields are
 * checked all the same.
 */
function decodeShape(values: ReadonlyMap<string, string>): ShapeDecoded {
    const ordering = decodeOrdering(values.get('ordering'));
    const purpose = decodePurpose(values.get('purpose'));
    const sessions = decodeNumber(values, 'sessions', ROOM_SEND_REFERENCE_SHAPE.sessions);
    const publishers = decodeNumber(values, 'publishers', ROOM_SEND_REFERENCE_SHAPE.publishers);
    const sendsPerSecond = decodeNumber(values, 'sends-per-second', ROOM_SEND_REFERENCE_SHAPE.sendsPerSecond);
    const durationS = decodeNumber(values, 'duration-s', ROOM_SEND_REFERENCE_SHAPE.durationS);
    const delayMs = decodeNumber(values, 'delay-ms', ROOM_SEND_REFERENCE_SHAPE.delayMs);
    const senderRecovery = decodeSenderRecovery(values.get('sender-recovery'));
    const silentRecipients = decodeNumber(values, 'silent-recipients', ROOM_SEND_REFERENCE_SHAPE.silentRecipients);
    const applicationPool = decodeNumber(
        values,
        'application-pool',
        ROOM_SEND_REFERENCE_SHAPE.applicationPoolMaxConnections
    );
    const shapeWithoutOrdering: RoomSendShapeWithoutOrdering = {
        purpose: purpose.value,
        sessions: sessions.value,
        publishers: publishers.value,
        sendsPerSecond: sendsPerSecond.value,
        durationS: durationS.value,
        delayMs: delayMs.value,
        senderRecovery: senderRecovery.value,
        silentRecipients: silentRecipients.value,
        applicationPoolMaxConnections: applicationPool.value
    };
    return {
        shape: ordering.value === undefined ? undefined : { ordering: ordering.value, ...shapeWithoutOrdering },
        issues: [
            ...ordering.issues,
            ...purpose.issues,
            ...sessions.issues,
            ...publishers.issues,
            ...sendsPerSecond.issues,
            ...durationS.issues,
            ...delayMs.issues,
            ...senderRecovery.issues,
            ...silentRecipients.issues,
            ...applicationPool.issues,
            ...validateRoomSendShapeWithoutOrdering(shapeWithoutOrdering)
        ]
    };
}

function decodeOrdering(text: string | undefined): OrderingDecoded {
    if (text === undefined) {
        return { value: undefined, issues: [{ code: 'missing-option', message: '--ordering is required' }] };
    }
    const value = ROOM_SEND_ORDERINGS.find((ordering) => ordering === text);
    return {
        value,
        issues: value === undefined
            ? [{ code: 'invalid-ordering', message: '--ordering must be ordering-key or unordered' }]
            : []
    };
}

function decodePurpose(text: string | undefined): PurposeDecoded {
    const referenceValue = ROOM_SEND_REFERENCE_SHAPE.purpose;
    if (text === undefined) {
        return { value: referenceValue, issues: [] };
    }
    const value = ROOM_SEND_PURPOSES.find((purpose) => purpose === text);
    return value === undefined
        ? {
            value: referenceValue,
            issues: [{ code: 'invalid-purpose', message: '--purpose must be notification or command' }]
        }
        : { value, issues: [] };
}

function decodeNumber(values: ReadonlyMap<string, string>, name: string, referenceValue: number): NumberDecoded {
    const text = values.get(name);
    if (text === undefined) {
        return { value: referenceValue, issues: [] };
    }
    return DECIMAL_NUMBER.test(text)
        ? { value: Number(text), issues: [] }
        : {
            value: referenceValue,
            issues: [{ code: 'invalid-number', message: `--${name} must be a number written in digits` }]
        };
}

function decodeSenderRecovery(text: string | undefined): SenderRecoveryDecoded {
    const referenceValue = ROOM_SEND_REFERENCE_SHAPE.senderRecovery;
    if (text === undefined) {
        return { value: referenceValue, issues: [] };
    }
    const value = ROOM_SEND_SENDER_RECOVERIES.find((senderRecovery) => senderRecovery === text);
    return value === undefined
        ? {
            value: referenceValue,
            issues: [{ code: 'invalid-sender-recovery', message: '--sender-recovery must be none or client-stand-in' }]
        }
        : { value, issues: [] };
}

/** VARIANT ONLY: the receipt end the run measures. */
function decodeReceiptEnd(
    text: string | undefined
): { readonly value: RoomSendReceiptEnd; readonly issues: readonly RoomSendCellOptionIssue[]; } {
    const value = text === undefined ? 'direct' : ROOM_SEND_RECEIPT_ENDS.find((receiptEnd) => receiptEnd === text);
    return value === undefined
        ? {
            value: 'direct',
            issues: [{
                code: 'invalid-receipt-end',
                message: '--receipt-end must be direct, direct-with-app-inbox-readers or app-inbox'
            }]
        }
        : { value, issues: [] };
}

function validateTextOptions(values: ReadonlyMap<string, string>): readonly RoomSendCellOptionIssue[] {
    const issues: RoomSendCellOptionIssue[] = [];
    if (!values.has('database-url')) {
        issues.push({ code: 'missing-option', message: '--database-url is required' });
    }
    for (const name of ['database-url', 'out']) {
        if (values.get(name) === '') {
            issues.push({ code: 'empty-option', message: `--${name} must not be empty` });
        }
    }
    const databaseUrl = values.get('database-url');
    if (databaseUrl !== undefined && databaseUrl !== '') {
        issues.push(...validateDatabaseUrl(databaseUrl));
    }
    return issues;
}

/** A text that is no PostgreSQL URL has that one issue: what it fails to encode is read only of a URL. */
function validateDatabaseUrl(databaseUrl: string): readonly RoomSendCellOptionIssue[] {
    if (!isPostgresUrl(databaseUrl)) {
        return [{ code: 'invalid-database-url', message: '--database-url must be a postgres:// or postgresql:// URL' }];
    }
    return UNENCODED_URL_CHARACTER.test(databaseUrl)
        ? [{
            code: 'invalid-database-url',
            message: '--database-url must hold no whitespace, quote, backtick or angle bracket: percent-encode each'
        }]
        : [];
}

/**
 * A text the database lifecycle can parse. One it cannot would be thrown back by the URL parser with the text in the
 * error, and the text may hold a password.
 */
function isPostgresUrl(text: string): boolean {
    return URL.canParse(text) && DATABASE_URL_PROTOCOLS.includes(new URL(text).protocol);
}
