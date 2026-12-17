import { isAbsolute, join } from 'node:path';
import type { Plugin } from 'vite';
import { isRetryReplayPlan } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

// A NEW row in cleanup can only have matched expiry. The other removal paths can also remove an expired
// row explicitly, so a disappearance alone never proves expiry.
const observationPoints = new Map([
    ['/packages/shared/alm/al-runtime-stores.ts', [
        [
            'return {\n        admissionStore,\n        workQueue: backend.workQueue,',
            'browserClaims.observe(backend.workQueue, admissionStore.namespace, input.workNowMs);\n$&'
        ]
    ]],
    ['/packages/shared/alm/work/al-work-queue-port.ts', [
        [
            'readPage: (pageInput) => readMergedALWorkPage(queue, workTypes, pageInput)',
            'readPage: (pageInput) => { browserClaims.recordPage(queue, workTypes, pageInput.status); return readMergedALWorkPage(queue, workTypes, pageInput); }'
        ]
    ]],
    ['/packages/shared/alm/inbound/read-al-inbound-work-selection.ts', [
        [
            'readPage: (port, scan, pageSize) =>\n            readALInboundWorkSelection({',
            `readPage: (port, scan, pageSize) => {
                const read = () => readALInboundWorkSelection({`
        ],
        [
            '}, dependencies.delivery),\n        nowMs: dependencies.nowMs,',
            `}, dependencies.delivery);
                const hold = browserClaims.beforePage(dependencies.namespace, dependencies.lane);
                return hold ? hold.then(read) : read();
            },
            nowMs: dependencies.nowMs,`
        ],
        [
            'if (entry.audit.expiryTs.epochMilliseconds <= input.nowMs) {',
            'browserClaims.recordRow(entry, \'row-visit\');\n$&\n browserClaims.recordRow(entry, \'expired-skip\');'
        ],
        [
            'page = computeALInboundPageEligibilityWithRow(page, entry, row);',
            'browserClaims.recordRow(entry, row.kind);\n$&'
        ]
    ]],
    ['/packages/shared/queuebox/in-memory-queue-box.ts', [
        ['keysToRemove.push(key);', 'browserClaims.recordExpiry(this, key);\n$&'],
        ['this.removeEntry(key);\n            removed += 1;', 'browserClaims.recordExpiry(this, key);\n$&'],
        [
            'this.removeEntry(toKeyAsString(key));\n            return undefined;',
            'browserClaims.recordExpiry(this, toKeyAsString(key));\n$&'
        ],
        [
            'removeExpired: (key) => this.removeEntry(key)',
            'removeExpired: (key) => { browserClaims.recordExpiry(this, key); this.removeEntry(key); }'
        ]
    ]]
]);

export function readRetryReplayMode(environment: NodeJS.ProcessEnv) {
    const mode = environment.RALLAR_BLACK_BOX_RETRY_REPLAY;
    if (mode === undefined) {
        return;
    }
    if (
        !isRetryReplayPlan(mode) ||
        environment.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control' ||
        environment.RALLAR_BLACK_BOX_ANSWER_DELAY !== undefined ||
        environment.RALLAR_BLACK_BOX_GROUP_READ_REPLAY !== undefined ||
        environment.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined
    ) {
        throw new Error('Retry replay requires dispatch-control without another intervention');
    }
    return mode;
}

export function createBrowserClaimProbe(environment: NodeJS.ProcessEnv): Plugin {
    const storage = environment.RALLAR_BLACK_BOX_STORAGE_DIR;
    if (
        environment.RALLAR_BLACK_BOX_API_MODE !== 'postgres' ||
        !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(environment.VITE_RALLAR_API_BASE_URL ?? '') ||
        !storage || !isAbsolute(storage)
    ) {
        throw new Error('Browser claim capture requires the local PostgreSQL fleet');
    }

    const points = new Map(observationPoints);
    if (readRetryReplayMode(environment)) {
        points.set('/packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts', [[
            'async send(payload: QRtcSignalingMessage): Promise<void> {',
            '$&\nconst waitForRetry = browserClaims.retry?.beforeSend(payload); if (waitForRetry) await waitForRetry;'
        ]]);
        points.set('/packages/shared/services/web-rtc-connection-service.ts', [[
            'if (signal.right) {',
            '$&\nif (browserClaims.retry && signal.right.signalType === "Answer" && await browserClaims.retry.beforeReceipt(signal.right)) return;'
        ]]);
    }
    if (environment.RALLAR_BLACK_BOX_ANSWER_DELAY) {
        points.set('/packages/shared/alm/inbound/al-inbound-message-admission.ts', [[
            'const status = await this.dependencies.admissionStore.commitBundle(signed);',
            'const prepare = browserClaims.beforeAdmission(msg); if (prepare) await prepare;\n$&'
        ]]);
    }
    const required = new Set(points.keys());
    return {
        name: 'postgres-browser-claims',
        enforce: 'pre',
        apply: (_, { command, isPreview }) => command === 'build' || isPreview === true,
        config: () => ({ build: { outDir: join(storage, 'headless-claims'), emptyOutDir: false } }),
        transform(source, id) {
            for (const [target, probes] of points) {
                if (id.endsWith(target)) {
                    required.delete(target);
                    return toObservedModule(source, id.slice(0, -target.length), probes);
                }
            }
        },
        buildEnd(error) {
            if (!error && required.size) {
                throw new Error('Browser claim capture missed ' + [...required].join(', '));
            }
        }
    };
}

function toObservedModule(source: string, root: string, probes: string[][]): string {
    const path = root + '/apps/rallar-black-box/scripts/postgres-observation/browser-claim-observation.ts';
    let observed = source.replaceAll('\r\n', '\n');
    for (const [anchor, probe] of probes) {
        if (observed.split(anchor).length !== 2) {
            throw new Error('Browser claim capture requires a unique observation point for ' + probe);
        }
        observed = observed.replace(anchor, probe);
    }
    return 'import { browserClaims } from ' + JSON.stringify(path) + ';\n' + observed;
}
