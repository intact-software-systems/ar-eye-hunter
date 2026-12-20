import type { Route } from './routes.ts';

interface Observation extends Route {
    readonly size: string;
}

async function readTable(path: string) {
    const response = await fetch(path);
    if (!response.ok) {
        throw new Error('Could not load observed transitions');
    }
    const data = await response.text();
    return data.trimEnd().split(/\r?\n/);
}

export async function observedTransitions(): Promise<readonly Observation[]> {
    const [examples, samples] = await Promise.all([readTable('./owners.tsv'), readTable('./observations.tsv')]);
    const subjects = new Map<string, string>();
    for (const row of examples) {
        const [area, example, extra] = row.split('\t');
        if (!area || !example || extra !== undefined || subjects.has(example)) {
            throw new Error('Invalid example subject');
        }
        subjects.set(example, area);
    }
    return samples.map((row): Observation => {
        const fields = row.split('\t');
        const [from, action, to, project, size, count, example] = fields;
        if (
            fields.length !== 7 || fields.some((field) => !field.trim()) ||
            (project !== 'phone' && project !== 'tablet') || !/^\d+×\d+$/.test(size) || !/^[1-9]\d*$/.test(count)
        ) {
            throw new Error('Invalid observed transition');
        }
        const phone = project === 'phone';
        const engine = phone ? 'WebKit' : 'Chromium';
        return {
            area: subjects.get(example) ?? 'Unclassified',
            mode: 'Unclassified',
            from,
            action,
            to,
            size,
            device: phone ? 'Phone' : 'iPad',
            priority: 'Check',
            evidence: 'Unverified',
            work: 'Unknown',
            note: engine + ' · ' + size + ' · ' + count + ' observed. Example from ' + example,
            exit: 'Early screen sample only. Replay the example to check the final destination and the route back.'
        };
    });
}
