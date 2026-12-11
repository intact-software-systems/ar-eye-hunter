import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    validateWsQueueBoxServerCapacityLimits,
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits,
    type WsQueueBoxServerCapacityRate
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

type Issues = readonly RallarValidationIssue[];

/** Each figure of each section of the limits, and its shape: a rate `{ perSecond, burst }` or a number. */
type WsCapacityFigureShapes = {
    readonly [Section in keyof WsQueueBoxServerCapacityLimits]: {
        readonly [Figure in keyof WsQueueBoxServerCapacityLimits[Section]]:
            WsQueueBoxServerCapacityLimits[Section][Figure] extends WsQueueBoxServerCapacityRate ? 'rate' : 'number';
    };
};

/** The one table of the figure keys: the type requires every figure of the contract, with its shape. */
const FIGURE_SHAPES: WsCapacityFigureShapes = {
    connection: {
        frameRate: 'rate',
        frameBytes: 'rate',
        framesInFlight: 'number',
        bytesInFlight: 'number',
        refusalNackRate: 'rate'
    },
    sender: {
        idCharacters: 'number',
        dataHorizonMs: 'number',
        signalHorizonMs: 'number',
        sendRate: 'rate',
        sendBytes: 'rate',
        streamSendRate: 'rate',
        streamSendBytes: 'rate',
        streams: 'number',
        trackSendRate: 'rate',
        liveMessages: 'number',
        liveBytes: 'number',
        tracks: 'number'
    }
};
const RATE_KEYS: ReadonlySet<string> = new Set(['perSecond', 'burst']);

/**
 * The configured WS server capacity figures: a sparse object over the limits contract, exact keys at both levels and a
 * rate always whole, merged over the ruled defaults and then judged by the limits' own validator. Each issue's path is
 * the figure's, as the validator names it.
 */
export function decodeApiV1WsCapacityLimits(value: unknown): Either<Issues, WsQueueBoxServerCapacityLimits> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft([issue('$', 'invalid-record', 'WS capacity limits must be an object.')]);
    }
    const shapeIssues: Issues = [
        ...toUnknownKeyIssues(value, new Set(Object.keys(FIGURE_SHAPES)), ''),
        ...validateSection(value.connection, 'connection'),
        ...validateSection(value.sender, 'sender')
    ];
    if (shapeIssues.length > 0) {
        return Either.ofLeft(shapeIssues);
    }
    const limits = toMergedLimits(value);
    const figureIssues = validateWsQueueBoxServerCapacityLimits(limits)
        .map(({ figure, code, message }) => issue(figure, code, message));
    return figureIssues.length > 0 ? Either.ofLeft(figureIssues) : Either.ofRight(limits);
}

/** Each figure the value names, over the ruled default of each it leaves out. */
function toMergedLimits(value: ApiJsonObject): WsQueueBoxServerCapacityLimits {
    const { connection, sender } = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
    const configuredConnection = isApiJsonObject(value.connection) ? value.connection : {};
    const configuredSender = isApiJsonObject(value.sender) ? value.sender : {};
    return {
        connection: {
            frameRate: toRate(configuredConnection.frameRate, connection.frameRate),
            frameBytes: toRate(configuredConnection.frameBytes, connection.frameBytes),
            framesInFlight: toNumber(configuredConnection.framesInFlight, connection.framesInFlight),
            bytesInFlight: toNumber(configuredConnection.bytesInFlight, connection.bytesInFlight),
            refusalNackRate: toRate(configuredConnection.refusalNackRate, connection.refusalNackRate)
        },
        sender: {
            idCharacters: toNumber(configuredSender.idCharacters, sender.idCharacters),
            dataHorizonMs: toNumber(configuredSender.dataHorizonMs, sender.dataHorizonMs),
            signalHorizonMs: toNumber(configuredSender.signalHorizonMs, sender.signalHorizonMs),
            sendRate: toRate(configuredSender.sendRate, sender.sendRate),
            sendBytes: toRate(configuredSender.sendBytes, sender.sendBytes),
            streamSendRate: toRate(configuredSender.streamSendRate, sender.streamSendRate),
            streamSendBytes: toRate(configuredSender.streamSendBytes, sender.streamSendBytes),
            streams: toNumber(configuredSender.streams, sender.streams),
            trackSendRate: toRate(configuredSender.trackSendRate, sender.trackSendRate),
            liveMessages: toNumber(configuredSender.liveMessages, sender.liveMessages),
            liveBytes: toNumber(configuredSender.liveBytes, sender.liveBytes),
            tracks: toNumber(configuredSender.tracks, sender.tracks)
        }
    };
}

function toRate(value: ApiJsonValue | undefined, fallback: WsQueueBoxServerCapacityRate): WsQueueBoxServerCapacityRate {
    return isApiJsonObject(value) && typeof value.perSecond === 'number' && typeof value.burst === 'number'
        ? { perSecond: value.perSecond, burst: value.burst }
        : fallback;
}

function toNumber(value: ApiJsonValue | undefined, fallback: number): number {
    return typeof value === 'number' ? value : fallback;
}

function validateSection(value: ApiJsonValue | undefined, section: keyof WsQueueBoxServerCapacityLimits): Issues {
    if (value === undefined) {
        return [];
    }
    if (!isApiJsonObject(value)) {
        return [issue(section, 'invalid-record', `${section} must be an object.`)];
    }
    const shapes: Readonly<Record<string, 'rate' | 'number'>> = FIGURE_SHAPES[section];
    return [
        ...toUnknownKeyIssues(value, new Set(Object.keys(shapes)), `${section}.`),
        ...Object.entries(value).flatMap(([key, figure]) =>
            shapes[key] === 'rate'
                ? validateRate(figure, `${section}.${key}`)
                : shapes[key] === 'number' && typeof figure !== 'number'
                ? [issue(`${section}.${key}`, 'invalid-number', `${section}.${key} must be a number.`)]
                : []
        )
    ];
}

function validateRate(value: ApiJsonValue, path: string): Issues {
    if (!isApiJsonObject(value)) {
        return [issue(path, 'invalid-rate', `${path} must be an object of perSecond and burst.`)];
    }
    const missing = [...RATE_KEYS].filter((key) => !(key in value));
    const notNumbers = [...RATE_KEYS].filter((key) => key in value && typeof value[key] !== 'number');
    return [
        ...toUnknownKeyIssues(value, RATE_KEYS, `${path}.`),
        ...missing.map((key) => issue(`${path}.${key}`, 'invalid-rate', `${path} names no ${key}; a rate is whole.`)),
        ...notNumbers.map((key) => issue(`${path}.${key}`, 'invalid-number', `${path}.${key} must be a number.`))
    ];
}

function toUnknownKeyIssues(value: ApiJsonObject, keys: ReadonlySet<string>, prefix: string): Issues {
    return Object.keys(value).filter((key) => !keys.has(key))
        .map((key) => issue(`${prefix}${key}`, 'unknown-key', `${prefix}${key} is not a WS capacity figure.`));
}

function issue(path: string, code: string, message: string): RallarValidationIssue {
    return { path, code, message };
}
