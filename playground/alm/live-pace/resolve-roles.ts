import type { TrialRun } from './run-live-pace.ts';

/** Who is weak and who sends, for a run whose weak player is the room's relay; any other run is unchanged. */
export function resolveRoles(run: TrialRun, neighbours: readonly (readonly number[])[]): TrialRun {
    if (run.weakRole !== 'relay') {
        return run;
    }
    const most = Math.max(...neighbours.map((ids) => ids.length));
    const relay = neighbours.findIndex((ids) => ids.length === most);
    const others = [...neighbours.keys()].filter((player) => player !== relay);
    const senders = others.toSorted((left, right) =>
        Number(neighbours[relay]!.includes(left)) - Number(neighbours[relay]!.includes(right)) || left - right
    ).slice(0, 2);
    return { ...run, paths: run.paths.map((path) => ({ ...path, player: relay })), senders: [relay, ...senders] };
}
