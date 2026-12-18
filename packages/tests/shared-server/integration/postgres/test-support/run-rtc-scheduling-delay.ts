import {
    createConsoleRallarTimingSink,
    type RallarTimingStatus
} from '../../../../../shared-server/rallar-system/observability/timing.ts';

const sink = createConsoleRallarTimingSink();
function enqueue(status: RallarTimingStatus, atEpochMs: number): void {
    sink({
        type: 'rallar.timing',
        component: 'rtc-signaling-queue',
        operation: 'queued',
        traceId: 'private-trace',
        atEpochMs,
        durationMs: 0,
        status,
        details: { senderId: 'sender', msgId: 'message', publisherId: 'publisher', queueAgeMs: 0, expiresAtMs: 30000 }
    });
}

enqueue('error', Date.now());
const started = performance.now();
setTimeout(() => console.log(JSON.stringify({ elapsedMs: performance.now() - started })), 0);
enqueue('ok', Date.now() - (process.argv.includes('--late') ? 500 : 0));
enqueue('ok', Date.now());
