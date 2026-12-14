import type { ReactNode } from 'react';
import { PersonalityPicker } from '../swimming/personality-picker.tsx';
import { RestControls } from '../swimming/rest-controls.tsx';
import { SwimWorkshop } from '../swimming/swim-workshop.tsx';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import type { SoundBank } from './sound-bank.ts';
import './workshop-panel.css';

interface WorkshopProps {
    readonly buildSpot?: GroundPoint;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly item: WorldObject;
    readonly children: ReactNode;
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
                {!studio.room && item.swim && (
                    <>
                        <PersonalityPicker
                            value={item.swim.personality}
                            choose={(personality) => studio.update({ ...item, swim: { ...item.swim!, personality } })}
                        />
                        <RestControls
                            schedule={item.swim.schedule}
                            change={(schedule) => {
                                const { schedule: previous, ...swim } = item.swim!;
                                studio.update({ ...item, swim: schedule ? { ...swim, schedule } : swim });
                            }}
                        />
                    </>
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
                    : (
                        <>
                            <button
                                className={studio.room ? 'primary' : undefined}
                                onClick={() => {
                                    studio.beginPlacement('new');
                                    if (buildSpot && studio.snapshot().pending?.id === item.id) {
                                        studio.placeAt(buildSpot);
                                    }
                                }}
                            >
                                Place in world
                            </button>
                            {!studio.room && <SwimWorkshop studio={studio} item={item} />}
                        </>
                    )}
            </div>
        </>
    );
}
