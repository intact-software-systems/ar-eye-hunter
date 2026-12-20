import { useContext } from 'react';

import { MusicMaker } from '../controls/music-maker.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { ChallengeGoalContext, useWorkshopStep } from '../drawing/guide/challenge-hints.tsx';
import { BehaviorEditor } from '../play/behavior-editor.tsx';
import { EditSwimming } from '../swimming/edit-swimming.tsx';
import { PersonalityPicker } from '../swimming/personality-picker.tsx';
import { RestControls } from '../swimming/rest-controls.tsx';
import { SwimWorkshop } from '../swimming/workshop/swim-workshop.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';

interface LifeToolsProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly audio: SoundBank;
    readonly choose: (panel: 'Abilities' | 'Animate') => void;
}

export function LifeTools({ studio, item, audio, choose }: LifeToolsProps) {
    const goal = useContext(ChallengeGoalContext);
    const current = useWorkshopStep(goal ? 'Abilities' : undefined);
    const { editing } = studio.snapshot();
    const focus = { studio, item };
    return (
        <>
            <button aria-current={current} onClick={() => choose('Abilities')}>
                Abilities
            </button>
            <button onClick={() => choose('Animate')}>Animate</button>
            {!studio.room && <MusicMaker {...focus} audio={audio} />}
            {!studio.room && item.swim && <SwimmerTools {...focus} />}
            {editing && !studio.room && (item.swim || item.swimDesign) && <SwimWorkshop audio={audio} {...focus} />}
            <BehaviorEditor {...focus} />
        </>
    );
}
function SwimmerTools({ studio, item }: Pick<LifeToolsProps, 'studio' | 'item'>) {
    const swim = item.swim!;
    return (
        <>
            {studio.snapshot().editing && <EditSwimming studio={studio} item={item} />}
            <PersonalityPicker
                value={swim.personality}
                choose={(personality) => studio.update({ ...item, swim: { ...swim, personality } })}
            />
            <RestControls
                schedule={swim.schedule}
                change={(schedule) => {
                    const { schedule: previous, ...movement } = swim;
                    studio.update({ ...item, swim: schedule ? { ...movement, schedule } : movement });
                }}
            />
        </>
    );
}
