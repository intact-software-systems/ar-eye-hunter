import type { RallarCrdtDocumentScope, RallarCrdtTransportStrategy } from './crdt-types.ts';

export type RallarCrdtMetricName =
    | 'crdt.local.apply.ms'
    | 'crdt.merge.replay.ms'
    | 'crdt.convergence.ms'
    | 'crdt.pending.age.ms'
    | 'crdt.pending.failed.count'
    | 'crdt.dependency.blocked.count'
    | 'crdt.server.append.ms'
    | 'crdt.server.append.rejected.count'
    | 'crdt.sync.bytes'
    | 'crdt.catchup.page.count'
    | 'crdt.snapshot.bytes'
    | 'crdt.snapshot.age.ms'
    | 'crdt.update_log.count'
    | 'crdt.rtc.fallback.count';

export interface RallarCrdtMetricEvent {
    readonly name: RallarCrdtMetricName;
    readonly value: number;
    readonly atEpochMs: number;
    readonly documentKey?: string;
    readonly tags?: Readonly<Record<string, string>>;
}

export interface RallarCrdtMetricsSink {
    readonly record: (event: RallarCrdtMetricEvent) => void | Promise<void>;
}

export class InMemoryRallarCrdtMetricsSink implements RallarCrdtMetricsSink {
    private readonly recorded: RallarCrdtMetricEvent[] = [];

    public record(event: RallarCrdtMetricEvent): void {
        this.recorded.push(event);
    }

    public events(): readonly RallarCrdtMetricEvent[] {
        return [...this.recorded];
    }

    public count(name: RallarCrdtMetricName): number {
        return this.recorded.filter((event) => event.name === name).length;
    }
}

export interface RallarCrdtTransportMetricTagsInput {
    readonly transport?: RallarCrdtTransportStrategy;
    readonly scope?: RallarCrdtDocumentScope;
    readonly status?: string;
    readonly reason?: string;
}

export function toRallarCrdtTransportMetricTags(
    input: RallarCrdtTransportMetricTagsInput
): Readonly<Record<string, string>> {
    return Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined) as [string, string][]
    );
}
