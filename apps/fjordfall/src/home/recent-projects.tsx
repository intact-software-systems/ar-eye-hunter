import { Image } from 'lucide-react';

import { challengeName } from '../games/creative/challenge.ts';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { resolveSaveIdentity, useSaveRoster } from '../terrain/save-identity.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import type { useHomeViews } from './home-view.tsx';
import {
    hasMarks,
    ProjectPreview,
    toProjectBadge,
    type ProjectShortcut
} from './project-cards.tsx';

interface RecentProjectsProps {
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly locked: boolean;
    readonly suspended: boolean;
    readonly open: (id: string) => void;
}

interface RecentProjectProps extends RecentProjectsProps {
    readonly world: FjordWorld;
    readonly shortcut: ProjectShortcut | undefined;
    readonly roster: ReturnType<typeof useSaveRoster>;
}

export function RecentProjects(props: RecentProjectsProps) {
    const view = props.studio.snapshot();
    const roster = useSaveRoster(props.studio);
    if (view.draftSaveFailed && view.status === 'Saved') {
        return <RetryDraft studio={props.studio} />;
    }
    const shortcut = resolveShortcut(view, props);
    const projects = view.worlds.slice(0, 3).filter((slot) => slot.id !== view.world.id || shortcut);
    if (!projects.length) {
        return null;
    }
    return (
        <section className="projects" aria-label="Recent projects">
            {projects.map((slot) => {
                const current = slot.id === view.world.id;
                return (
                    <RecentProject
                        key={slot.id}
                        {...props}
                        world={current ? view.world : slot}
                        shortcut={current ? shortcut : undefined}
                        roster={roster}
                    />
                );
            })}
        </section>
    );
}

function resolveShortcut(
    view: StudioView,
    { studio, home, suspended }: RecentProjectsProps
): ProjectShortcut | undefined {
    const { world, mode, draft } = view;
    if (mode === 'Draw') {
        return world.objects.length ? 'Play here' : undefined;
    }
    if (mode === 'Create') {
        const tray = studio.workshopTray;
        if (!tray || tray.draft !== draft || view.outline) {
            return;
        }
        if (tray.open) {
            return 'Fold tools';
        }
        return tray.panel !== 'Shape' || tray.expanded ? 'Reset tools' : undefined;
    }
    if (mode === 'Play') {
        return suspended && !world.game && !challengeName(world) ? 'Play from start' : undefined;
    }
    const cover = home.views?.get(world.id);
    if (cover && !cover.landmark && !cover.portrait && !cover.unreadPortrait && canPlayFromStart(view)) {
        return 'Play from start';
    }
}

function canPlayFromStart(view: StudioView) {
    const { world, tool, selected, multi, pending, draft, editing } = view;
    if (tool !== 'Orbit' || selected || multi || view.terrainTool || view.partTool || view.target) {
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

function RecentProject({ home, studio, locked, open, world, shortcut, roster }: RecentProjectProps) {
    const view = studio.snapshot();
    const name = savedWorldName(view.worlds, world);
    const workshop = shortcut === 'Fold tools' || shortcut === 'Reset tools';
    const cover = workshop ? undefined : home.views?.get(world.id);
    const identity = cover?.landmark || cover?.portrait ? undefined : resolveSaveIdentity(world, roster);
    const item = workshop ? view.draft : cover?.landmark ?? identity?.item;
    const play = shortcut === 'Play from start' || shortcut === 'Play here';
    const badge = toProjectBadge(shortcut, identity?.label);

    function enter() {
        if (play && view.mode !== 'Play') {
            const visit = shortcut === 'Play here' ? identity?.item.id : undefined;
            studio.mode('Play', visit ? { visit, action: 'Visit' } : undefined);
        }
        open(world.id);
    }

    return (
        <button
            disabled={locked && !workshop}
            aria-label={'Open ' + name}
            aria-description={badge}
            onClick={enter}
        >
            <ProjectPreview card={cover?.portrait} item={item} world={world} fallback={<Image />} />
            <span>
                {badge && <small className="save-badge">{badge}</small>}
                <bdi>{name}</bdi>
            </span>
        </button>
    );
}
