import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readLivenessCapture } from '../read-liveness-capture.ts';

export function readRestartC(env: NodeJS.ProcessEnv): boolean {
    const mode = env.RALLAR_BLACK_BOX_RESTART_C;
    if (mode === undefined || mode === 'false') {
        return false;
    }
    if (
        mode !== 'true' || !readLivenessCapture(env) ||
        env.RALLAR_BLACK_BOX_INJECT_CLOSING_FAILURE === '1' ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(env.VITE_RALLAR_API_BASE_URL_C ?? '') ||
        [
            'FORMATION_PRESSURE',
            'WRITE_PRESSURE',
            'ANSWER_DELAY',
            'GROUP_READ_REPLAY',
            'RTC_RESERVE',
            'RETRY_REPLAY',
            'HEARTBEAT_DELAY'
        ].some((key) => env['RALLAR_BLACK_BOX_' + key] !== undefined)
    ) {
        throw new Error('Restart requires isolated liveness capture on loopback replica C');
    }
    return true;
}

// Installed only after disposable PostgreSQL verification. Delay a successful
// response after the repository returns so no connection or transaction is held.
export function createRenewalHold(directory: string, storage: string) {
    if (!readRestartC(process.env) || process.env.RALLAR_API_BASE_URL !== process.env.VITE_RALLAR_API_BASE_URL_C) {
        return;
    }
    let held = false;
    return (leaseDurationMs: number): Promise<void> | undefined => {
        if (held || !existsSync(join(storage, 'opening-complete.json'))) {
            return;
        }
        held = true;
        writeFileSync(
            join(directory, 'renewal-hold.json'),
            JSON.stringify({ atEpochMs: Date.now(), leaseDurationMs }),
            { flag: 'wx', mode: 0o600 }
        );
        return new Promise((resolve) => setTimeout(resolve, leaseDurationMs + 1000).unref());
    };
}
