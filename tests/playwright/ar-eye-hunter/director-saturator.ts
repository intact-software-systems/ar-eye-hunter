import type { Page } from '@playwright/test';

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

// Runs in the page: the init script carries its source, so it may use only its argument and the page's globals.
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
        if (
            typeof data === 'string' && data.includes(config.heartbeatTypePrefix) &&
            toCopy(data, Date.now()) !== undefined
        ) {
            template = { socket: this, text: data };
        }
        return nativeSend.call(this, data);
    };

    function toCopy(text: string, nowEpochMs: number): string | undefined {
        const frame = JSON.parse(text);
        const visit = (value: unknown, depth: number): boolean => {
            if (depth > 12 || typeof value !== 'object' || value === null) {
                return false;
            }
            const message = value as {
                id?: { msgId?: unknown; ts?: number; };
                payload?: { typeId?: unknown; };
                constraints?: { expiresAtMs?: number; };
                proof?: unknown;
            };
            const typeId = message.payload?.typeId;
            if (
                typeof typeId === 'string' && typeId.startsWith(config.heartbeatTypePrefix) &&
                typeof message.id?.msgId === 'string'
            ) {
                const sentAtEpochMs = message.id.ts ?? nowEpochMs;
                message.id = { ...message.id, msgId: crypto.randomUUID(), ts: nowEpochMs };
                message.payload = { ...message.payload, typeId: config.typeId };
                if (message.constraints?.expiresAtMs !== undefined) {
                    message.constraints = {
                        ...message.constraints,
                        expiresAtMs: message.constraints.expiresAtMs + nowEpochMs - sentAtEpochMs
                    };
                }
                delete message.proof;
                return true;
            }
            return Object.values(value).some((child) => visit(child, depth + 1));
        };
        return visit(frame, 0) ? JSON.stringify(frame) : undefined;
    }

    function start(): void {
        const startedAtEpochMs = Date.now();
        timer = setInterval(() => {
            const due = Math.floor((Date.now() - startedAtEpochMs) * config.sendsPerSecond / 1_000);
            while (template !== undefined && template.socket.readyState === WebSocket.OPEN && state.sent < due) {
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
export function prepareDirectorSaturator(page: Page, topicId: string, sendsPerSecond: number) {
    const config: SaturatorConfig = {
        heartbeatTypePrefix: `${topicId}.heartbeat`,
        typeId: `${topicId}.saturator.v1`,
        sendsPerSecond
    };
    const installed = page.addInitScript({
        content: `(${installDirectorSaturator.toString()})(${JSON.stringify(config)});`
    });
    return {
        start: async (): Promise<void> => {
            await installed;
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
