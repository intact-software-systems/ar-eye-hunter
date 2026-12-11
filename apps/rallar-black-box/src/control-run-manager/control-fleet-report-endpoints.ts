import type {
    ControlFleetReportBundle,
    ControlFleetReportFilter,
    ControlFleetReportsResponse
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    decodeControlFleetReportBundle,
    decodeControlFleetReportsResponse,
    toControlFleetReportRefusalText,
    type ControlFleetReportValidationSummary
} from '@shared-test/rallar-bb-test/fleet-report-validation.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    toAuthorizationHeaders,
    toNormalizedBaseUrl,
    type ControlDistributedRunRequest,
    type ControlEndpointRequest
} from './control-endpoint-request.ts';
import { readJsonReply } from './control-reply-reader.ts';
import type { ControlRequestFailure } from './control-request-failure.ts';
import { readBoundedControlArtifactResponseBytes } from './read-bounded-control-artifact-response-bytes.ts';

const CONTROL_FLEET_REPORT_BUNDLE_TRANSFER_MAX_BYTES = 64 * 1_024 * 1_024;

export async function readFleetReports(
    input:
        & ControlEndpointRequest
        & Readonly<{
            /** Absent when the caller wants every report the server holds. */
            filter?: ControlFleetReportFilter;
        }>
): Promise<Either<ControlRequestFailure, ControlFleetReportsResponse>> {
    const url = new URL('/fleet/reports', toNormalizedBaseUrl(input.baseUrl));
    setFleetReportFilter(url, input.filter ?? {});
    const response = await input.fetchFn(url, {
        headers: toAuthorizationHeaders(input.token)
    });
    return readFleetReportsReply(response);
}

export async function readFleetReportBundle(
    input: ControlDistributedRunRequest
): Promise<Either<ControlRequestFailure, ControlFleetReportBundle>> {
    const response = await input.fetchFn(
        new URL(
            `/fleet/reports/${encodeURIComponent(input.distributedRunId)}/artifacts`,
            toNormalizedBaseUrl(input.baseUrl)
        ),
        {
            headers: toAuthorizationHeaders(input.token)
        }
    );
    return readDecodedFleetReply(
        response,
        'Invalid Fleet report bundle',
        (value) => decodeControlFleetReportBundle(value, input.distributedRunId)
    );
}

export async function readFleetReportBundleBytes(
    input: ControlDistributedRunRequest
): Promise<Either<ControlRequestFailure, ArrayBuffer>> {
    const response = await input.fetchFn(
        new URL(
            `/fleet/reports/${encodeURIComponent(input.distributedRunId)}/artifacts`,
            toNormalizedBaseUrl(input.baseUrl)
        ),
        {
            headers: toAuthorizationHeaders(input.token)
        }
    );
    return readBoundedControlArtifactResponseBytes(
        response,
        CONTROL_FLEET_REPORT_BUNDLE_TRANSFER_MAX_BYTES
    );
}

export async function rebuildFleetReports(
    input: ControlEndpointRequest
): Promise<Either<ControlRequestFailure, ControlFleetReportsResponse>> {
    const response = await input.fetchFn(
        new URL('/fleet/reports/rebuild', toNormalizedBaseUrl(input.baseUrl)),
        {
            method: 'POST',
            headers: toAuthorizationHeaders(input.token)
        }
    );
    return readFleetReportsReply(response);
}

function readFleetReportsReply(
    response: Response
): Promise<Either<ControlRequestFailure, ControlFleetReportsResponse>> {
    return readDecodedFleetReply(response, 'Invalid Fleet reports response', decodeControlFleetReportsResponse);
}

/** A reply that parses as JSON but does not decode to the Fleet contract is refused as undecodable. */
async function readDecodedFleetReply<Value>(
    response: Response,
    refusalTitle: string,
    decodeReply: (value: ApiJsonValue) => Either<ControlFleetReportValidationSummary, Value>
): Promise<Either<ControlRequestFailure, Value>> {
    const reply = await readJsonReply<ApiJsonValue>(response);
    return reply.flatMap(
        (failure) => Either.ofLeft(failure),
        (value) =>
            decodeReply(value).mapLeft((refusal) => ({
                kind: 'undecodable-reply',
                message: `${refusalTitle}: ${toControlFleetReportRefusalText(refusal)}`
            }))
    );
}

function setFleetReportFilter(url: URL, filter: ControlFleetReportFilter): void {
    const entries: Array<[string, string | number | undefined]> = [
        ['region', filter.region],
        ['provider', filter.provider],
        ['recipeId', filter.recipeId],
        ['groupId', filter.groupId],
        ['state', filter.state],
        ['fromEpochMs', filter.fromEpochMs],
        ['toEpochMs', filter.toEpochMs]
    ];
    entries.forEach(([name, value]) => {
        if (value !== undefined && String(value).trim().length > 0) {
            url.searchParams.set(name, String(value));
        }
    });
}
