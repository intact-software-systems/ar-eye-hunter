import { Play } from 'lucide-react';
import type { ReactNode } from 'react';

import type { Postcard } from '../controls/album/device-album.ts';
import type { ReturnToPlay } from '../controls/return-to-play.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import { SELF } from '../rules/object-rule.ts';
import { targetLabel } from '../rules/rule-sentence.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../terrain/landscape-preview.tsx';
import { resolveFriendHome, resolveSaveIdentity, useSaveRoster } from '../terrain/save-identity.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import {
    HomeViewButton,
    Portrait,
    type useHomeViews
} from './home-view.tsx';

export type ProjectShortcut = 'Fold tools' | 'Reset tools' | 'Play here' | 'Play from start';

interface PreviewProps {
    readonly card?: Postcard;
    readonly item?: WorldObject;
    readonly world: FjordWorld;
    readonly fallback: ReactNode;
}

export function hasMarks(sketch: Sketch) {
    return sketch.grid.some(Boolean) || Object.keys(sketch.overrides).length > 0;
}

export function ProjectPreview({ card, item, world, fallback }: PreviewProps) {
    if (card) {
        return <Portrait card={card} />;
    }
    if (item && hasMarks(item.sketch)) {
        return <Thumbnail item={item} fit />;
    }
    return world.terrain ? <LandscapePreview terrain={world.terrain} /> : fallback;
}

interface ContinueProps {
    readonly resumeCue?: ReturnToPlay.ResumeCue;
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly resume: () => void;
}

export function Continue({ home, studio, resume, resumeCue }: ContinueProps) {
    const { mode, world, pending, draft, worlds, placement, multi } = studio.snapshot();
    const name = savedWorldName(worlds, world);
    const roster = useSaveRoster(studio);
    const placing = mode === 'Build' ? pending : undefined;
    const previewCue = placement === 'move' ? 'Move preview' : 'Choose spot';
    const stage = mode === 'Create' ? 'Workshop' : mode;
    const cue = studio.savingWorld ? 'Saving…' : resumeCue?.label ?? (placing ? previewCue : stage);
    const selected = mode === 'Build' && !multi && world.objects.length > 1 ? studio.selection : undefined;
    const resident = resumeCue ? resumeCue.item : selected;
    const work = mode === 'Create' ? draft : placing ?? resident;
    const friend = resident && !placing ? resolveFriendHome(world, roster) : undefined;
    const paper = mode === 'Draw' ? createObject(world, 'preview', { x: 0, z: 0 }) : undefined;
    const cover = work || paper ? undefined : home.views?.get(world.id);
    const saved = !work && !paper && !cover?.portrait && !cover?.landmark
        ? resolveSaveIdentity(world, roster)
        : undefined;
    const subject = work ?? cover?.landmark;
    const preview = subject ?? paper ?? saved?.item;
    const label = subject
        ? targetLabel(SELF, subject, world.objects)
        : paper && hasMarks(paper.sketch)
        ? 'Your drawing'
        : saved?.label;
    return (
        <div className="resume-row">
            <button
                className="primary resume"
                onClick={resume}
                aria-label="Continue"
                aria-description={[cue, name, label, friend?.label].filter(Boolean).join(' · ')}
            >
                <ProjectPreview card={cover?.portrait} item={preview} world={world} fallback={<Play />} />
                <span>
                    Continue{label && (
                        <small className="resume-subject">
                            <bdi>{subject?.name ?? label}</bdi>
                            {subject && label.slice(subject.name.length)}
                        </small>
                    )}
                    <small>
                        <bdi>{name}</bdi> · <span>{cue}</span>
                    </small>
                    {friend && <small>{friend.label}</small>}
                </span>
            </button>
            <HomeViewButton {...{ home, world, name }} />
        </div>
    );
}

export function toProjectBadge(shortcut: ProjectShortcut | undefined, label: string | undefined) {
    if (!shortcut || !label || label === 'Placed') {
        return shortcut ?? label;
    }
    if (shortcut === 'Play from start') {
        return shortcut + ' · ' + label.replace(' placed', '\u00a0placed');
    }
    return shortcut === 'Play here' ? 'Play · ' + label : shortcut;
}
