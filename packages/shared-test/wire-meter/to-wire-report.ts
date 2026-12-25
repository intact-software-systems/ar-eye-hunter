import type {
    WireDirectionFigures,
    WireFigures,
    WireHttpFigures,
    WireMemberFigures,
    WireStreamFigures
} from './compute-wire-figures.ts';
import type { WireDirection } from './wire-window.ts';

interface MemberRun {
    readonly window: WireFigures;
    readonly member: WireMemberFigures;
}

interface MemberGroup {
    readonly label: string;
    readonly runs: readonly MemberRun[];
}

const DIRECTIONS: readonly WireDirection[] = ['received', 'sent'];

/** The report of every measured window. A figure is the mean of its runs, with the lowest and the highest. */
export function toWireReport(windows: readonly WireFigures[]): string {
    const groups = toMemberGroups(windows);
    return [
        '# Rallar on the wire: measured traffic',
        '',
        'Rates are KiB/s for one member: the mean of the runs, with their range. **Measured** was counted on a running ' +
        'system. **Derived** was computed from the recorded frames with zlib; a deflate context starts empty in each window.',
        '',
        ...toAgreementLines(windows),
        ...toMemberLines(groups),
        ...toHttpLines(groups),
        ...toNestingLines(groups),
        ...groups.flatMap(toMessageLines)
    ].join('\n');
}

/** Whether two instruments that count the same bytes agree. The proxy holds the frame bytes only without compression. */
function toAgreementLines(windows: readonly WireFigures[]): readonly string[] {
    const rows = windows.map((window) => {
        const serverBytes = computeSum(Object.values(window.serverBytesByTopicId));
        const browserBytes = computeSum(window.members.map(({ directions }) => directions.received.captured.plain));
        return toRow([
            window.workload,
            window.compression,
            String(window.run),
            String(serverBytes),
            String(browserBytes),
            formatDifference(serverBytes, browserBytes),
            ...DIRECTIONS.map((direction) => formatProxyDifference(window, direction))
        ]);
    });
    return [
        '## Do the instruments agree (Measured)',
        '',
        ...toTableHead([
            'Workload',
            'Compression',
            'Run',
            'Server egress, B',
            'Browser ingress, B',
            'Server against browser',
            'Proxy against frames, received',
            'Proxy against frames, sent'
        ]),
        ...rows,
        ''
    ];
}

function formatProxyDifference(window: WireFigures, direction: WireDirection): string {
    if (window.compression !== 'off') {
        return '-';
    }
    const figures = window.members.map(({ directions }) => directions[direction]);
    return formatDifference(
        computeSum(figures.map(({ connectionByteLength }) => connectionByteLength)),
        computeSum(figures.map(({ captured, headerByteLength }) => captured.plain + headerByteLength))
    );
}

function toMemberLines(groups: readonly MemberGroup[]): readonly string[] {
    return [
        '## What a member carries over its WebSocket',
        '',
        ...toTableHead([
            'Member',
            'Direction',
            'Before compression (Measured)',
            'Runs apart',
            'On the wire (Measured)',
            'One context (Derived)',
            'Reset per message (Derived)'
        ]),
        ...groups.flatMap(({ label, runs }) =>
            DIRECTIONS.map((direction) => {
                const toRate = (toBytes: (figures: WireDirectionFigures) => number) =>
                    formatRates(toRates(runs, ({ directions }) => toBytes(directions[direction])));
                return toRow([
                    label,
                    direction,
                    toRate(({ captured }) => captured.plain),
                    formatSpread(toRates(runs, ({ directions }) => directions[direction].captured.plain)),
                    toRate(({ connectionByteLength }) => connectionByteLength),
                    toRate(({ captured }) => captured.deflated),
                    toRate(({ captured }) => captured.resetDeflated)
                ]);
            })
        ),
        ''
    ];
}

function toHttpLines(groups: readonly MemberGroup[]): readonly string[] {
    return [
        '## What a member carries over HTTP (Measured)',
        '',
        ...toTableHead([
            'Member',
            'All received',
            'All sent',
            'Heartbeats received',
            'Heartbeats in all runs',
            'Bytes per heartbeat response'
        ]),
        ...groups.map(({ label, runs }) => {
            const toRate = (toBytes: (member: WireMemberFigures) => number) => formatRates(toRates(runs, toBytes));
            const heartbeats = runs.map(({ member }) => member.heartbeats);
            return toRow([
                label,
                toRate(({ http }) => http.receivedBytes),
                toRate(({ http }) => http.sentBytes),
                toRate((member) => member.heartbeats.receivedBytes),
                String(computeSum(heartbeats.map(({ count }) => count))),
                formatBytesEach(heartbeats)
            ]);
        }),
        ''
    ];
}

