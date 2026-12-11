import type {
    ControlDistributedRunArtifactBundle,
    ControlDistributedRunSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type {
    RallarBlackBoxDistributedRunManifest,
    RallarBlackBoxDistributedTargetResolution
} from '@shared-test/rallar-bb-test/distributed-run.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    cancelDistributedRun,
    createDistributedRun,
    readDistributedRunArtifactBundle,
    readDistributedRunArtifactBundleBytes,
    readDistributedTargetResolution,
    stageDistributedRun,
    startDistributedRun
} from '../../control-run-manager/control-distributed-run-endpoints.ts';
import type { ControlRequestFailure } from '../../control-run-manager/control-request-failure.ts';
import type {
    ControlAuthorizedOperation,
    ControlAuthorizedTransport
} from './control-authorized-transport.ts';
import {
    decodeControlExecutionArtifactBundle,
    decodeControlExecutionRun,
    decodeControlExecutionTargetResolution
} from './control-execution-validation.ts';

type ExecutionSignal = Readonly<{ signal?: AbortSignal; }>;
type ManifestExecutionInput =
    & ExecutionSignal
    & Readonly<{
        manifest: RallarBlackBoxDistributedRunManifest;
    }>;
type RunExecutionInput =
    & ExecutionSignal
    & Readonly<{
        distributedRunId: string;
    }>;
type CancelExecutionInput = RunExecutionInput & Readonly<{ reason?: string; }>;

export const RECIPE_CONSOLE_CONTROL_ARTIFACT_TRANSFER_MAX_BYTES = 64 * 1024 * 1024;

export type RecipeConsoleControlArtifactBytes = Readonly<{
    distributedRunId: string;
    bytes: ArrayBuffer;
}>;

export type RecipeConsoleControlExecutionApi = Readonly<{
    resolveTargets(
        input: ManifestExecutionInput
    ): Promise<RallarBlackBoxDistributedTargetResolution>;
    createRun(
        input: ManifestExecutionInput
    ): Promise<ControlDistributedRunSnapshot>;
    stageRun(input: RunExecutionInput): Promise<ControlDistributedRunSnapshot>;
    startRun(input: RunExecutionInput): Promise<ControlDistributedRunSnapshot>;
    cancelRun(input: CancelExecutionInput): Promise<ControlDistributedRunSnapshot>;
    exportRunArtifact(
        input: RunExecutionInput
    ): Promise<ControlDistributedRunArtifactBundle>;
    exportRunArtifactBytes(
        input: RunExecutionInput
    ): Promise<RecipeConsoleControlArtifactBytes>;
}>;

export function createRecipeConsoleControlExecutionApi(
    input: Readonly<{
        baseUrl: string;
        transport: ControlAuthorizedTransport;
    }>
): RecipeConsoleControlExecutionApi {
    const writeAuthorization = input.transport.createEndpointAuthorization();
    const artifactAuthorization = input.transport.createEndpointAuthorization();

    return {
        async resolveTargets(request) {
            const result = await input.transport.response(
                async (token, fetchFn) => {
                    const resolution = await readDistributedTargetResolution({
                        baseUrl: input.baseUrl,
                        manifest: request.manifest,
                        token,
                        fetchFn
                    });
                    return decodeControlReply(resolution, decodeControlExecutionTargetResolution);
                },
                writeAuthorization,
                request.signal
            );
            return result.value;
        },
        async createRun(request) {
            return runMutation(
                (token, fetchFn) =>
                    createDistributedRun({
                        baseUrl: input.baseUrl,
                        manifest: request.manifest,
                        token,
                        fetchFn
                    }),
                request.signal
            );
        },
        async stageRun(request) {
            return runMutation(
                (token, fetchFn) =>
                    stageDistributedRun({
                        baseUrl: input.baseUrl,
                        distributedRunId: request.distributedRunId,
                        token,
                        fetchFn
                    }),
                request.signal
            );
        },
        async startRun(request) {
            return runMutation(
                (token, fetchFn) =>
                    startDistributedRun({
                        baseUrl: input.baseUrl,
                        distributedRunId: request.distributedRunId,
                        token,
                        fetchFn
                    }),
                request.signal
            );
        },
        async cancelRun(request) {
            return runMutation(
                (token, fetchFn) =>
                    cancelDistributedRun({
                        baseUrl: input.baseUrl,
                        distributedRunId: request.distributedRunId,
                        reason: request.reason,
                        token,
                        fetchFn
                    }),
                request.signal
            );
        },
        async exportRunArtifact(request) {
            const result = await input.transport.response(
                async (token, fetchFn) => {
                    const bundle = await readDistributedRunArtifactBundle({
                        baseUrl: input.baseUrl,
                        distributedRunId: request.distributedRunId,
                        token,
                        fetchFn
                    });
                    return decodeControlReply(bundle, decodeControlExecutionArtifactBundle);
                },
                artifactAuthorization,
                request.signal
            );
            return result.value;
        },
        async exportRunArtifactBytes(request) {
            const result = await input.transport.response(
                (token, fetchFn) =>
                    readDistributedRunArtifactBundleBytes({
                        baseUrl: input.baseUrl,
                        distributedRunId: request.distributedRunId,
                        token,
                        fetchFn,
                        maxBytes: RECIPE_CONSOLE_CONTROL_ARTIFACT_TRANSFER_MAX_BYTES
                    }),
                artifactAuthorization,
                request.signal
            );
            return {
                distributedRunId: request.distributedRunId,
                bytes: result.value
            };
        }
    };

    async function runMutation(
        operation: ControlAuthorizedOperation<ControlDistributedRunSnapshot>,
        signal: AbortSignal | undefined
    ): Promise<ControlDistributedRunSnapshot> {
        const result = await input.transport.response(
            async (token, fetchFn) => {
                const distributedRun = await operation(token, fetchFn);
                return decodeControlReply(distributedRun, decodeControlExecutionRun);
            },
            writeAuthorization,
            signal
        );
        return result.value;
    }
}

/** A refused request passes through; a reply that parsed is decoded into the document it promises. */
function decodeControlReply<Reply, Value>(
    reply: Either<ControlRequestFailure, Reply>,
    decode: (value: Reply) => Either<Error, Value>
): Either<ControlRequestFailure, Value> {
    return reply.flatMap<ControlRequestFailure, Value>(
        Either.ofLeft,
        (value) => decode(value).mapLeft(toUndecodableReply)
    );
}

/** A reply that parsed but is not the document the control server promises. */
function toUndecodableReply(error: Error): ControlRequestFailure {
    return { kind: 'undecodable-reply', message: error.message };
}
