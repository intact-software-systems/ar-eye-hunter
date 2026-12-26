import { useState } from 'react';

import { IdeaPicture } from '../../drawing/idea-picture.tsx';
import { LibraryGift } from '../../multiplayer/make-gift.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { portalLabel } from '../../world/studio-view.ts';
import { downloadJson } from '../download-json.ts';
import type { LibraryVersion } from '../library-version.ts';
import { PlacementReview } from '../placement/placement-review.tsx';
import { UseCopy } from '../placement/use-copy.tsx';
import { versionHistory } from '../version-history.ts';
import { computeNextWorld } from './compute-next-world.ts';
import type { LibraryActions } from './library-panel.tsx';
import { PortraitCard, type CardProps } from './portrait-card.tsx';

interface LibraryLocations {
    readonly residents: WorldObject[];
    readonly location: string | undefined;
}

interface LibraryCardProps extends CardProps {
    readonly head: LibraryVersion;
    readonly galleryNumber: number | undefined;
    readonly versions: LibraryVersion[];
}

function versionLabel(entry: LibraryVersion, previous: LibraryVersion | undefined, latest: boolean) {
    const { world } = entry;
    const prior = previous?.world;
    const prefix = latest ? 'Latest · ' : '';
    if (!prior) {
        return prefix + (entry.parent ? 'Earliest available' : 'First save');
    }
    if (world.name !== prior.name) {
        return prefix + 'Renamed';
    }
    const delta = world.objects.length - prior.objects.length;
    if (delta) {
        return prefix + (delta > 0 ? '+' : '') + delta + (Math.abs(delta) === 1 ? ' object' : ' objects');
    }
    if (world.terrain?.landscape !== prior.terrain?.landscape) {
        return prefix + 'New landscape';
    }
    if (world.terrain?.weather !== prior.terrain?.weather) {
        return prefix + 'Weather changed';
    }
    return prefix + (entry.description || world.name);
}

function ThenAndNow({ entries, entry }: { readonly entries: LibraryVersion[]; readonly entry: LibraryVersion; }) {
    const first = entries[entries.length - 1];
    const drawing = first.kind === 'Draft' ? first.world.sketch : first.world.objects[0].sketch;
    return (
        <div role="group" aria-label="Then and now" className="then-and-now">
            <small>
                <IdeaPicture drawing={drawing} />
                {first.parent ? 'Earliest' : 'First drawing'}
            </small>
            <small>
                <Thumbnail item={entry.world.objects[0]} fit />Version {entries.length - entries.indexOf(entry)}
            </small>
            <small>
                <Thumbnail item={entries[0].world.objects[0]} fit />Latest
            </small>
        </div>
    );
}

export function LibraryCard({ head, versions, actions, compact, galleryNumber }: LibraryCardProps) {
    const [selected, select] = useState(head.id);
    const entries = versionHistory(head, versions);
    const entry = entries.find((version) => version.id === selected) ?? head;
    const { studio, save } = actions;
    const view = studio.snapshot();
    const { world, status, busy, mode, pending } = view;

    const locked = status !== 'Saved' || busy || !!pending || mode === 'Play';
    const fork = head.parent && versions.some((item) => item.parent === head.parent && item.id !== head.id);
    const next = computeNextWorld(head, studio);
    const drawing = entry.kind === 'Draft' || entry.kind === 'Creation';
    const { residents, location } = computeLocations(studio, drawing, entries);
    return (
        <PortraitCard
            entry={entry}
            compact={compact}
            galleryNumber={entry === head ? galleryNumber : undefined}
            location={location}
            tools={<DrawingTools entry={entry} save={save} />}
        >
            {residents.length > 0 && (
                <PlacementReview
                    key={world.id}
                    actions={actions}
                    entries={entries}
                    locked={locked}
                    linked={residents}
                />
            )}
            <UseCopy
                key={entry.id + world.id}
                actions={actions}
                entry={entry}
                locked={locked}
                placed={residents.length > 0}
            />
            {fork && <span>Separate copy · {head.id.slice(0, 6)}</span>}
            {entries.length > 1 && <VersionPicker entries={entries} entry={entry} select={select} save={save} />}
            {next && (
                <button
                    disabled={locked || (head.kind === 'Game' && !world.game)}
                    onClick={() => void save({ ...head, parent: head.id, world: next })}
                >
                    Save next version
                </button>
            )}
            {!drawing && <FileActions entry={entry} save={save} />}
        </PortraitCard>
    );
}

function computeLocations(
    studio: LibraryActions['studio'],
    drawing: boolean,
    entries: LibraryVersion[]
): LibraryLocations {
    if (!drawing || studio.room) {
        return { residents: [], location: undefined };
    }
    const { world, worlds } = studio.snapshot();
    const ids = new Set(entries.map((version) => version.id));
    const linked = (item: WorldObject) => !!item.libraryVersion && ids.has(item.libraryVersion);
    const residents = world.objects.filter(linked);
    const locations = residents.length ? [portalLabel(world, worlds)] : [];
    for (const slot of worlds) {
        if (slot.id !== world.id && slot.objects.some(linked)) {
            locations.push(portalLabel(slot, worlds));
        }
    }
    const visit = !residents.length && locations.length
        ? '. Open Home → Play → My worlds to visit.'
        : '';
    return { residents, location: locations.length ? 'Lives in ' + locations.join(', ') + visit : 'Not placed yet' };
}

interface VersionPickerProps extends FileActionsProps {
    readonly entries: LibraryVersion[];
    readonly select: (id: string) => void;
}

function VersionPicker({ entries, entry, select, save }: VersionPickerProps) {
    const head = entries[0];
    return (
        <>
            <small>{entries.length} versions</small>
            <select aria-label="Past version" value={entry.id} onChange={(event) => select(event.target.value)}>
                {entries.map((version, index) => (
                    <option key={version.id} value={version.id}>
                        {entries.length - index} · {versionLabel(version, entries[index + 1], index === 0)}
                    </option>
                ))}
            </select>
            {head !== entry && (head.kind === 'Draft' || head.kind === 'Creation') && (
                <ThenAndNow entries={entries} entry={entry} />
            )}
            {head !== entry && (
                <button onClick={() => void save({ ...entry, parent: head.id })}>Restore as new version</button>
            )}
        </>
    );
}

interface FileActionsProps {
    readonly entry: LibraryVersion;
    readonly save: LibraryActions['save'];
}

function DrawingTools({ entry, save }: FileActionsProps) {
    const [open, show] = useState(false);
    return (
        <>
            <button aria-expanded={open} onClick={() => show(!open)}>Copies, gifts &amp; files</button>
            {open && (
                <section aria-label="Copies, gifts & files">
                    <LibraryGift key={entry.id} item={entry.world.objects[0]} />
                    <FileActions entry={entry} save={save} />
                </section>
            )}
        </>
    );
}

function FileActions({ entry, save }: FileActionsProps) {
    return (
        <>
            <button
                onClick={() =>
                    void save({
                        ...entry,
                        parent: '',
                        world: { ...entry.world, name: entry.world.name.slice(0, 42) + ' copy' }
                    })}
            >
                Duplicate in library
            </button>
            <button onClick={() => downloadJson(entry.world.name + '.library.json', JSON.stringify(entry))}>
                Export library file
            </button>
        </>
    );
}
