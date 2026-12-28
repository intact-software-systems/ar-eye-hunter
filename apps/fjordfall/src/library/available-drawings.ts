import { useEffect, useState } from 'react';
import type { WorldObject } from '../world/fjord-world.ts';
import { portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { versionHeads } from './library-version.ts';

export interface DrawingChoice {
    readonly label: string;
    readonly item: WorldObject;
}

export interface SavedDrawing extends DrawingChoice {
    readonly source: string;
}

export function useAvailableDrawings(studio: Studio) {
    const [library, load] = useState<Awaited<ReturnType<typeof availableDrawings>>>();
    useEffect(() => {
        let current = true;
        void availableDrawings(studio).then((result) => {
            if (current) {
                load(result);
            }
        });
        return () => {
            current = false;
        };
    }, [studio]);
    return library;
}

async function availableDrawings(studio: Studio) {
    const { world, worlds } = studio.snapshot();
    const choices: SavedDrawing[] = [];
    function add(item: WorldObject, source: string) {
        choices.push({ item, source, label: item.name + ' · ' + source });
    }
    function list(notice = '') {
        return { choices, notice };
    }
    for (const slot of [world, ...worlds.filter((entry) => entry.id !== world.id)]) {
        for (const item of slot.objects) {
            add(item, portalLabel(slot, worlds));
        }
    }
    try {
        const result = await studio.files.readVersions();
        if (!result.right) {
            return list(result.left);
        }
        for (const entry of versionHeads(result.right)) {
            if (entry.kind === 'World' || entry.kind === 'Game') {
                continue;
            }
            for (const item of entry.world.objects) {
                add(item, entry.folder);
            }
        }
        const { drafts, incomplete } = await studio.files.readWorkingDrafts(result.right);
        for (const draft of drafts) {
            if (draft.world.id === world.id) {
                continue;
            }
            const item = draft.world.objects[0];
            add(item, 'Draft in ' + draft.origin);
        }
        return list(incomplete ? 'Some drafts could not be opened.' : '');
    }
    catch {
        return list('Some saved drawings could not be opened.');
    }
}
