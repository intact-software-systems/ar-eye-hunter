import { useState } from 'react';

import {} from '../../rules/rule-editor.tsx';
import type { Studio } from '../../world/studio.ts';
import type { LibraryActions } from '../library-panel.tsx';
import { type LibraryVersion } from '../library-version.ts';
import { copyWorld } from './copy-world.ts';
import { externalReferences, requiresLinks } from './external-references.ts';
import {} from './placement-review.tsx';
import type { WorkingDraft } from '../working-drafts.ts';

export function UseCopy(
    { entry, actions, locked, draftLabel }: {
        draftLabel?: string;
        entry: LibraryVersion | WorkingDraft;
        actions: Pick<LibraryActions, 'studio' | 'message' | 'close'>;
        locked: boolean;
    }
) {
    const [links, setLinks] = useState(new Map<string, string>());
    const { studio, close, message } = actions;
    const missing = externalReferences(entry.world);
    function useCopy(entry: LibraryVersion) {
        const result = copyWorld(entry.world, links, () => studio.nextId());
        if (!result.right) {
            message(result.left!);
            return;
        }
        if (entry.kind === 'Collection' || entry.kind === 'Creation' || entry.kind === 'Draft') {
            if (entry.kind === 'Collection') {
                studio.beginCollection(result.right.objects);
            }
            else {
                studio.beginCopy({ ...result.right.objects[0], libraryVersion: entry.id });
            }
            if (!studio.snapshot().pending) {
                message(studio.snapshot().notice);
                return;
            }
        }
        else {
            void studio.files.switchWorld(result.right);
        }
        close();
    }
    function link(id: string, value: string) {
        const next = new Map(links);
        for (const key of next.keys()) {
            if (key.startsWith(id + '/')) {
                next.delete(key);
            }
        }
        next.set(id, value);
        setLinks(next);
    }
    return (
        <>
            {missing.length > 0 && (
                <small>Choose object to reconnect each missing link. Linked actions stay disabled until then.</small>
            )}
            {missing.map((ref) => (
                <label key={ref}>
                    Choose {ref.includes('/') ? 'clip' : 'target'} · {ref}
                    <select value={links.get(ref) ?? ''} onChange={(event) => link(ref, event.target.value)}>
                        <option value="">Select…</option>
                        {targets(studio, ref, links).map((target) => (
                            <option key={target.id} value={target.id}>{target.name}</option>
                        ))}
                    </select>
                </label>
            ))}
            {(entry.kind === 'Draft' || entry.kind === 'Autosave') && studio.snapshot().mode !== 'Play' && (
                <button
                    disabled={locked || requiresLinks(entry.world, links)}
                    onClick={() => {
                        const issue = studio.openDraftCopy(entry, links);
                        if (issue) {
                            message(issue);
                        }
                        else {
                            close();
                        }
                    }}
                >
                    {entry.kind === 'Autosave' ? 'Edit autosaved copy' : 'Edit a copy'}
                </button>
            )}
            {entry.kind !== 'Autosave' && (
                <button
                    className="primary"
                    disabled={locked || requiresLinks(entry.world, links)}
                    onClick={() => useCopy(entry)}
                >
                    {entry.kind === 'Draft'
                        ? draftLabel ?? 'Place draft copy'
                        : entry.kind === 'Creation' || entry.kind === 'Collection'
                        ? 'Place a copy'
                        : 'Open a copy'}
                </button>
            )}
        </>
    );
}
function targets(studio: Studio, ref: string, links: Map<string, string>) {
    const objects = studio.snapshot().world.objects;
    if (!ref.includes('/')) {
        return objects;
    }
    return objects.find((item) => item.id === links.get(ref.split('/')[0]))?.parts?.filter((part) => part.clip) ?? [];
}
