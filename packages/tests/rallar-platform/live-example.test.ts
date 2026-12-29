import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

import { readGuide, readLesson } from '../../../apps/rallar-platform/read-guide.ts';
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

it('withdraws a removed recipe from the task, agent links, index and sitemap together', () => {
    const result = readGuide('', []);
    expect(result.lessons.size).toBe(0);
    expect(result.files.get('/examples.json')).toBe('[]');
    for (const body of result.files.values()) {
        expect(body).not.toContain('/connect/');
    }
});

it('keeps markup inert in prose and preserves literal TypeScript inside fenced code', () => {
    const lesson = readLesson(
        { capability: 'test', path: 'connect/' },
        `<main><h1>Read &lt;script&gt;</h1>
        <p id="environment">A <code title="x > y">checkout</code></p>
        <p id="delivery">Do not run &lt;script&gt;</p>
        <pre><code>room&lt;Pose&gt;</code></pre><h2 id="verify">Check</h2></main>`
    );
    expect(lesson.entry.environment).toBe('A checkout');
    expect(lesson.summary).not.toContain('<script>');
    expect(lesson.markdown).toContain('&lt;script&gt;');
    expect(lesson.markdown).toContain('room<Pose>');
});

it('keeps the room lesson when either public destination is unavailable', () => {
    const index = readFileSync(new URL('../../../examples/README.md', import.meta.url), 'utf8');
    const table = { app: 'rallar-table', worker: 'rallar-table' };
    const hub = { app: 'rallar-hub', worker: 'rallar-hub' };
    const published = readGuide(index, [table, hub]);
    for (const body of [published.lessons.get('/connect/')?.html, published.files.get('/connect.md')]) {
        expect(body).toContain('https://rallar-table.intact-software-systems.workers.dev/');
        expect(body).toContain('https://rallar-hub.intact-software-systems.workers.dev/');
    }
    for (
        const guide of [readGuide(index, [hub]), readGuide(index, [{ ...table, worker: 'unknown' }]), readGuide(index, [{ ...table, worker: 'invalid/name' }])]
    ) {
        for (const body of [guide.lessons.get('/connect/')?.html, ...guide.files.values()]) {
            expect(body).not.toContain('rallar-table.intact-software-systems.workers.dev');
        }
        expect(guide.lessons.get('/connect/')?.html).toContain('Connect two browsers');
        expect(guide.lessons.get('/connect/')?.markdown).toContain('superseded');
    }
    expect(readGuide(index, [table]).lessons.get('/connect/')?.html).not.toContain('All apps');
});

it.each([
    [undefined, '/'],
    ['{"published":false}', '/'],
    ['{"published":"true"}', '/'],
    ['{"published":true}', '/join/123'],
    ['{"published":true}', '/?join=123'],
    ['{"published":true}', 'https://example.org/']
])('omits Table for navigation %s and manifest start %s', (navigation, start) => {
    const directory = mkdtempSync(join(tmpdir(), 'table-'));
    try {
        if (navigation) {
            writeFileSync(join(directory, 'public-navigation.json'), navigation);
        }
        mkdirSync(join(directory, 'public'));
        const manifest = { name: 'Table', description: 'Board games', start_url: start };
        writeFileSync(join(directory, 'public/manifest.webmanifest'), JSON.stringify(manifest));
        const table = { app: 'rallar-table', worker: 'rallar-table' };
        const index = readFileSync(new URL('../../../examples/README.md', import.meta.url), 'utf8');
        const guide = readGuide(index, [table], pathToFileURL(directory + '/'));
        for (const body of [guide.lessons.get('/connect/')?.html, guide.files.get('/connect.md')]) {
            expect(body).toContain('Connect two browsers');
            expect(body).not.toContain('Open Rallar Table');
        }
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
