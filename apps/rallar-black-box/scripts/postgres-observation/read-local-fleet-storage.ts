import { isAbsolute, join } from 'node:path';

import type { HeadlessWorkerConfig } from '../../src/headless-worker/headless-worker-config.ts';

export const agentsPerBrowser = 3;

// The harness verifies the disposable PostgreSQL identity before creating the marker.
export function readLocalFleetStorage(
    config: Pick<HeadlessWorkerConfig, 'spaUrl' | 'controlUrl' | 'apiBaseUrl'>
): string {
    const { RALLAR_BLACK_BOX_STORAGE_DIR: storage, RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID: identity } = process.env;
    if (
        !storage || !isAbsolute(storage) || !identity || !/^[1-9]\d*$/.test(identity) ||
        process.env.RALLAR_BLACK_BOX_API_MODE !== 'postgres' || !process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE ||
        process.env.RALLAR_BLACK_BOX_CLOSE_EVIDENCE_DIR !== join(storage, 'close-evidence') ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.apiBaseUrl) ||
        !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(config.spaUrl) ||
        !/^ws:\/\/127\.0\.0\.1:\d+\//.test(config.controlUrl + '/')
    ) {
        throw new Error('Browser observation requires an isolated local PostgreSQL fleet');
    }
    return storage;
}
