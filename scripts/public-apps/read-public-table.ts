import { existsSync, readFileSync } from 'node:fs';

import table from '../../apps/rallar-table/cloudflare.config.ts';
import { requireRecord } from '../../packages/shared/api/exact-object-decoding.ts';

import { publicRoot } from './public-root.ts';

interface PublicTable {
    readonly name: string;
    readonly description: string;
    readonly href: string;
}

export function readPublicTable(
    directory = new URL('../../apps/rallar-table/', import.meta.url)
): PublicTable | undefined {
    const navigation = readMetadata(new URL('public-navigation.json', directory));
    if (navigation?.published !== true) {
        return undefined;
    }

    const manifest = readMetadata(new URL('public/manifest.webmanifest', directory));
    // Only the root is reviewed. Never copy a room, invitation or other URL from the manifest.
    if (manifest?.start_url !== '/') {
        return undefined;
    }
    const { name, description } = manifest;
    if (typeof name !== 'string' || !name || typeof description !== 'string' || !description) {
        return undefined;
    }
    return { name, description, href: publicRoot(table.worker.name) };
}

function readMetadata(file: URL) {
    if (!existsSync(file)) {
        return undefined;
    }
    const source = readFileSync(file, 'utf8');
    try {
        return requireRecord(JSON.parse(source), 'Table publication metadata');
    }
    catch (error) {
        if (error instanceof SyntaxError || error instanceof TypeError) {
            return undefined;
        }
        throw error;
    }
}
