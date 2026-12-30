// node judge.ts <condition> [ways, for example AHNW]: means over five seeds and the paired difference from the first way, with a 95 % range.
// Reads `<BENCH_WORK>/out/<condition>-<way>-<seed>.json`. Only messages sent while the condition holds are counted.
import { existsSync, readFileSync } from 'node:fs';

const OUT = `${process.env.BENCH_WORK ?? '/tmp/live-over-server'}/out`, SEEDS = [1, 2, 3, 4, 5];
const mean = (x: readonly number[]) => x.reduce((s, y) => s + y, 0) / x.length;
type Figures = Record<string, number>;

function readRun(path: string): Figures {
    const d = JSON.parse(readFileSync(path, 'utf8')),
        from = d.mark.bad,
        to = d.mark.free,
        r = d.records,
        w = d.weak,
        o = d.other;
    const vanished = d.config.vanish ? d.bad : -1, seconds = (to - from) / 1000;
    const got: Map<string, [number, string]>[] = r.map(() => new Map());
    let duplicates = 0;
    r.forEach((x: any, i: number) => {
        for (const [k, t, c] of x.arrivals) {
            got[i]!.has(k) ? duplicates++ : got[i]!.set(k, [t, c]);
        }
    });
    const sent = (who: number, kind: string, a = from, b = to) =>
        r[who].sends.filter((s: any) => s.k.split('/')[1] === kind && s.t >= a && s.t < b);
    const receivers = (who: number) =>
        r.map((_: unknown, i: number) => i).filter((i: number) => i !== who && i !== vanished);
    const share = (who: number, kind: string, a = from, b = to) => {
        const copies = sent(who, kind, a, b).flatMap((s: any) =>
            receivers(who).map((i: number) => ({ at: s.t, got: got[i]!.get(s.k) }))
        );
        const part = (f: (c: any) => boolean) => copies.filter(f).length;
        return {
            inTime: 100 * part((c) => c.got && c.got[0] - c.at <= 1000) / copies.length,
            server: 100 * part((c) => c.got?.[1] === 'ws') / copies.length,
            missed: part((c) => !c.got)
        };
    };
    const ages = [w, o].flatMap((q) =>
        sent(q, 'live').flatMap((s: any) =>
            receivers(q).flatMap((i: number) => got[i]!.has(s.k) ? [got[i]!.get(s.k)![0] - s.t] : [])
        )
    );
    const falseFailures =
        [w, o].flatMap((q) =>
            r[q].sends.filter((s: any) =>
                s.k.split('/')[1] !== 'live' && s.t >= from && s.t < to && ['failed', 'expired'].includes(s.state) &&
                receivers(q).every((i: number) => got[i]!.has(s.k))
            )
        ).length;
    const own = share(w, 'live'), command = share(w, 'command'), f = d.stats.free, b = d.stats.bad;
    const figures: Figures = {
        'live in 1 s %': own.inTime,
        'live over server %': own.server,
        'other live in 1 s %': share(o, 'live').inTime,
        'command in 1 s %': command.inTime,
        'command missed': command.missed + share(o, 'command').missed,
        'rtc missed': share(w, 'rtconly').missed + share(o, 'rtconly').missed,
        duplicates: duplicates,
        'false failures': falseFailures,
        'mean age ms': ages.length ? mean(ages) : 0,
        'live over server before %': share(w, 'live', 0, from).server,
        'server ms/s': (f.api + f.pg - b.api - b.pg) / seconds
    };
    if (d.config.cut) {
        figures['live in the silence %'] = share(w, 'live', from + d.config.cut[0], from + d.config.cut[1]).inTime;
    }
    if (d.rows) {
        ['inserted', 'updated', 'deleted'].forEach((name, j) => {
            figures[`rows ${name}/s`] = Object.entries<number[]>(d.rows.after).reduce((s, [t, n]) =>
                s + n[j]! - (d.rows.before[t]?.[j] ?? 0), 0) / seconds;
        });
    }
    return figures;
}
const condition = process.argv[2]!,
    ways = [...(process.argv[3] ?? 'AHNW')].filter((w) =>
        SEEDS.every((s) => existsSync(`${OUT}/${condition}-${w}-${s}.json`))
    );
const runs = Object.fromEntries(ways.map((w) => [w, SEEDS.map((s) => readRun(`${OUT}/${condition}-${w}-${s}.json`))]));
for (const name of Object.keys(runs[ways[0]!]?.[0] ?? {})) {
    const figures = ways.map((w) => `${w} ${mean(runs[w]!.map((r) => r[name]!)).toFixed(1)}`);
    const differences = ways.slice(1).map((w) => {
        const d = runs[w]!.map((r, i) => r[name]! - runs[ways[0]!]![i]![name]!),
            m = mean(d),
            range = 2.776 * Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / 4 / 5);
        return `${w}-${ways[0]} ${m.toFixed(1)} ±${range.toFixed(1)}${
            Math.abs(m) > range && range > 0 ? ' clear' : ''
        }`;
    });
    console.log(name.padEnd(26), figures.join('  '), '|', differences.join(' | '));
}
