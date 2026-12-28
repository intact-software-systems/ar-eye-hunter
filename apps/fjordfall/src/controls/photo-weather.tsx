import {
    useEffect,
    useEffectEvent,
    useState
} from 'react';

import { showerPeriod } from '../scene/landscape/daylight.ts';
import type { Terrain } from '../terrain/landscapes.ts';

interface PhotoWeatherProps {
    readonly terrain: Pick<Terrain, 'weather' | 'dayCycleMinutes'> | undefined;
    readonly seconds: number;
    readonly onChange: (seconds: number) => void;
}

interface WeatherPlayback {
    readonly playing: boolean;
    readonly reduced: boolean;
    readonly play: (start: number | undefined) => void;
}

export function PhotoWeather({ terrain, seconds, onChange }: PhotoWeatherProps) {
    const duration = resolveDuration(terrain);
    const { playing, reduced, play } = useWeatherPlayback(duration, onChange);
    if (!duration) {
        return null;
    }

    function scrub(value: number) {
        play(undefined);
        onChange(value);
    }

    return (
        <details
            className="photo-weather"
            onToggle={(event) => {
                if (event.currentTarget.open) {
                    showPreview(event.currentTarget);
                }
                else {
                    play(undefined);
                }
            }}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    play(undefined);
                }
            }}
        >
            <summary>Weather time-lapse</summary>
            <label>
                Weather time
                <input
                    type="range"
                    min="0"
                    max={duration}
                    step={duration / 240}
                    value={seconds}
                    aria-valuetext={`+${seconds.toFixed(1)} seconds`}
                    onChange={(event) => scrub(event.currentTarget.valueAsNumber)}
                />
            </label>
            <div className="row">
                {!reduced && (
                    <button
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                            event.currentTarget.focus({ preventScroll: true });
                            showPreview(event.currentTarget);
                            play(playing ? undefined : seconds % duration);
                        }}
                    >
                        {playing ? 'Pause time-lapse' : 'Play time-lapse'}
                    </button>
                )}
                <button onClick={() => scrub(0)}>Reset weather</button>
            </div>
        </details>
    );
}

function showPreview(control: HTMLElement) {
    control.closest('dialog')?.scrollTo({ top: 0 });
}

function resolveDuration(terrain: PhotoWeatherProps['terrain']) {
    if (terrain?.weather === 'Showers') {
        return showerPeriod;
    }
    if (terrain?.dayCycleMinutes) {
        return terrain.dayCycleMinutes * 60;
    }
    return terrain?.weather === 'Rain' || terrain?.weather === 'Snow' ? 12 : 0;
}

function useReducedMotion(play: WeatherPlayback['play']) {
    const [motion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
    const [reduced, setReduced] = useState(motion.matches);
    useEffect(() => {
        function stop() {
            setReduced(motion.matches);
            play(undefined);
        }
        motion.addEventListener('change', stop);
        document.addEventListener('visibilitychange', stop);
        return () => {
            motion.removeEventListener('change', stop);
            document.removeEventListener('visibilitychange', stop);
        };
    }, [motion, play]);
    return reduced;
}

function useWeatherPlayback(duration: number, onChange: PhotoWeatherProps['onChange']): WeatherPlayback {
    const [start, play] = useState<number>();
    const reduced = useReducedMotion(play);
    const showFrame = useEffectEvent(onChange);

    useEffect(() => {
        if (start === undefined || !duration || reduced) {
            return;
        }
        let frame = 0;
        const timer = window.setInterval(() => {
            frame++;
            const seconds = Math.min(duration, start + frame * duration / 40);
            if (seconds === duration) {
                window.clearInterval(timer);
                play(undefined);
            }
            showFrame(seconds);
        }, 100);
        return () => window.clearInterval(timer);
    }, [duration, reduced, start]);
    return { playing: start !== undefined, reduced, play };
}
