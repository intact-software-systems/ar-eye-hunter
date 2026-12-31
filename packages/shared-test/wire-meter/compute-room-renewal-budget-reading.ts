import { computeSum } from './compute-sum.ts';
import type { WireFigures, WireMemberFigures } from './compute-wire-figures.ts';
import { isCountWhole, type WireBudgetReading } from './wire-budget-reading.ts';
import type { RoomRenewalBudgetUnit } from './wire-budgets.ts';

/** A renewal at an edge of the window can have its preflight on the other side. */
const MAXIMUM_PREFLIGHTS_APART = 1;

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
    const wireBytes = computeWireBytes(member);
    const browserBytes = member.http.receivedBytes + member.directions.received.captured.deflated;
    return isCountWhole(wireBytes, browserBytes)
        ? undefined
        : `the connections counted ${wireBytes} B and the browser received ${browserBytes} B`;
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
