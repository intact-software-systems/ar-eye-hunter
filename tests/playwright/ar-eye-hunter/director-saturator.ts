import type { Page } from '@playwright/test';

import { bundlePageFrameScript } from '../bundle-page-frame-script.ts';
import { toFrameText } from '../page-frame.ts';
import { isJsonObject, type JsonObject, type JsonValue } from './director-frame-capture.ts';

/** What the saturator sent from the director's page between its start and its stop. */
export interface DirectorSaturatorReport {
    readonly sendsPerSecond: number;
    readonly typeId: string;
    readonly sent: number;
    /** When the first copy went out; undefined when the page sent no heartbeat on WS to copy. */
    readonly firstSentAtEpochMs: number | undefined;
}

interface SaturatorConfig {
    /** The heartbeat's type id up to its version suffix. */
    readonly heartbeatTypePrefix: string;
    readonly typeId: string;
    readonly sendsPerSecond: number;
}

interface SaturatorState {
    sent: number;
    firstSentAtEpochMs: number | undefined;
    start: () => void;
    stop: () => void;
}

type SaturatorWindow = Window & { __directorSaturator?: SaturatorState; };

// Runs in the page: the init script carries its source, so it may use only its argument, the page's globals,
// `isJsonObject` and `toFrameText`, which the init script defines beside it.
/**
 * Keeps the last director heartbeat the app wrote on a WebSocket, and once started, writes copies of it on that
 * socket at the configured rate: each a new best-effort room message of the saturator's own type on the director's
 * topic, from the director's own session. A copy drops the publisher's signature, which covers the fields it changes;
 * the server admits an unsigned room message, and the receivers' apps ignore a type they do not know.
 */
function installDirectorSaturator(config: SaturatorConfig): void {
    const nativeSend = WebSocket.prototype.send;
    let template: { socket: WebSocket; text: string; } | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const state: SaturatorState = { sent: 0, firstSentAtEpochMs: undefined, start, stop };
    Object.assign(window, { __directorSaturator: state });
    WebSocket.prototype.send = function (this: WebSocket, data: Parameters<WebSocket['send']>[0]) {
        const text = toFrameText(data);
        if (text?.includes(config.heartbeatTypePrefix) && toCopy(text, Date.now()) !== undefined) {
            template = { socket: this, text };
        }
        return nativeSend.call(this, data);
    };

    function toCopy(text: string, nowEpochMs: number): string | undefined {
        let frame: JsonValue;
        try {
            frame = JSON.parse(text);
        }
        catch {
            return undefined;
        }
        const copied = toCopiedValue(frame, 0, nowEpochMs);
        return copied === undefined ? undefined : JSON.stringify(copied);
    }

    /** The value with its first heartbeat replaced by a saturator copy, or undefined when it holds none. */
    function toCopiedValue(value: JsonValue, depth: number, nowEpochMs: number): JsonValue | undefined {
        if (depth > 12) {
            return undefined;
        }
        if (isJsonObject(value)) {
            const message = toSaturatorMessage(value, nowEpochMs);
            if (message !== undefined) {
                return message;
            }
            for (const [key, child] of Object.entries(value)) {
                const copied = toCopiedValue(child, depth + 1, nowEpochMs);
                if (copied !== undefined) {
                    return { ...value, [key]: copied };
                }
            }
            return undefined;
        }
        if (Array.isArray(value)) {
            const children: readonly JsonValue[] = value;
            for (const [index, child] of children.entries()) {
                const copied = toCopiedValue(child, depth + 1, nowEpochMs);
                if (copied !== undefined) {
                    return children.map((other, at) => at === index ? copied : other);
                }
            }
        }
        return undefined;
    }

    function toSaturatorMessage(message: JsonObject, nowEpochMs: number): JsonObject | undefined {
        const id = message['id'];
        const payload = message['payload'];
        if (!isJsonObject(id) || !isJsonObject(payload) || typeof id['msgId'] !== 'string') {
            return undefined;
        }
        const typeId = payload['typeId'];
        if (typeof typeId !== 'string' || !typeId.startsWith(config.heartbeatTypePrefix)) {
            return undefined;
        }
        const sentAt = id['ts'];
        const constraints = message['constraints'];
        const expiresAt = isJsonObject(constraints) ? constraints['expiresAtMs'] : undefined;
        const unsigned = Object.fromEntries(Object.entries(message).filter(([key]) => key !== 'proof'));
        return {
            ...unsigned,
            id: { ...id, msgId: crypto.randomUUID(), ts: nowEpochMs },
            payload: { ...payload, typeId: config.typeId },
            ...(isJsonObject(constraints) && typeof expiresAt === 'number' && typeof sentAt === 'number'
                ? { constraints: { ...constraints, expiresAtMs: expiresAt + nowEpochMs - sentAt } }
                : {})
        };
    }

    /** Paces from the first heartbeat the page sends after the start, so a wait for it leaves no debt to burst. */
    function start(): void {
        let pacedFromEpochMs: number | undefined;
        timer = setInterval(() => {
            if (template === undefined || template.socket.readyState !== WebSocket.OPEN) {
                return;
            }
            pacedFromEpochMs ??= Date.now();
            const due = Math.floor((Date.now() - pacedFromEpochMs) * config.sendsPerSecond / 1_000) + 1;
            while (state.sent < due) {
                const now = Date.now();
                const copy = toCopy(template.text, now);
                if (copy === undefined) {
                    return;
                }
                nativeSend.call(template.socket, copy);
                state.firstSentAtEpochMs ??= now;
                state.sent += 1;
            }
        }, 10);
    }

    function stop(): void {
        clearInterval(timer);
    }
}

/**
 * Prepares the director's page to saturate its own WS send buckets, from before the app's code runs. The returned
 * `start` and `stop` bound the saturation to the measurement window; `stop` reads what was sent.
 */
export async function prepareDirectorSaturator(page: Page, topicId: string, sendsPerSecond: number) {
    const config: SaturatorConfig = {
        heartbeatTypePrefix: `${topicId}.heartbeat`,
        typeId: `${topicId}.saturator.v1`,
        sendsPerSecond
    };
    await page.addInitScript({
        content: [
            await bundlePageFrameScript(),
            isJsonObject.toString(),
            `(${installDirectorSaturator.toString()})(${JSON.stringify(config)});`
        ].join(';\n')
    });
    return {
        start: async (): Promise<void> => {
            await page.evaluate(() => (window as SaturatorWindow).__directorSaturator?.start());
        },
        stop: async (): Promise<DirectorSaturatorReport> => {
            const read = await page.evaluate(() => {
                const state = (window as SaturatorWindow).__directorSaturator;
                state?.stop();
                return state === undefined
                    ? undefined
                    : { sent: state.sent, firstSentAtEpochMs: state.firstSentAtEpochMs };
            });
            if (read === undefined) {
                throw new Error('The director page holds no saturator; its init script did not run.');
            }
            return { sendsPerSecond, typeId: config.typeId, ...read };
        }
    };
}
