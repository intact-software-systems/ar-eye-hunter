import { decodeHTML, escapeText } from 'entities';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import config from './cloudflare.config.ts';
import { readLiveExample } from './read-live-example.ts';

const root = publicRoot(config.worker.name);

export function readGuide(index: string) {
    const selected = index.match(/^- \[([^\]]+)\]\(\.\/room-live-channel\/README\.md\)/m);
    const lesson = selected ? readLesson(selected[1]) : undefined;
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
    return { lesson, files };
}

function readLesson(capability: string) {
    const template = readFileSync(new URL('./connect/index.html', import.meta.url), 'utf8');
    const content = template.replace('<!-- live-example -->', () => readLiveExample());
    const revision = createHash('sha256').update(content).digest('hex').slice(0, 16);
    const html = content.replace('<!-- revision -->', revision);
    const facts = new Map<string, string>();
    const blocks = Array.from(html.matchAll(/<(h1|h2|li|p|pre)\b[^>]*>([\s\S]*?)<\/\1>/g), ([element, tag, body]) => {
        const text = decodeHTML(body.replace(/<[^>]+>/g, ''));
        if (tag === 'pre') {
            return '```\n' + text + '\n```';
        }
        const prefix = tag === 'h1' ? '# ' : tag === 'h2' ? '## ' : tag === 'li' ? '- ' : '';
        const line = prefix + text.replace(/\s+/g, ' ').trim();
        const id = element.match(/^<p id="([^"]+)"/)?.[1];
        if (id) {
            facts.set(id, line);
        }
        return line;
    });
    const task = blocks[0]?.slice(2);
    const environment = facts.get('environment');
    const limit = facts.get('delivery');
    if (!task || !environment || !limit || !html.includes('id="verify"')) {
        throw new Error('The public lesson must identify the task, prerequisites, delivery and verification.');
    }
    const canonical = root + 'connect/';
    const entry = {
        task,
        capability,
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
