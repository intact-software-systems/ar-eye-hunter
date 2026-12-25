import type { Browser, BrowserContext } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BrowserWireRecorder } from '../../../packages/shared-test/wire-meter/browser-wire-recorder.ts';
import { computeWireFigures } from '../../../packages/shared-test/wire-meter/compute-wire-figures.ts';
import { WireByteProxy } from '../../../packages/shared-test/wire-meter/wire-byte-proxy.ts';
import type { WireMember } from '../../../packages/shared-test/wire-meter/wire-window.ts';
import { computeEgressGrowth, ServerEgressReader } from './server-egress-reader.ts';
import { WIRE_FIGURES_DIRECTORY, type WireMeterApi } from './wire-meter-services.ts';

/** Measures one API's traffic with the pages of the contexts it opened, and nothing else, connected to it. */
export class WireMeter {
    readonly #api: WireMeterApi;
    readonly #proxy: WireByteProxy;
    readonly #serverEgress: ServerEgressReader;
    readonly #recorders: BrowserWireRecorder[] = [];
    readonly #contexts: BrowserContext[] = [];

    private constructor(api: WireMeterApi, proxy: WireByteProxy, serverEgress: ServerEgressReader) {
        this.#api = api;
        this.#proxy = proxy;
        this.#serverEgress = serverEgress;
    }

    static async open(api: WireMeterApi): Promise<WireMeter> {
        const serverEgress = await ServerEgressReader.open(api);
        const proxy = await WireByteProxy.open({ listenPort: api.advertisedPort, upstreamPort: api.listenPort });
        return new WireMeter(api, proxy, serverEgress);
    }

    async openMemberContext(browser: Browser, role: string): Promise<BrowserContext> {
        const context = await browser.newContext();
        this.#contexts.push(context);
        this.#recorders.push(
            new BrowserWireRecorder({ context, role, apiHost: `localhost:${this.#api.advertisedPort}` })
        );
        return context;
    }

    /** Measures the next `windowMs` and writes the figures. The recorded frames are not kept. */
    async writeWindow(workload: string, windowMs: number): Promise<void> {
        const socketCount = this.#countSockets();
        const bytesBefore = await this.#serverEgress.readBytesByTopicId();
        const fromMs = Date.now();
        await new Promise((resolve) => setTimeout(resolve, windowMs));
        const toMs = Date.now();
        const bytesAfter = await this.#serverEgress.readBytesByTopicId();
        if (this.#countSockets() !== socketCount) {
            throw new Error(`${workload} is no steady window: a page reconnected while it was measured.`);
        }
        const compression = process.env.RALLAR_WS_COMPRESSION ?? 'dedicated';
        const run = Number(process.env.WIRE_METER_RUN ?? '1');
        const figures = await computeWireFigures({
            workload,
            compression,
            run,
            windowMs: toMs - fromMs,
            serverBytesByTopicId: computeEgressGrowth(bytesBefore, bytesAfter),
            members: await Promise.all(this.#recorders.map((recorder) => this.#readMember(recorder, fromMs, toMs)))
        });
        await mkdir(WIRE_FIGURES_DIRECTORY, { recursive: true });
        await writeFile(
            path.join(WIRE_FIGURES_DIRECTORY, `${workload}-${compression}-${run}.json`),
            JSON.stringify(figures, null, 2)
        );
    }

    async close(): Promise<void> {
        await Promise.all(this.#contexts.map((context) => context.close()));
        await this.#proxy.close();
    }

    #countSockets(): number {
        return this.#recorders.reduce((count, recorder) => count + recorder.getSocketTargets().length, 0);
    }

    async #readMember(recorder: BrowserWireRecorder, fromMs: number, toMs: number): Promise<WireMember> {
        const target = recorder.getSocketTargets().at(-1);
        if (target === undefined) {
            throw new Error(`${recorder.role} opened no WebSocket to the API.`);
        }
        return {
            role: recorder.role,
            ...await recorder.readRecording(fromMs, toMs),
            connectionBytes: this.#proxy.computeByteLength({ target, fromMs, toMs })
        };
    }
}