/** RW5: the platform can undo only the levels it adds, so what the app's own levels cost stands beside it. */
function toNestingLines(groups: readonly MemberGroup[]): readonly string[] {
    const toRate = (runs: readonly MemberRun[], toStream: (received: WireDirectionFigures) => WireStreamFigures) =>
        (['plain', 'deflated'] as const).map((form) =>
            formatRates(toRates(runs, ({ directions }) => toStream(directions.received)[form]))
        );
    return [
        '## What JSON text inside JSON text costs, received (Derived)',
        '',
        ...toTableHead([
            'Member',
            'As sent',
            'As sent, one context',
            'Platform levels as values',
            'Platform levels, one context',
            'All levels as values',
            'All levels, one context'
        ]),
        ...groups.map(({ label, runs }) =>
            toRow([
                label,
                ...toRate(runs, ({ captured }) => captured),
                ...toRate(runs, ({ platformUnnested }) => platformUnnested),
                ...toRate(runs, ({ fullyUnnested }) => fullyUnnested)
            ])
        ),
        ''
    ];
}

function toMessageLines({ label, runs }: MemberGroup): readonly string[] {
    const seconds = computeSum(runs.map(({ window }) => window.windowMs)) / 1000;
    const rows = DIRECTIONS.flatMap((direction) => {
        const messages = new Map<string, { count: number; byteLength: number; deflatedByteLength: number; }>();
        for (const message of runs.flatMap(({ member }) => member.directions[direction].messages)) {
            const key = `${message.topicId ?? '-'} | ${message.typeId}`;
            const total = messages.get(key) ?? { count: 0, byteLength: 0, deflatedByteLength: 0 };
            messages.set(key, {
                count: total.count + message.count,
                byteLength: total.byteLength + message.byteLength,
                deflatedByteLength: total.deflatedByteLength + message.deflatedByteLength
            });
        }
        return [...messages].toSorted(([, left], [, right]) => right.byteLength - left.byteLength)
            .map(([key, { count, byteLength, deflatedByteLength }]) =>
                toRow([
                    direction,
                    key,
                    (count / seconds).toFixed(2),
                    String(Math.round(byteLength / count)),
                    toKib(byteLength / seconds),
                    toKib(deflatedByteLength / seconds)
                ])
            );
    });
    return [
        `## Messages: ${label}`,
        '',
        ...toTableHead([
            'Direction',
            'Topic',
            'Type',
            'Per second',
            'Bytes each',
            'KiB/s (Measured)',
            'KiB/s, one context (Derived)'
        ]),
        ...rows,
        ''
    ];
}

function toMemberGroups(windows: readonly WireFigures[]): readonly MemberGroup[] {
    const runsByLabel = new Map<string, MemberRun[]>();
    for (const window of windows) {
        for (const member of window.members) {
            const label = `${window.workload} ${member.role}, ${window.compression}`;
            runsByLabel.set(label, [...runsByLabel.get(label) ?? [], { window, member }]);
        }
    }
    return [...runsByLabel].map(([label, runs]) => ({ label, runs }));
}

function toRates(runs: readonly MemberRun[], toBytes: (member: WireMemberFigures) => number): readonly number[] {
    return runs.map(({ window, member }) => toBytes(member) / (window.windowMs / 1000));
}

function formatRates(bytesPerSecond: readonly number[]): string {
    const mean = computeSum(bytesPerSecond) / bytesPerSecond.length;
    return bytesPerSecond.length === 1
        ? toKib(mean)
        : `${toKib(mean)} (${toKib(Math.min(...bytesPerSecond))}–${toKib(Math.max(...bytesPerSecond))})`;
}

function formatSpread(rates: readonly number[]): string {
    return rates.length === 1 ? 'one run' : formatDifference(Math.max(...rates), Math.min(...rates));
}

function formatBytesEach(exchanges: readonly WireHttpFigures[]): string {
    const count = computeSum(exchanges.map((exchange) => exchange.count));
    return count === 0
        ? '-'
        : String(Math.round(computeSum(exchanges.map(({ receivedBytes }) => receivedBytes)) / count));
}

function formatDifference(value: number, reference: number): string {
    return reference === 0 ? '-' : `${(100 * (value - reference) / reference).toFixed(1)}%`;
}

function toKib(byteLength: number): string {
    return (byteLength / 1024).toFixed(2);
}

function toTableHead(columns: readonly string[]): readonly string[] {
    return [toRow(columns), toRow(columns.map(() => '---'))];
}

function toRow(cells: readonly string[]): string {
    return `| ${cells.join(' | ')} |`;
}

function computeSum(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0);
}
