import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';

import {
    measureBrowserClaim,
    parseBrowserClaims
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/browser-claim-event.ts';
import { retryModeForAgent } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';
import type { ALInboundAdmittedDelivery } from '../../../../packages/shared/alm/inbound/al-inbound-admitted-delivery.ts';
import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../packages/shared/api/api-json-value.ts';
import { decodeRtcSignalingEnvelope } from '../../../../packages/shared/webrtc/decode-rtc-signaling-message.ts';

import type { HeadlessWorkerConfig } from '../../src/headless-worker/headless-worker-config.ts';
import { readRetryReplayMode } from './create-browser-claim-probe.ts';
import { delayGroupReads, readLocalFleetStorage } from './delay-group-reads.ts';
import { observeBrowserSockets } from './observe-browser-sockets.ts';
import { isRtcDispatch } from './observe-rtc-dispatch.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';

export type AnswerDelayMode = 'neither' | 'server' | 'browser' | 'both';

function answerDelays(mode: AnswerDelayMode) {
    return {
        server: mode === 'both' || mode === 'server' ? 18000 : 0,
        browser: mode === 'both' || mode === 'browser' ? 14000 : 0
    };
}

export function readAnswerDelayMode(): AnswerDelayMode | undefined {
    const mode = process.env.RALLAR_BLACK_BOX_ANSWER_DELAY;
    if (mode === undefined) {
        return;
    }
    if (
        (mode !== 'neither' && mode !== 'server' && mode !== 'browser' && mode !== 'both') ||
        process.env.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control' ||
        process.env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY !== undefined ||
        process.env.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined
    ) {
        throw new Error('Answer delay requires a single treatment under dispatch-control');
    }
    return mode;
}

function writeEvidence(storage: string, name: string, record: Record<string, string | number>): void {
    writeFileSync(join(storage, 'answer-' + name + '.json'), JSON.stringify(record), { flag: 'wx', mode: 0o600 });
}

// Install outside dispatch timing so that the injected wait cannot inflate measured work.
export function delayFirstAnswer(
    worker: Pick<ALInboundAdmittedDelivery, 'deliver'>,
    storage: string,
    mode: AnswerDelayMode
): void {
    const deliver = worker.deliver;
    const requestedMs = answerDelays(mode).server;
    let armed = true;
    worker.deliver = async function (effect, observed, claim) {
        if (
            armed && isRtcDispatch(effect, observed) &&
            decodeRtcSignalingEnvelope(observed.msg).right?.signalType === 'Answer'
        ) {
            armed = false;
            const { effectId } = effect;
            writeEvidence(storage, 'target', { effectId });
            const start = performance.now();
            if (requestedMs) {
                await new Promise((resolve) => setTimeout(resolve, requestedMs));
            }
            const heldMs = requestedMs ? performance.now() - start : 0;
            writeEvidence(storage, 'server', { effectId, requestedMs, heldMs });
        }
        return deliver.call(this, effect, observed, claim);
    };
}

interface AnswerBindings {
    delay(effectId: string): number | null;
    held(effectId: string, heldMs: number): void;
}

export async function installBrowserDelays(page: Page, config: HeadlessWorkerConfig, agentId: string): Promise<void> {
    if (readLivenessCapture(process.env)) {
        readLocalFleetStorage(config);
        await page.addInitScript(observeBrowserSockets, new URL(config.apiBaseUrl).host);
    }
    const retry = readRetryReplayMode(process.env);
    if (retry) {
        readLocalFleetStorage(config);
        await page.addInitScript((mode) => {
            Object.defineProperty(window, '__retryMode', { value: mode });
        }, retryModeForAgent(retry, agentId));
        return;
    }
    const mode = readAnswerDelayMode();
    if (mode) {
        const bindings = createAnswerBindings(readLocalFleetStorage(config), agentId, mode);
        await page.exposeFunction('__answerDelay', bindings.delay);
        await page.exposeFunction('__answerHeld', bindings.held);
    }
    else if (process.env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY === '1') {
        await delayGroupReads(page, config, agentId);
    }
}

export function createAnswerBindings(storage: string, agentId: string, mode: AnswerDelayMode): AnswerBindings {
    const marker = join(storage, 'answer-target.json');
    const requestedMs = answerDelays(mode).browser;
    let selected: string | undefined;
    return {
        delay(effectId: string): number | null {
            if (
                selected !== undefined || typeof effectId !== 'string' || !effectId || !existsSync(marker) ||
                readFileSync(marker, 'utf8') !== JSON.stringify({ effectId })
            ) {
                return null;
            }
            selected = effectId;
            return requestedMs;
        },
        held(effectId: string, heldMs: number): void {
            if (selected === undefined || selected !== effectId || !Number.isFinite(heldMs) || heldMs < 0) {
                throw new Error('Invalid browser answer delay observation');
            }
            writeEvidence(storage, 'browser', { agentId, effectId, requestedMs, heldMs });
        }
    };
}

function matchesHold(row: ApiJsonObject, expected: number): boolean {
    const { requestedMs, heldMs } = row;
    return requestedMs === expected && typeof heldMs === 'number' &&
        (expected === 0 ? heldMs === 0 : heldMs >= expected - 2 && heldMs <= expected + 1000);
}

export async function verifyAnswerDelay(storage: string, mode: AnswerDelayMode, agentId: string): Promise<void> {
    async function read(name: string): Promise<ApiJsonObject> {
        const value: ApiJsonValue = JSON.parse(await readFile(join(storage, 'answer-' + name + '.json'), 'utf8'));
        if (!isApiJsonObject(value)) {
            throw new Error('Invalid answer delay evidence');
        }
        return value;
    }
    const { effectId } = await read('target');
    const server = await read('server');
    const browser = await read('browser');
    const expected = answerDelays(mode);
    if (
        typeof effectId !== 'string' || server.effectId !== effectId || browser.effectId !== effectId ||
        browser.agentId !== agentId || !/^controller-\d+$/.test(agentId) ||
        !matchesHold(server, expected.server) || !matchesHold(browser, expected.browser)
    ) {
        throw new Error('Answer exposure does not match expected target or treatment');
    }
    const journal = await readFile(join(storage, 'browser-claims-' + agentId + '.jsonl'), 'utf8');
    const events = parseBrowserClaims(journal)?.get(effectId);
    const claim = events && measureBrowserClaim(events, false);
    // Only a terminal event carries the selector totals, including a pending snapshot at teardown.
    if (!claim?.selector || claim.firstSelectorDelayAtEpochMs === null) {
        throw new Error('Incomplete selector exposure on the targeted answer');
    }
}
