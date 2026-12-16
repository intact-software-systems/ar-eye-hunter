import type { ReactNode } from 'react';

import { EditFace } from '../drawing/face-workshop.tsx';
import { MagicPaint } from '../materials/magic-paint.tsx';
import { Combine } from '../parts/combine.tsx';
import { EditSwimming } from '../swimming/edit-swimming.tsx';
import { PersonalityPicker } from '../swimming/personality-picker.tsx';
import { RestControls } from '../swimming/rest-controls.tsx';
import { SwimWorkshop } from '../swimming/swim-workshop.tsx';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { MusicMaker } from './music-maker.tsx';
import type { SoundBank } from './sound-bank.ts';
import './workshop-panel.css';

interface WorkshopProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly item: WorldObject;
    readonly children: ReactNode;
}

export function WorkshopPanel({ studio, audio, item, children, buildSpot }: WorkshopProps) {
    const { editing } = studio.snapshot();
    return (
        <>
            <div className="workshop-info">
                <small>{draftStatus(studio)}</small>
                <button
                    onClick={() => {
                        audio.unlock();
                        studio.tryObject(item, 'creation');
                    }}
                >
                    Try it
                </button>
            </div>
            <div className="workshop-tools">
                {!studio.room && (
                    <div className="creative-tools">
                        <MagicPaint studio={studio} item={item} />
                        <MusicMaker studio={studio} item={item} audio={audio} />
                        <Combine studio={studio} item={item} />
                    </div>
                )}
                {!studio.room && item.swim && <SwimmerTools studio={studio} item={item} />}
                {editing && !studio.room && <EditFace studio={studio} source={item} />}
                {editing && !studio.room && (item.swim || item.swimDesign) && (
                    <SwimWorkshop audio={audio} studio={studio} item={item} />
                )}
                {children}
            </div>
            <div className="workshop-actions">
                {editing
                    ? (
                        <>
                            <button className="primary" onClick={() => studio.applyChanges()}>Apply changes</button>
                            <button onClick={() => studio.saveAsNew()}>Save as new</button>
                            <button onClick={() => studio.cancelEdit()}>Cancel</button>
                        </>
                    )
                    : <NewCreationActions audio={audio} studio={studio} item={item} buildSpot={buildSpot} />}
            </div>
        </>
    );
}

function SwimmerTools({ studio, item }: Pick<WorkshopProps, 'studio' | 'item'>) {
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

function NewCreationActions(
    { studio, item, buildSpot, audio }: Pick<WorkshopProps, 'audio' | 'studio' | 'item' | 'buildSpot'>
) {
    function place() {
        studio.beginPlacement('new');
        if (buildSpot && studio.snapshot().pending?.id === item.id) {
            studio.placeAt(buildSpot);
        }
    }
    return (
        <>
            <button className={studio.room ? 'primary' : undefined} onClick={place}>Place in world</button>
            {!studio.room && <SwimWorkshop audio={audio} studio={studio} item={item} />}
        </>
    );
}

function draftStatus(studio: Studio) {
    const view = studio.snapshot();
    if (studio.room) {
        return 'Private draft';
    }
    if (view.draftNotice) {
        return 'Check draft';
    }
    if (view.status === 'Retry' || view.status === 'Conflict') {
        return 'Draft not saved';
    }
    if (view.draftSaving || view.status === 'Saving') {
        return 'Saving draft…';
    }
    return 'Draft saved';
}
