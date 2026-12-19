import { Image, Play } from 'lucide-react';
import type { ReactNode } from 'react';

import type { Postcard } from '../controls/album/device-album.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../terrain/landscape-preview.tsx';
import { resolveSaveIdentity, useSaveRoster } from '../terrain/save-identity.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { HomeViewButton, Portrait, type useHomeViews } from './home-view.tsx';

interface PreviewProps {
    readonly card?: Postcard;
    readonly item?: WorldObject;
    readonly world: FjordWorld;
    readonly fallback: ReactNode;
}
function Preview({ card, item, world, fallback }: PreviewProps) {
    if (card) {
        return <Portrait card={card} />;
    }
    if (item && (item.sketch.grid.some(Boolean) || Object.keys(item.sketch.overrides).length)) {
        return <Thumbnail item={item} fit />;
    }
    return world.terrain ? <LandscapePreview terrain={world.terrain} /> : fallback;
}

interface ContinueProps {
    readonly resumeAdventure?: string;
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly enter: () => void;
}
export function Continue({ home, studio, enter, resumeAdventure }: ContinueProps) {
    const { mode, world, pending, draft, selected, worlds } = studio.snapshot();
    const item = mode === 'Draw'
        ? createObject(world, 'preview', { x: 0, z: 0 })
        : mode === 'Create'
        ? draft
        : pending ?? world.objects.find((object) => object.id === selected) ?? world.objects.at(-1);
    const name = savedWorldName(worlds, world);
    const cue = resumeAdventure ?? (mode === 'Build' && pending ? 'Place in world' : mode);
    const view = home.views?.get(world.id);
    const identity = resolveSaveIdentity(world, useSaveRoster(studio));
    const saved = !view?.landmark && !view?.portrait && mode !== 'Create' && mode !== 'Draw' && !pending
        ? identity
        : undefined;
    const preview = view?.landmark ?? saved?.item ?? item;
    const label = view?.landmark?.name ?? saved?.label;
    return (
        <div className="resume-row">
            <button
                className="primary resume"
                onClick={enter}
                aria-label="Continue"
                aria-description={[cue, name, label].filter(Boolean).join(' · ')}
            >
                <Preview card={view?.portrait} item={preview} world={world} fallback={<Play />} />
                <span>
                    Continue{label && (
                        <small>
                            <bdi>{label}</bdi>
                        </small>
                    )}
                    <small>
                        <bdi>{name}</bdi> · <span>{cue}</span>
                    </small>
                </span>
            </button>
            <HomeViewButton {...{ home, world, name }} />
        </div>
    );
}
interface RecentProjectsProps {
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly locked: boolean;
    readonly open: (id: string) => void;
}

export function RecentProjects({ home, studio, locked, open }: RecentProjectsProps) {
    const { worlds, world, draftSaveFailed, draftSaving, status } = studio.snapshot();
    const roster = useSaveRoster(studio);
    if (draftSaveFailed && status === 'Saved') {
        return (
            <div className="projects" role="alert">
                <button
                    className="warning"
                    disabled={draftSaving}
                    onClick={() => studio.retryWorkspace()}
                    aria-labelledby="retry-draft"
                    aria-describedby="retry-hint"
                >
                    <strong id="retry-draft">Retry draft save</strong>
                    <span id="retry-hint">Save before switching worlds</span>
                </button>
            </div>
        );
    }
    return (
        <section className="projects" aria-label="Recent projects">
            {worlds.slice(0, 3).map((slot) => {
                const name = savedWorldName(worlds, slot);
                const choice = home.views?.get(slot.id);
                const identity = choice?.landmark || choice?.portrait ? undefined : resolveSaveIdentity(slot, roster);
                const item = choice?.landmark ?? identity?.item;
                return (
                    <button
                        key={slot.id}
                        disabled={locked && slot.id !== world.id}
                        aria-label={'Open ' + name}
                        aria-description={identity?.label}
                        onClick={() => open(slot.id)}
                    >
                        <Preview card={choice?.portrait} item={item} world={slot} fallback={<Image />} />
                        <span>
                            {identity && <small className="save-badge">{identity.label}</small>}
                            <bdi>{name}</bdi>
                        </span>
                    </button>
                );
            })}
        </section>
    );
}
