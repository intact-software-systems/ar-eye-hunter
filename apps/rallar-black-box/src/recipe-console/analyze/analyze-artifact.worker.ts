import type { AnalyzeWorkerResponse } from './analyze-worker-contract.ts';
import { decodeAnalyzeWorkerRequest } from './analyze-worker-request-boundary.ts';
import { createAnalyzeWorkerRuntime } from './analyze-worker-runtime.ts';

type AnalyzeWorkerScope =
    & Readonly<{
        postMessage(message: AnalyzeWorkerResponse, transfer?: readonly Transferable[]): void;
        close(): void;
    }>
    & {
        onmessage: ((event: MessageEvent) => void) | null;
    };

const scope: AnalyzeWorkerScope = globalThis as typeof globalThis & AnalyzeWorkerScope;
const runtime = createAnalyzeWorkerRuntime({
    postMessage(message, transfer) {
        scope.postMessage(message, transfer);
    },
    close() {
        scope.close();
    }
});

scope.onmessage = (event) => {
    void runtime.receiveRequest(decodeAnalyzeWorkerRequest(event.data));
};
