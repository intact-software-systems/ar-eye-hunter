import type { BrowserContext } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { MIN_COMPRESSED_FRAME_CHARACTERS } from '../../../apps/api-v1/src/runtime/to-compressing-server-socket.ts';
import { BrowserWireRecorder } from '../../../packages/shared-test/wire-meter/browser-wire-recorder.ts';
import { computeWireFigures } from '../../../packages/shared-test/wire-meter/compute-wire-figures.ts';
import type { WireMember } from '../../../packages/shared-test/wire-meter/wire-window.ts';
import type { MeteredConnections, MeteredContext } from './metered-connections.ts';
import { computeEgressGrowth, ServerEgressReader } from './server-egress-reader.ts';
import { WIRE_FIGURES_DIRECTORY, type WireMeterApi } from './wire-meter-services.ts';

/** When a window was open. */
export interface WindowSpan {
    readonly fromMs: number;
    readonly toMs: number;
}

export interface WireWindowInput {
    readonly workload: string;
    readonly windowMs: number;
    readonly pacingTopicId: string | null;
}

interface MeteredMember extends MeteredContext {
    readonly recorder: BrowserWireRecorder;
}

/** Measures one API's traffic with the pages of the contexts it opened, and nothing else, connected to it. */
export class WireMeter {
    readonly #apiHost: string;
    readonly #connections: MeteredConnections;
    readonly #serverEgress: ServerEgressReader;
    readonly #members: MeteredMember[] = [];

    private constructor(api: WireMeterApi, connections: MeteredConnections, serverEgress: ServerEgressReader) {
        this.#apiHost = `localhost:${api.advertisedPort}`;
        this.#connections = connections;
        this.#serverEgress = serverEgress;
    }

    /** Closes the connections with itself. */
    static async open(api: WireMeterApi, connections: MeteredConnections): Promise<WireMeter> {
        return new WireMeter(api, connections, await ServerEgressReader.open(api));
    }

    async openMemberContext(role: string): Promise<BrowserContext> {
        const metered = await this.#connections.openContext();
        const recorder = new BrowserWireRecorder({ context: metered.context, role, apiHost: this.#apiHost });
        this.#members.push({ ...metered, recorder });
        return metered.context;
    }

    /** Measures the next `windowMs` and writes the figures. The recorded frames are not kept. */
    async writeWindow({ workload, windowMs, pacingTopicId }: WireWindowInput): Promise<WindowSpan> {
        const bytesBefore = await this.#serverEgress.readBytesByTopicId();
        const fromMs = Date.now();
        await new Promise((resolve) => setTimeout(resolve, windowMs));
        const toMs = Date.now();
        const bytesAfter = await this.#serverEgress.readBytesByTopicId();
        const compression = process.env.RALLAR_WS_COMPRESSION ?? 'server-default';
        const run = Number(process.env.WIRE_METER_RUN ?? '1');
        const figures = await computeWireFigures({
            workload,
            compression,
            run,
            windowMs: toMs - fromMs,
            serverBytesByTopicId: computeEgressGrowth(bytesBefore, bytesAfter),
            serverCompressesFromCharacters: MIN_COMPRESSED_FRAME_CHARACTERS,
            pacingTopicId,
            members: await Promise.all(this.#members.map((member) => readMember(member, { fromMs, toMs })))
        });
        await mkdir(WIRE_FIGURES_DIRECTORY, { recursive: true });
        await writeFile(
            path.join(WIRE_FIGURES_DIRECTORY, `${workload}-${compression}-${run}.json`),
            JSON.stringify(figures, null, 2)
        );
        return { fromMs, toMs };
    }

    async close(): Promise<void> {
        await this.#connections.close();
    }
}

async function readMember({ recorder, computeConnectionBytes }: MeteredMember, span: WindowSpan): Promise<WireMember> {
    const { fromMs, toMs } = span;
    const { target, earlierFrames, frames } = recorder.resolveSteadyConnection(fromMs, toMs)
        .fold(failWindow, (connection) => connection);
    return {
        role: recorder.role,
        earlierFrames,
        frames,
        exchanges: await recorder.readExchanges(fromMs, toMs),
        ...computeConnectionBytes({ target, ...span }).fold(failWindow, (connectionBytes) => connectionBytes)
    };
}

function failWindow(reason: string): never {
    throw new Error(`The window is not steady: ${reason}`);
}
