import { useState } from 'react';

import { IdeaPicture } from '../../drawing/idea-picture.tsx';
import { LibraryGift } from '../../multiplayer/make-gift.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { downloadJson } from '../download-json.ts';
import type { LibraryVersion } from '../library-version.ts';
import { PlacementReview } from '../placement/placement-review.tsx';
import { UseCopy } from '../placement/use-copy.tsx';
import { versionHistory } from '../version-history.ts';
import { computeNextWorld } from './compute-next-world.ts';
import { PortraitCard, type CardProps } from './portrait-card.tsx';

interface LibraryCardProps extends CardProps {
    readonly head: LibraryVersion;
    readonly versions: LibraryVersion[];
}

function versionLabel(entry: LibraryVersion, previous: LibraryVersion | undefined, latest: boolean) {
    const { world } = entry;
    const prior = previous?.world;
    const delta = world.objects.length - (prior?.objects.length ?? 0);
    const change = !prior
        ? entry.parent ? 'Earliest available' : 'First save'
        : world.name !== prior.name
        ? 'Renamed'
        : delta !== 0
        ? (delta > 0 ? '+' : '') + delta + (Math.abs(delta) === 1 ? ' object' : ' objects')
        : world.terrain?.landscape !== prior.terrain?.landscape
        ? 'New landscape'
        : world.terrain?.weather !== prior.terrain?.weather
        ? 'Weather changed'
        : entry.description || world.name;
    return (latest ? 'Latest · ' : '') + change;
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

export function LibraryCard({ head, versions, actions, compact }: LibraryCardProps) {
    const [selected, select] = useState(head.id);
    const entries = versionHistory(head, versions);
    const entry = entries.find((version) => version.id === selected) ?? head;
    const { studio, save } = actions;
    const { world, status, busy, mode, pending } = studio.snapshot();

    const locked = status !== 'Saved' || busy || !!pending || mode === 'Play';
    const fork = head.parent && versions.some((item) => item.parent === head.parent && item.id !== head.id);
    const next = computeNextWorld(head, studio);
    return (
        <PortraitCard entry={entry} compact={compact}>
            {fork && <span>Separate copy · {head.id.slice(0, 6)}</span>}
            {entries.length > 1 && (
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
            )}
            <PlacementReview key={world.id} actions={actions} entries={entries} locked={locked} />
            <UseCopy key={entry.id + world.id} actions={actions} entry={entry} locked={locked} />
            {(entry.kind === 'Draft' || entry.kind === 'Creation') && entry.world.objects.length === 1 && (
                <LibraryGift key={entry.id} item={entry.world.objects[0]} />
            )}
            <button
                disabled={locked || !next || (head.kind === 'Game' && !world.game)}
                onClick={() => next && void save({ ...head, parent: head.id, world: next })}
            >
                Save next version
            </button>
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
        </PortraitCard>
    );
}
