import { useMemo, useState } from 'react';

import { villageCrossing } from '../../play/village/village-walk.ts';
import { projectName } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import { validateWorld } from '../../world/world-file.ts';
import { isLittleFjordVillage } from '../village/little-fjord-village.ts';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { FjordWorld } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { outcomes } from '../game-definition.ts';
import {
    adventureIssue,
    openAdventure,
    roles,
    type AdventureGoal
} from './open-adventure.ts';

interface Props {
    readonly studio: Studio;
    readonly close: () => void;
}
function useAdventureDraft({ studio, close }: Props) {
    const { world, busy, mode } = studio.snapshot();
    const [theme, choose] = useState<AdventureGoal>(world.game?.outcome ?? outcomes[0]);
    const village = isLittleFjordVillage(world);
    const repaired = useMemo(() => village && !!villageCrossing(world).route, [world, village]);
    const blank = !world.objects.length && !world.terrain && !world.game;
    const sample = useMemo(() => openAdventure(world, theme), [world, theme]);
    const source = blank ? sample : world;
    const [cast, assign] = useState(() =>
        world.game?.outcome ? world.game.objectives.map((g) => g.object) : source.objects.slice(0, 3).map((o) => o.id)
    );
    const [song, writeSong] = useState(
        (world.game?.outcome ? world.game.objectives[0]?.dialogue : undefined) ?? 'A song fills the valley'
    );
    const [sun, writeSun] = useState(
        (world.game?.outcome ? world.game.objectives[1]?.dialogue : undefined) ?? 'Spring returns'
    );
    const mountain = theme === 'The Sleeping Mountain' || theme === 'The Festival of Dragons';
    const objectives = sample.game.objectives.map((goal, i) => ({
        ...goal,
        object: cast[i],
        ...(mountain && i < 2 ? { dialogue: i === 0 ? song : sun } : {})
    }));

    const draft = { ...source, game: { ...sample.game, spawn: source.game?.spawn ?? sample.game.spawn, objectives } };
    const issue = adventureIssue(draft);
    const disabled = !!issue || busy || mode !== 'Build' || !!studio.room;
    function celebrate() {
        choose('The Festival of Dragons');
        assign(['doorstep', 'workshop', 'market']);
        if (song === 'A song fills the valley') {
            writeSong('The market sings');
        }
        if (sun === 'Spring returns') {
            writeSun('Lanterns fill the village');
        }
    }
    function saveChallenge() {
        const view = studio.snapshot();
        if (disabled || studio.room || view.world !== world || !canSwitchWorld(view)) {
            return;
        }
        saveVillageChallenge(studio, draft);
    }
    function keep() {
        if (world.game && !window.confirm('Replace these objectives? Your drawings stay.')) {
            return;
        }
        if (studio.commit(draft)) {
            close();
        }
    }
    return {
        villageEvent: { village, repaired, celebrate },
        casting: { theme, choose, blank, cast, source, assign },
        ending: { mountain, song, writeSong, sun, writeSun },
        challenge: { close, issue, disabled, studio, draft, saveChallenge, keep }
    };
}

export function AdventureEditor(props: Props) {
    const model = useAdventureDraft(props);
    const {
        villageEvent: { village, repaired, celebrate },
        casting: { theme, choose, blank, cast, source, assign },
        ending: { mountain, song, writeSong, sun, writeSun },
        challenge: { close, issue, disabled, studio, draft, saveChallenge, keep }
    } = model;
    return (
        <section className="story-board" aria-label="Open adventures">
            <button onClick={close}>Back to games</button>
            {village && (repaired
                ? <button onClick={celebrate}>Village celebration</button>
                : <small>Repair the crossing for a village celebration.</small>)}
            <label>
                Adventure idea<select value={theme} onChange={(e) => choose(e.target.value as AdventureGoal)}>
                    {outcomes.map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <small>
                {blank
                    ? 'Try the sample or keep it to edit in Build.'
                    : 'Choose your own cast. Use still drawings as markers.'}
            </small>
            <Cast themes={roles[theme]} cast={cast} source={source} assign={assign} />
            {mountain && (
                <>
                    <label>
                        Song ending<input
                            maxLength={32}
                            value={song}
                            onChange={(e) => writeSong(e.target.value)}
                        />
                    </label>
                    <label>
                        Sunrise ending<input maxLength={32} value={sun} onChange={(e) => writeSun(e.target.value)} />
                    </label>
                </>
            )}
            {issue && <small role="alert">{issue}</small>}
            <button disabled={disabled} className="primary" onClick={() => studio.testGame(draft)}>
                Rehearse adventure
            </button>
            {village
                ? (
                    <>
                        <small>Rehearse here. Save a separate world, then use Play together to invite a visitor.</small>
                        <button disabled={disabled || !canSwitchWorld(studio.snapshot())} onClick={saveChallenge}>
                            Save challenge copy
                        </button>
                    </>
                )
                : <button disabled={disabled} onClick={keep}>Keep adventure</button>}
        </section>
    );
}

interface CastProps {
    readonly themes: readonly string[];
    readonly cast: readonly string[];
    readonly source: FjordWorld;
    readonly assign: (ids: string[]) => void;
}
function Cast({ themes, cast, source, assign }: CastProps) {
    return (
        <>
            {themes.map((role, i) => {
                const actor = source.objects.find((item) => item.id === cast[i]);
                return (
                    <label key={role}>
                        {role}
                        {actor && (
                            <span style={{ width: 44, height: 44 }}>
                                <Thumbnail item={actor} fit />
                            </span>
                        )}
                        <select
                            aria-label={role}
                            value={actor?.id ?? ''}
                            onChange={(e) =>
                                assign(themes.map((_, index) => index === i ? e.target.value : cast[index]))}
                        >
                            <option value="">Choose drawing</option>
                            {source.objects.map((item, index) => (
                                <option key={item.id} value={item.id}>{index + 1}. {item.name}</option>
                            ))}
                        </select>
                    </label>
                );
            })}
        </>
    );
}

function saveVillageChallenge(studio: Studio, draft: FjordWorld) {
    const copy = { ...draft, id: studio.nextId(), name: projectName('Village challenge', studio.snapshot().worlds) };
    const error = validateWorld(copy)[0];
    if (error) {
        studio.message(error);
        return;
    }
    void studio.files.switchWorld(copy);
}
