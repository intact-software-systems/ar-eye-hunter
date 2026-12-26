import { MaterialSlider } from '../materials/picker/material-slider.tsx';
import type { SwimSchedule } from '../play/swimming/swim.ts';
interface RestProps {
    readonly schedule: SwimSchedule | undefined;
    readonly change: (schedule: SwimSchedule | undefined) => void;
}
export function RestControls({ schedule, change }: RestProps) {
    return (
        <>
            <label>
                Rest between swims<input
                    type="checkbox"
                    checked={!!schedule}
                    onChange={(event) =>
                        change(event.target.checked ? { activeSeconds: 10, restSeconds: 3 } : undefined)}
                />
            </label>
            {schedule && (
                <>
                    <MaterialSlider
                        name="Swim time"
                        min={1}
                        max={120}
                        step={1}
                        unit=" s"
                        current={schedule.activeSeconds}
                        onCommit={(activeSeconds) => change({ ...schedule, activeSeconds })}
                    />
                    <MaterialSlider
                        name="Rest time"
                        min={1}
                        max={120}
                        step={1}
                        unit=" s"
                        current={schedule.restSeconds}
                        onCommit={(restSeconds) => change({ ...schedule, restSeconds })}
                    />
                </>
            )}
        </>
    );
}
