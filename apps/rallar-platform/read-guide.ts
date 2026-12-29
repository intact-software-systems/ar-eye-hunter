import { escapeText } from 'entities';
import { Window, type Element } from 'happy-dom';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import { readPublicTable } from '../../scripts/public-apps/read-public-table.ts';
import type { WebTarget } from '../../scripts/public-apps/read-web-targets.ts';
import { resolveConnectLesson } from '../../scripts/public-apps/resolve-connect-lesson.ts';

import tableConfig from '../rallar-table/cloudflare.config.ts';
import config from './cloudflare.config.ts';
import { readDeadlineExample } from './read-deadline-example.ts';
import { readLiveExample } from './read-live-example.ts';

interface Guide {
    readonly allApps: string;
    readonly lessons: ReadonlyMap<string, Lesson>;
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

const root = publicRoot(config.worker.name);

export function readGuide(
    index: string,
    targets: readonly WebTarget[],
    tableDirectory = new URL('../rallar-table/', import.meta.url)
): Guide {
    const selected = resolveConnectLesson(index);
    const allApps = targets.some(({ app, worker }) => app === 'rallar-hub' && worker === 'rallar-hub')
        ? '<a href="' + publicRoot('rallar-hub') + '">All apps</a>'
        : '';
    const browserListed = /^- \[[^\]]+\]\(\.\/browser-startup-room\/README\.md\)/m.test(index);
    const tableLink = selected && browserListed ? readTableLink(tableDirectory, targets) : '';
    const navigation = [tableLink, allApps].filter(Boolean).join(' ');
    const lessons = new Map<string, Lesson>();
    if (selected) {
        const template = readFileSync(new URL('./connect/index.html', import.meta.url), 'utf8')
            .replace(
                '<!-- applications -->',
                navigation ? '<nav aria-label="Applications">' + navigation + '</nav>' : ''
            )
            .replace(
                /<!-- table-start -->[\s\S]*?<!-- table-end -->/,
                (section) =>
                    tableLink
                        ? section
                        : '<p id="<!-- table-anchor -->">A room link identifies a destination. The server checks admission.</p>'
            )
            .replace('<!-- table-anchor -->', selected.tableAnchor)
            .replace('<!-- live-example -->', () => readLiveExample());
        lessons.set('/connect/', readLesson(selected, template));
    }
    const deadline = index.match(/^- \[([^\]]+)\]\(\.\/shared-deadline-poll\/README\.md\)/m);
    const example = deadline && browserListed && readDeadlineExample();
    if (deadline && example) {
        const template = readFileSync(new URL('./deadline/index.html', import.meta.url), 'utf8')
            .replace('<!-- clock -->', () => example.clock)
            .replace('<!-- countdown -->', () => example.countdown)
            .replace('<!-- delivery -->', () => example.delivery)
            .replace('<!-- authority -->', () => example.authority);
        lessons.set('/deadline/', readLesson({ capability: deadline[1], path: 'deadline/' }, template));
    }
    return { allApps, lessons, files: toGuideFiles(lessons) };
}

// Review the Friend flow against a successful Table deployment before changing this digest.
function readTableLink(directory: URL, targets: readonly WebTarget[]): string {
    const table = readPublicTable(directory);
    if (!table || !targets.some(({ app, worker }) => app === 'rallar-table' && worker === tableConfig.worker.name)) {
        return '';
    }

    const browser = new URL('../../examples/browser-startup-room/README.md', import.meta.url);
    const room = new URL('src/table-room.ts', directory);
    const invitation = new URL('src/read-invitation.ts', directory);
    const check = new URL('tests/read-invitation.test.ts', directory);
    if (!existsSync(browser) || !existsSync(room) || !existsSync(invitation) || !existsSync(check)) {
        return '';
    }
    const recipe = readFileSync(browser, 'utf8').replaceAll('\r\n', '\n')
        .match(/const rotated = await rallar\.rooms\.rotateJoinCode[\s\S]*?\n}\);/)?.[0];
    const creation = readFileSync(room, 'utf8').replaceAll('\r\n', '\n')
        .match(/export async function openRoom[\s\S]*?\nfunction readPlayerCount/)?.[0];
    const admission = readFileSync(invitation, 'utf8').replaceAll('\r\n', '\n')
        .match(/export function readInvitation\([\s\S]*?\n}/)?.[0];
    if (!recipe || !creation || !admission) {
        return '';
    }
    const test = readFileSync(check, 'utf8').replaceAll('\r\n', '\n');
    const reviewed = createHash('sha256').update(creation + admission + test + recipe).digest('hex') ===
        '11e6aeaf11da600f5c891d0a0d4780ede6c1079c2725e6fee48f02c98144ab58';
    return reviewed ? '<a href="' + table.href + '">Open Rallar Table</a>' : '';
}

function toGuideFiles(lessons: ReadonlyMap<string, Lesson>): ReadonlyMap<string, string> {
    const pages = [root, root + 'agents/'];
    const files = new Map<string, string>();
    const entries: Example[] = [];
    for (const lesson of lessons.values()) {
        files.set(new URL(lesson.entry.markdown).pathname, lesson.markdown);
        pages.push(lesson.entry.canonical);
        entries.push(lesson.entry);
    }
    files.set('/examples.json', JSON.stringify(entries));
    files.set('/robots.txt', 'User-agent: *\nAllow: /\nSitemap: ' + root + 'sitemap.xml\n');
    files.set(
        '/sitemap.xml',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
            pages.map((page) => '<url><loc>' + page + '</loc></url>').join('') + '</urlset>'
    );
    return files;
}

export function readLesson(selected: { readonly path: string; readonly capability: string; }, content: string): Lesson {
    const revision = createHash('sha256').update(content).digest('hex').slice(0, 16);
    const html = content.replace('<!-- revision -->', revision);
    const window = new Window({
        settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true }
    });
    const document = new window.DOMParser().parseFromString(html, 'text/html');
    const blocks = Array.from(
        document.querySelectorAll('main h1,main h2,main li,main p,main pre,nav[aria-label="Applications"] a'),
        toMarkdownBlock
    );
    const task = document.querySelector('main h1')?.textContent.trim();
    const environment = document.getElementById('environment')?.textContent.replace(/\s+/g, ' ').trim();
    const limit = document.getElementById('delivery')?.textContent.replace(/\s+/g, ' ').trim();
    if (!task || !environment || !limit || !document.getElementById('verify')) {
        throw new Error('The public lesson must identify the task, prerequisites, delivery and verification.');
    }
    const canonical = root + selected.path;
    const entry = {
        task,
        capability: selected.capability,
        canonical,
        markdown: canonical.slice(0, -1) + '.md',
        environment,
        limit,
        revision,
        verify: canonical + '#verify'
    };
    const summary = '<h2><a href="/' + selected.path + '">' + escapeText(task) + '</a></h2><p>' +
        escapeText(environment) + '</p><p>' + escapeText(limit) +
        '</p><nav><a href="' + new URL(entry.markdown).pathname + '">Plain Markdown</a><a href="/' + selected.path +
        '#verify">Verify behavior</a></nav>';
    return { entry, html, summary, markdown: blocks.join('\n\n') + '\n\n' + canonical + '\n' };
}

function toMarkdownBlock(element: Element): string {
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

    return prefix + escapeText(line);
}
