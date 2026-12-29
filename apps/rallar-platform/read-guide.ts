import { escapeText } from 'entities';
import { Window } from 'happy-dom';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import type { WebTarget } from '../../scripts/public-apps/read-web-targets.ts';
import { resolveConnectLesson, type ConnectLesson } from '../../scripts/public-apps/resolve-connect-lesson.ts';

import table from '../rallar-table/cloudflare.config.ts';
import config from './cloudflare.config.ts';
import { readLiveExample } from './read-live-example.ts';

const root = publicRoot(config.worker.name);

interface Guide {
    readonly allApps: string;
    readonly lesson: Lesson | undefined;
    readonly files: ReadonlyMap<string, string>;
}

interface Lesson {
    readonly entry: Example;
    readonly html: string;
    readonly summary: string;
    readonly markdown: string;
}

interface Example {
    readonly task: string;
    readonly capability: string;
    readonly canonical: string;
    readonly markdown: string;
    readonly environment: string;
    readonly limit: string;
    readonly revision: string;
    readonly verify: string;
}

export function readGuide(index: string, targets: readonly WebTarget[], tablePublished: boolean): Guide {
    const selected = resolveConnectLesson(index);
    const allApps = targets.some(({ app, worker }) => app === 'rallar-hub' && worker === 'rallar-hub')
        ? '<a href="' + publicRoot('rallar-hub') + '">All apps</a>'
        : '';
    const tableLink =
        tablePublished && targets.some(({ app, worker }) => app === 'rallar-table' && worker === table.worker.name)
            ? '<a href="' + publicRoot(table.worker.name) + '">Open Rallar Table</a>'
            : '';
    const navigation = [tableLink, allApps].filter(Boolean).join(' ');
    const lesson = selected
        ? readLesson(
            selected,
            readFileSync(new URL('./connect/index.html', import.meta.url), 'utf8')
                .replace(
                    '<!-- applications -->',
                    navigation ? '<nav aria-label="Applications">' + navigation + '</nav>' : ''
                )
        )
        : undefined;
    const pages = [root, root + 'agents/'];
    const files = new Map<string, string>();
    if (lesson) {
        files.set('/connect.md', lesson.markdown);
        pages.push(lesson.entry.canonical);
    }
    files.set('/examples.json', JSON.stringify(lesson ? [lesson.entry] : []));
    files.set('/robots.txt', 'User-agent: *\nAllow: /\nSitemap: ' + root + 'sitemap.xml\n');
    files.set(
        '/sitemap.xml',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
            pages.map((page) => '<url><loc>' + page + '</loc></url>').join('') + '</urlset>'
    );
    return { allApps, lesson, files };
}

export function readLesson(selected: ConnectLesson, template: string): Lesson {
    const content = template.replace('<!-- table-anchor -->', selected.tableAnchor).replace(
        '<!-- live-example -->',
        () => readLiveExample()
    );
    const revision = createHash('sha256').update(content).digest('hex').slice(0, 16);
    const html = content.replace('<!-- revision -->', revision);
    const facts = new Map<string, string>();
    const window = new Window({
        settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true }
    });
    const document = new window.DOMParser().parseFromString(html, 'text/html');
    const blocks = Array.from(
        document.querySelectorAll('main h1,main h2,main li,main p,main pre,nav[aria-label="Applications"] a'),
        (element) => {
            const tag = element.localName;
            const text = element.textContent;
            if (tag === 'a') {
                return '[' + text + '](' + element.getAttribute('href') + ')';
            }
            if (tag === 'pre') {
                return '```\n' + text + '\n```';
            }
            const prefix = tag === 'h1' ? '# ' : tag === 'h2' ? '## ' : tag === 'li' ? '- ' : '';
            const line = text.replace(/\s+/g, ' ').trim();
            if (element.id) {
                facts.set(element.id, line);
            }
            return prefix + escapeText(line);
        }
    );
    const task = document.querySelector('main h1')?.textContent.trim();
    const environment = facts.get('environment');
    const limit = facts.get('delivery');
    if (!task || !environment || !limit || !document.getElementById('verify')) {
        throw new Error('The public lesson must identify the task, prerequisites, delivery and verification.');
    }
    const canonical = root + selected.path;
    const entry = {
        task,
        capability: selected.capability,
        canonical,
        markdown: root + 'connect.md',
        environment,
        limit,
        revision,
        verify: canonical + '#verify'
    };
    const summary = '<h2><a href="/connect/">' + escapeText(task) + '</a></h2><p>' +
        escapeText(environment) + '</p><p>' + escapeText(limit) +
        '</p><nav><a href="/connect.md">Plain Markdown</a><a href="/connect/#verify">Verify behavior</a></nav>';
    return { entry, html, summary, markdown: blocks.join('\n\n') + '\n\n' + canonical + '\n' };
}
