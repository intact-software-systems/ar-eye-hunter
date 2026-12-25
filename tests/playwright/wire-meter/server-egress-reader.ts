import type { AuthSession } from '../../../packages/shared/api/api-config.ts';
import type { RallarGroupFormationMetrics } from '../../../packages/shared/rtc/group-formation-metrics.ts';
import type { WireMeterApi } from './wire-meter-services.ts';

type EgressBytes = RallarGroupFormationMetrics['wsEgressBytesByTopicId'];

/** Reads an API's egress counter where the API listens, so the reads are no part of what the proxy counts. */
export class ServerEgressReader {
    readonly #baseUrl: string;
    readonly #session: Pick<AuthSession, 'accessToken' | 'clientId'>;

    private constructor(baseUrl: string, session: Pick<AuthSession, 'accessToken' | 'clientId'>) {
        this.#baseUrl = baseUrl;
        this.#session = session;
    }

    static async open({ listenPort }: WireMeterApi): Promise<ServerEgressReader> {
        const baseUrl = `http://localhost:${listenPort}`;
        const response = await fetch(`${baseUrl}/api/auth/login/requests/wire-meter-${crypto.randomUUID()}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'admin' })
        });
        return new ServerEgressReader(baseUrl, await readJson(response));
    }

    async readBytesByTopicId(): Promise<EgressBytes> {
        const response = await fetch(`${this.#baseUrl}/api/admin/operations/realtime`, {
            headers: { Authorization: `Bearer ${this.#session.accessToken}`, 'x-client-id': this.#session.clientId }
        });
        const realtime = await readJson<{ groupFormation: { metrics: RallarGroupFormationMetrics; }; }>(response);
        return realtime.groupFormation.metrics.wsEgressBytesByTopicId;
    }
}

export function computeEgressGrowth(before: EgressBytes, after: EgressBytes): EgressBytes {
    return Object.fromEntries(
        Object.entries(after)
            .map(([topicId, byteLength]) => [topicId, byteLength - (before[topicId] ?? 0)] as const)
            .filter(([, growth]) => growth > 0)
    );
}

async function readJson<T>(response: Response): Promise<T> {
    if (!response.ok) {
        throw new Error(`The API answered ${response.status} to ${new URL(response.url).pathname}.`);
    }
    return await response.json() as T;
}
