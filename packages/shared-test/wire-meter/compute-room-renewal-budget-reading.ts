import { computeSum } from './compute-sum.ts';
import type { WireFigures, WireMemberFigures } from './compute-wire-figures.ts';
import { isCountWhole, type WireBudgetReading } from './wire-budget-reading.ts';
import type { RoomRenewalBudgetUnit } from './wire-budgets.ts';

/**
 * A renewal at an edge of the window can have its preflight on the other side. A change that saves preflights breaks this
 * condition, and every run then reads "not measured": change it, and the bytes below, together with that change.
 */
const MAXIMUM_PREFLIGHTS_APART = 1;
/**
 * What the proxy counts for an exchange, preflights included, and the browser does not tell: the preflights' answers and what
 * TLS adds. 18 recorded member windows had 91 to 93 B, and one of them 107 B with one more answer at an edge. The proxy counted
 * 1.104 to 1.123 times the browser's bytes there, so without this a tenth of them could go missing unseen.
 */
const UNTOLD_HTTP_BYTES_PER_EXCHANGE = 90;
/** Two answers at an edge of the window are 2.4%. */
const MINIMUM_COUNTED_HTTP_SHARE = 0.97;
/**
 * A minute holds about ten frames. The largest two, of one client session renewal, come together and are a quarter of the bytes; the
 * proxy counts 22 B of TLS more for each frame. All 18 windows had 1.09 to 1.13 times the frames' bytes, and 0.82 is left when
 * an edge takes the two.
 */
const MINIMUM_COUNTED_WEB_SOCKET_SHARE = 0.75;

/**
 * What a member of an idle room received for each renewal of its presence, over its WebSocket and HTTP together: the mean of
 * the members, who take turns with small tasks such as the RTT reports.
 */
export function computeRoomRenewalBudgetReading(
    { memberCount }: RoomRenewalBudgetUnit,
    { compression, members, windowMs }: WireFigures
): WireBudgetReading {
    const toTotal = (toNumber: (member: WireMemberFigures) => number) => computeSum(members.map(toNumber));
    const renewalCount = toTotal(({ exchanges }) => exchanges.roomRenewals.count);
    const wireBytes = toTotal(computeWireBytes);
    const renewalBytes = toTotal(({ exchanges }) => exchanges.roomRenewals.receivedBytes);
    const memberSeconds = members.length * windowMs / 1000;
    const toBytesPerRenewal = (byteLength: number) => renewalCount === 0 ? undefined : byteLength / renewalCount;
    return {
        figures: {
            compression,
            unitsPerSecond: renewalCount / memberSeconds,
            wireBytesPerUnit: toBytesPerRenewal(wireBytes),
            plainBytesPerUnit: toBytesPerRenewal(toTotal(computePlainBytes)),
            wireBytesPerSecond: wireBytes / memberSeconds,
            deflatedBytesPerUnit: toBytesPerRenewal(renewalBytes),
            otherDeflatedBytesPerSecond: (wireBytes - renewalBytes) / memberSeconds
        },
        unitsPerSecondByMember: members.map(({ exchanges }) => exchanges.roomRenewals.count / (windowMs / 1000)),
        refusal: members.length === memberCount
            ? members.map((member) => computeRefusal(member, memberCount)).find((refusal) => refusal !== undefined)
            : `its window has ${members.length} members, not ${memberCount}`,
        refusalToPass: members.map(computeCompressionRefusal).find((refusal) => refusal !== undefined)
    };
}

function computeWireBytes({ directions, httpConnectionBytes }: WireMemberFigures): number {
    return directions.received.connectionByteLength + (httpConnectionBytes?.received ?? NaN);
}

function computePlainBytes({ directions: { received }, exchanges }: WireMemberFigures): number {
    return received.captured.plain + received.headerByteLength + exchanges.plainReceivedBytes;
}

/** Each condition names what must hold, so that a missing or broken number is refused. */
function computeRefusal(member: WireMemberFigures, memberCount: number): string | undefined {
    const { count, http2Count, roomRenewals } = member.exchanges;
    const { listedSessionCounts, preflightCount } = roomRenewals;
    if (!(listedSessionCounts.length === 1 && listedSessionCounts[0] === memberCount)) {
        const listed = listedSessionCounts.map((sessionCount) => sessionCount ?? 'none').join(', ');
        return `the renewal answers listed ${listed} sessions, not ${memberCount}`;
    }
    if (http2Count !== count) {
        return `${http2Count} of ${count} answers came whole over HTTP/2`;
    }
    if (!(Math.abs(preflightCount - roomRenewals.count) <= MAXIMUM_PREFLIGHTS_APART)) {
        return `${preflightCount} preflights came for ${roomRenewals.count} renewals`;
    }
    return computeCountRefusal(member);
}

/** Apart, because the WebSocket is only a fiftieth of the bytes: the two together would hide that all of it is missing. */
function computeCountRefusal(
    { directions, exchanges, http, httpConnectionBytes }: WireMemberFigures
): string | undefined {
    const framePlainBytes = directions.received.captured.plain;
    if (!(framePlainBytes > 0 && exchanges.plainReceivedBytes > 0)) {
        return `the browser recorded ${framePlainBytes} B of frames and ${exchanges.plainReceivedBytes} B of answers before compression`;
    }
    const httpBytes = httpConnectionBytes?.received ?? NaN;
    const expectedHttpBytes = http.receivedBytes + UNTOLD_HTTP_BYTES_PER_EXCHANGE * exchanges.count;
    if (!isCountWhole(httpBytes, expectedHttpBytes, MINIMUM_COUNTED_HTTP_SHARE)) {
        return `the HTTP connections counted ${httpBytes} B of about ${expectedHttpBytes} B`;
    }
    const { captured, connectionByteLength } = directions.received;
    return isCountWhole(connectionByteLength, captured.deflated, MINIMUM_COUNTED_WEB_SOCKET_SHARE)
        ? undefined
        : `the WebSocket connection counted ${connectionByteLength} B and its frames compress to ${captured.deflated} B`;
}

/** Without a compression the budget was set with, the limits may hold today and say nothing of the hosted API. */
function computeCompressionRefusal({ directions, exchanges }: WireMemberFigures): string | undefined {
    const { count, compressedCount } = exchanges.roomRenewals;
    if (compressedCount !== count) {
        return `${compressedCount} of ${count} renewal answers came compressed`;
    }
    const { captured, connectionByteLength } = directions.received;
    return connectionByteLength < captured.plain
        ? undefined
        : `the WebSocket carried ${connectionByteLength} B for ${captured.plain} B of text, so it did not compress`;
}
