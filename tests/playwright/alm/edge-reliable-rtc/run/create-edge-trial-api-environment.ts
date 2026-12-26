import { createFullStackApiProfileEnvironment } from '../../../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';

export interface EdgeTrialApiEnvironmentInput {
    /** What the API names as its own address: that of the relay in front of it when the run has one. */
    readonly advertisedBaseUrl: string;
    readonly pageOrigin: string;
    readonly listenPort: number;
    /** The room size from which the server plans a mesh and no longer a tree; its own default is 16. */
    readonly meshMinSize: number;
    readonly degreeLimit: number;
    /** How often one address may register, log in and ask for ICE servers: every page of a run has the same one. */
    readonly addressRateLimit: number;
}

/** The environment of the API that a trial runs against, whether in a process of its own or on the bench. */
export function createEdgeTrialApiEnvironment(input: EdgeTrialApiEnvironmentInput): Record<string, string> {
    const addressRateLimit = String(input.addressRateLimit);
    return {
        ...createFullStackApiProfileEnvironment(),
        RALLAR_REGISTRATION_IP_RATE_LIMIT: addressRateLimit,
        RALLAR_LOGIN_IP_RATE_LIMIT: addressRateLimit,
        RALLAR_ICE_RATE_LIMIT_REQUESTS: addressRateLimit,
        RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: String(input.degreeLimit),
        RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: String(input.meshMinSize),
        RALLAR_API_BASE_URL: input.advertisedBaseUrl,
        RALLAR_WS_BASE_URL: input.advertisedBaseUrl.replace('http', 'ws'),
        CORS_ORIGINS: input.pageOrigin,
        PORT: String(input.listenPort)
    };
}
