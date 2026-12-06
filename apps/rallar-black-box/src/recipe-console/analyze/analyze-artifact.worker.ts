import type { AnalyzeWorkerRequest, AnalyzeWorkerResponse } from './analyze-worker-contract.ts';
import { createAnalyzeWorkerRuntime } from './analyze-worker-runtime.ts';

type AnalyzeWorkerScope =
    & Readonly<{
        postMessage(message: AnalyzeWorkerResponse, transfer?: readonly Transferable[]): void;
        close(): void;
    }>
    & {
        onmessage: ((event: MessageEvent<AnalyzeWorkerRequest>) => void) | null;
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
    void runtime.receiveRequest(event.data);
};
