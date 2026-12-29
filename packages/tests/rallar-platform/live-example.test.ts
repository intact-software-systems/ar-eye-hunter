import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { readLiveExample, selectLiveExample } from '../../../apps/rallar-platform/read-live-example.ts';

it('publishes only the reviewed TypeScript excerpt as escaped text', () => {
    const excerpt = readLiveExample();
    expect(excerpt).toContain('room&lt;Pose&gt;');
    expect(excerpt).toContain('purpose: \'live\'');
    expect(excerpt).not.toContain('const unsubscribe');
});

it('fails closed on missing boundaries and unreviewed edits within the excerpt', () => {
    const source = readFileSync(new URL('../../../examples/room-live-channel/README.md', import.meta.url), 'utf8');
    expect(() => selectLiveExample(source.replace('const unsubscribe', 'const stop'))).toThrow(/Review/);
    expect(() => selectLiveExample(source.replace('cadenceMs: 50', 'cadenceMs: 10'))).toThrow(/Review/);
});

it('withdraws a removed recipe from the task, agent links, index and sitemap together', async () => {
    const { readGuide } = await import('../../../apps/rallar-platform/read-guide.ts');
    const result = readGuide('');
    expect(result.lesson).toBeUndefined();
    expect(result.files.get('/examples.json')).toBe('[]');
    for (const body of result.files.values()) {
        expect(body).not.toContain('/connect/');
    }
});
