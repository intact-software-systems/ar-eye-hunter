import { isAbsolute, join } from 'node:path';
import type { Plugin } from 'vite';
import {
    isRetryReplayPlan,
    type RetryReplayPlan
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

interface ObservationPoint {
    readonly path: string;
    readonly anchor: string;
    /** Goes right after the anchor. */
    readonly call: string;
}

const observationPoints: readonly ObservationPoint[] = [
    {
        path: '/packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts',
        anchor: 'async send(payload: QRtcSignalingMessage): Promise<void> {',
        call: 'const waitForRetry = retryReplay?.beforeSend(payload); if (waitForRetry) await waitForRetry;'
    },
    {
        path: '/packages/shared/services/web-rtc-connection-service.ts',
        anchor: 'if (signal.right) {',
        call:
            'if (retryReplay && signal.right.signalType === "Answer" && await retryReplay.beforeReceipt(signal.right)) return;'
    }
];

export function readRetryReplayMode(environment: NodeJS.ProcessEnv): RetryReplayPlan | undefined {
    const mode = environment.RALLAR_BLACK_BOX_RETRY_REPLAY;
    if (mode === undefined) {
        return;
    }
    if (
        !isRetryReplayPlan(mode) ||
        environment.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control'
    ) {
        throw new Error('Retry replay requires dispatch-control without another intervention');
    }
    return mode;
}

/** Builds the page of the local PostgreSQL fleet with the retry replay between its connections and their signals. */
export function createRetryReplayProbe(environment: NodeJS.ProcessEnv): Plugin {
    const storage = environment.RALLAR_BLACK_BOX_STORAGE_DIR;
    if (
        environment.RALLAR_BLACK_BOX_API_MODE !== 'postgres' ||
        !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(environment.VITE_RALLAR_API_BASE_URL ?? '') ||
        !storage || !isAbsolute(storage)
    ) {
        throw new Error('Retry replay requires the local PostgreSQL fleet');
    }

    const missing = new Set(observationPoints.map(({ path }) => path));
    return {
        name: 'postgres-retry-replay',
        enforce: 'pre',
        apply: (_, { command, isPreview }) => command === 'build' || isPreview === true,
        config: () => ({ build: { outDir: join(storage, 'headless-retry-replay'), emptyOutDir: false } }),
        transform(source, id) {
            const point = observationPoints.find(({ path }) => id.endsWith(path));
            if (point) {
                missing.delete(point.path);
                return toObservedModule(source, id.slice(0, -point.path.length), point);
            }
        },
        buildEnd(error) {
            if (!error && missing.size) {
                throw new Error('Retry replay missed ' + [...missing].join(', '));
            }
        }
    };
}

function toObservedModule(source: string, root: string, { anchor, call }: ObservationPoint): string {
    const parts = source.replaceAll('\r\n', '\n').split(anchor);
    if (parts.length !== 2) {
        throw new Error('Retry replay requires a unique observation point for ' + call);
    }
    const page = root + '/apps/rallar-black-box/scripts/postgres-observation/page-retry-replay.ts';
    return 'import { pageRetryReplay as retryReplay } from ' + JSON.stringify(page) + ';\n' +
        parts.join(anchor + '\n' + call);
}
