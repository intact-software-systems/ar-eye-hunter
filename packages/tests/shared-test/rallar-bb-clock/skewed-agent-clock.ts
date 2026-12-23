import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';

/** The instant every simulated clock starts at, on the API's clock. */
export const API_STARTED_AT_EPOCH_MS = 1_800_000_000_000;
export const CLOCK_PEER_ID = 'clock-peer';
export const API_BASE_URL = 'https://api.example.test';

const API_CONFIG_BODY = {
    apiBaseUrl: API_BASE_URL,
    wsBaseUrl: 'wss://api.example.test',
    endpoints: { createWs: '/api/ws' },
    serverPeerId: 'replica-2',
    clockPeerId: CLOCK_PEER_ID,
    rtcReplacedLayoutOverlapMs: 0,
    wsTopicPolicy: {
        defaultFanout: 'outbox',
        allowImplicitUserTopics: true,
        maxPayloadBytes: 65_536,
        topics: [],
        proxyRoutes: []
    }
};

/** How one `GET /api/config` goes: a body and its status, or a request the network lost. */
export type ConfigAnswer = Readonly<{ body: string; status?: number; }> | 'network-failure';

/** How one `GET /api/time` goes: its two legs, and what the API answers when it is not the time. */
export interface TimeAnswer {
    readonly outwardMs: number;
    readonly returnMs: number;
    readonly status?: number;
    readonly serverPeerId?: string;
}

export interface SkewedAgentInput {
    /** The agent's clock less the API's. */
    readonly skewMs: number;
    /** The answer to the request of each number, counted from 0. */
    readonly toTimeAnswer: (requestIndex: number) => TimeAnswer;
    /** The answer to the config request of each number, counted from 0. */
    readonly toConfigAnswer: (requestIndex: number) => ConfigAnswer;
    /** How far the timeline moves at each reading of either of the agent's clocks; 0 when absent. */
    readonly clockReadMs?: number;
}

/**
 * One agent and the API on one simulated timeline: the API's clock is the timeline, the agent's epoch clock is
 * `skewMs` from it, and its monotonic clock runs with it. Requests and sleeps are what moves the timeline.
 */
export function createSkewedAgent(input: SkewedAgentInput) {
    let elapsedMs = 0;
    let configRequestCount = 0;
    const timeRequestedAtMs: number[] = [];
    const toElapsedMsAfterRead = (): number => {
        elapsedMs += input.clockReadMs ?? 0;
        return elapsedMs;
    };
    const fetchAnswer: typeof fetch = async (url) => {
        if (String(url).endsWith('/api/config')) {
            elapsedMs += 40;
            const config = input.toConfigAnswer(configRequestCount++);
            if (config === 'network-failure') {
                throw new TypeError('Failed to fetch');
            }
            return new Response(config.body, { status: config.status ?? 200 });
        }
        const answer = input.toTimeAnswer(timeRequestedAtMs.length);
        timeRequestedAtMs.push(elapsedMs);
        elapsedMs += answer.outwardMs;
        const body = {
            serverPeerId: answer.serverPeerId ?? CLOCK_PEER_ID,
            serverNowEpochMs: Math.floor(API_STARTED_AT_EPOCH_MS + elapsedMs),
            build: null
        };
        elapsedMs += answer.returnMs;
        return new Response(JSON.stringify(body), { status: answer.status ?? 200 });
    };
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        now: () => Math.floor(API_STARTED_AT_EPOCH_MS + toElapsedMsAfterRead() + input.skewMs),
        nowMonotonicMs: () => 1_000 + toElapsedMsAfterRead(),
        sleep: async (ms) => {
            elapsedMs += ms;
        },
        readSession: () => undefined,
        fetch: fetchAnswer
    });
    return {
        runtime,
        configure: () =>
            runtime.run({
                kind: 'configure',
                config: { runId: 'clock', agentId: 'agent', apiBaseUrl: API_BASE_URL }
            }),
        configRequestCount: () => configRequestCount,
        /** The instant of each `GET /api/time`, in milliseconds of the timeline. */
        timeRequestedAtMs: (): readonly number[] => timeRequestedAtMs,
        /** Puts the timeline at an instant of the API's clock. */
        setApiEpochMs: (epochMs: number) => {
            elapsedMs = epochMs - API_STARTED_AT_EPOCH_MS;
        }
    };
}

/** Every request answers the API's config. */
export function toSteadyConfigAnswer(): Readonly<{ body: string; }> {
    return { body: JSON.stringify(API_CONFIG_BODY) };
}

/** Every request takes the same two legs and answers the time. */
export function toSteadyTimeAnswer(outwardMs: number, returnMs: number): (requestIndex: number) => TimeAnswer {
    return () => ({ outwardMs, returnMs });
}
