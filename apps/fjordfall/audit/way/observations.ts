import type { Route } from './routes.ts';

interface Observation extends Route {
    readonly size: string;
}

export async function observedTransitions(): Promise<readonly Observation[]> {
    const response = await fetch('./observations.tsv');
    if (!response.ok) {
        throw new Error('Could not load observed transitions');
    }
    const data = await response.text();
    return data.trimEnd().split(/\r?\n/).map((row): Observation => {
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
