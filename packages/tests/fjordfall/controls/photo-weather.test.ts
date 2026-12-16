// @vitest-environment happy-dom
import {
    act,
    createElement,
    useState
} from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { PhotoWeather } from '../../../../apps/fjordfall/src/controls/photo-weather.tsx';
import type { Terrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function preview(terrain: Pick<Terrain, 'weather' | 'dayCycleMinutes'> | undefined, reduced = false) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const motion = Object.assign(new EventTarget(), { matches: reduced });
    vi.stubGlobal('matchMedia', () => motion);
    vi.useFakeTimers();

    const container = document.createElement('div');
    const root = createRoot(container);
    const frames: number[] = [];
    function Preview() {
        const [seconds, setSeconds] = useState(0);
        return createElement(PhotoWeather, {
            terrain,
            seconds,
            onChange(value) {
                frames.push(value);
                setSeconds(value);
            }
        });
    }
    act(() => root.render(createElement(Preview)));
    const slider = container.querySelector('input');
    function click(text: string) {
        const button = [...container.querySelectorAll('button')].find((button) => button.textContent === text);
        if (!button) {
            throw Error(text);
        }
        act(() => button.click());
    }
    return { slider, container, click, motion, frames, close: () => act(() => root.unmount()) };
}

it('previews one shower cycle on demand, resets and cancels playback on close', () => {
    const { frames, click, slider, close, container } = preview({ weather: 'Showers', dayCycleMinutes: 10 });
    act(() => {
        vi.advanceTimersByTime(10000);
    });
    expect(frames).toEqual([]);
    click('Play time-lapse');
    act(() => {
        vi.advanceTimersByTime(5000);
    });
    expect(frames.some((seconds) => seconds > 6 && seconds < 20)).toBe(true);
    expect(slider?.valueAsNumber).toBe(24);
    expect(container.textContent).toContain('Play time-lapse');
    click('Reset weather');
    expect(frames.at(-1)).toBe(0);

    click('Play time-lapse');
    close();
    act(() => {
        vi.advanceTimersByTime(5000);
    });
    expect(frames.at(-1)).toBe(0);
});

it('stops when reduced motion is enabled and retains a manually selected daylight still', () => {
    const { frames, click, slider, close, motion, container } = preview({ weather: 'Clear', dayCycleMinutes: 2 });
    click('Play time-lapse');
    act(() => {
        vi.advanceTimersByTime(1000);
    });
    const still = frames.at(-1);
    expect(still).toBeGreaterThan(0);
    motion.matches = true;
    act(() => {
        motion.dispatchEvent(new Event('change'));
    });
    expect(container.textContent).not.toContain('Play time-lapse');
    act(() => {
        vi.advanceTimersByTime(5000);
    });
    expect(frames.at(-1)).toBe(still);
    expect(slider?.max).toBe('120');
    act(() => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setValue?.call(slider, '60');
        slider?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(frames.at(-1)).toBe(60);
    close();
});

it('offers manual precipitation stills under reduced motion and omits static skies', () => {
    const rain = preview({ weather: 'Rain' }, true);
    expect(rain.slider).toBeTruthy();
    expect(rain.container.textContent).not.toContain('Play time-lapse');
    rain.close();
    const sky = preview({ weather: 'Clear' });
    expect(sky.container.textContent).toBe('');
    sky.close();
});

it('keeps moving across renders and holds the selected frame after pause or leaving the tab', () => {
    const { frames, click, close } = preview({ weather: 'Snow' });
    click('Play time-lapse');
    act(() => {
        vi.advanceTimersByTime(500);
    });
    const first = frames.at(-1) ?? 0;
    expect(first).toBeGreaterThan(0);
    act(() => {
        vi.advanceTimersByTime(500);
    });
    const paused = frames.at(-1) ?? 0;
    expect(paused).toBeGreaterThan(first);
    click('Pause time-lapse');
    act(() => {
        vi.advanceTimersByTime(500);
    });
    expect(frames.at(-1)).toBe(paused);
    click('Play time-lapse');
    act(() => {
        vi.advanceTimersByTime(500);
    });
    const last = frames.at(-1) ?? 0;
    expect(last).toBeGreaterThan(paused);
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
    act(() => {
        vi.advanceTimersByTime(5000);
    });
    expect(frames.at(-1)).toBe(last);
    close();
});
