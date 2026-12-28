import type { APIRequestContext } from '@playwright/test';

import { decodeApiConfigResponse } from '@shared-web/browser/connection/decode-api-config-response.ts';

import { readDisposedResponse } from '../read-disposed-response.ts';

export interface ReadStatedReplacedLayoutOverlapInput {
    readonly request: APIRequestContext;
    /** The address the API itself listens on; a relayed run's pages are given another. */
    readonly apiListenBaseUrl: string;
    /** The address the pages are given. */
    readonly apiBaseUrl: string;
}

/**
 * The overlap the API server states in `/api/config`, decoded as the browser decodes it. The lane's own read goes to
 * the port the API listens on, so a relay's counts hold the pages' traffic alone.
 */
export async function readStatedReplacedLayoutOverlapMs(
    { request, apiListenBaseUrl, apiBaseUrl }: ReadStatedReplacedLayoutOverlapInput
): Promise<number> {
    const response = await request.get(`${apiListenBaseUrl}/api/config`);
    const body = await readDisposedResponse(response, async (read) => await read.json());
    return decodeApiConfigResponse(body, new URL(apiBaseUrl)).fold(
        (issue) => {
            throw new Error(`The ALM lane cannot read the server's replaced-layout overlap: ${issue}`);
        },
        (served) => served.rtcReplacedLayoutOverlapMs
    );
}
