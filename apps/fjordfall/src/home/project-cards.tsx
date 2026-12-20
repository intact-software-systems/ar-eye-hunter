import { Image, Play } from 'lucide-react';
import type { ReactNode } from 'react';

import type { Postcard } from '../controls/album/device-album.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import { challengeName } from '../games/creative/challenge.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../terrain/landscape-preview.tsx';
import { resolveSaveIdentity, useSaveRoster } from '../terrain/save-identity.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import type { StudioView } from '../world/studio-view.ts';
import {
    HomeViewButton,
    Portrait,
    type useHomeViews
} from './home-view.tsx';

interface PreviewProps {
    readonly card?: Postcard;
    readonly item?: WorldObject;
    readonly world: FjordWorld;
    readonly fallback: ReactNode;
}
function hasMarks(sketch: Sketch) {
    return sketch.grid.some(Boolean) || Object.keys(sketch.overrides).length > 0;
}

function Preview({ card, item, world, fallback }: PreviewProps) {
    if (card) {
        return <Portrait card={card} />;
    }
    if (item && hasMarks(item.sketch)) {
        return <Thumbnail item={item} fit />;
    }
    return world.terrain ? <LandscapePreview terrain={world.terrain} /> : fallback;
}

interface ContinueProps {
    readonly resumeCue?: string;
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly resume: () => void;
}
export function Continue({ home, studio, resume, resumeCue }: ContinueProps) {
    const { mode, world, pending, draft, selected, worlds } = studio.snapshot();
    const item = mode === 'Draw'
        ? createObject(world, 'preview', { x: 0, z: 0 })
        : mode === 'Create'
        ? draft
        : pending ?? world.objects.find((object) => object.id === selected) ?? world.objects.at(-1);
    const name = savedWorldName(worlds, world);
    const cue = resumeCue ?? (mode === 'Build' && pending ? 'Place in world' : mode);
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
                onClick={resume}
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

function canPlayFromStart(view: StudioView) {
    const { world, mode, tool, selected, multi, pending, draft, editing } = view;
    if (mode !== 'Build' || tool !== 'Orbit' || selected || multi || view.terrainTool || view.partTool || view.target) {
        return false;
    }
    if (pending || draft || editing || world.sketch.layers || hasMarks(world.sketch)) {
        return false;
    }
    return world.objects.length > 0 && !world.game && !challengeName(world);
}

function RetryDraft({ studio }: { readonly studio: Studio; }) {
    return (
        <div className="projects" role="alert">
            <button
                className="warning"
                disabled={studio.snapshot().draftSaving}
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

export function RecentProjects(props: RecentProjectsProps) {
    const { worlds, draftSaveFailed, status } = props.studio.snapshot();
    const roster = useSaveRoster(props.studio);
    if (draftSaveFailed && status === 'Saved') {
        return <RetryDraft studio={props.studio} />;
    }
    return (
        <section className="projects" aria-label="Recent projects">
            {worlds.slice(0, 3).map((slot) => (
                <RecentProject key={slot.id} {...props} slot={slot} roster={roster} />
            ))}
        </section>
    );
}

interface RecentProjectProps extends RecentProjectsProps {
    readonly slot: FjordWorld;
    readonly roster: ReturnType<typeof useSaveRoster>;
}

function RecentProject({ home, studio, locked, open, slot, roster }: RecentProjectProps) {
    const view = studio.snapshot();
    const name = savedWorldName(view.worlds, slot);
    const choice = home.views?.get(slot.id);
    const current = slot.id === view.world.id;
    const world = current ? view.world : slot;
    const identity = choice?.landmark || choice?.portrait ? undefined : resolveSaveIdentity(world, roster);
    const item = choice?.landmark ?? identity?.item;
    const visit = current && view.mode === 'Draw' && world.objects.length > 0;
    const playable = current && canPlayFromStart(view);
    const waitingForCover = playable && !choice && !home.failed;
    const start = playable && !!choice && !choice.unreadPortrait && !!identity;
    const play = start || visit;
    const badge = play ? playLabel(identity?.label, start) : identity?.label;

    function enter() {
        if (play) {
            studio.mode('Play', visit && identity ? { visit: identity.item.id, action: 'Visit' } : undefined);
        }
        open(slot.id);
    }

    return (
        <button
            disabled={waitingForCover || (locked && (!current || play))}
            aria-label={'Open ' + name}
            aria-description={badge}
            onClick={enter}
        >
            <Preview card={choice?.portrait} item={item} world={slot} fallback={<Image />} />
            <span>
                {badge && <small className="save-badge">{badge}</small>}
                <bdi>{name}</bdi>
            </span>
        </button>
    );
}

function playLabel(label: string | undefined, start: boolean) {
    if (!label || label === 'Placed') {
        return start ? 'Play from start' : 'Play here';
    }
    return start ? 'Play from start · ' + label.replace(' placed', '\u00a0placed') : 'Play · ' + label;
}
