// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { readSeatShownAt } from '../../../../tests/playwright/fifty-players/games/read-seat-shown-at.ts';

describe('readSeatShownAt', () => {
    it('tells an offered seat from a taken one', () => {
        document.body.innerHTML = '<div class="play-status"></div><button>Drive Creation 1</button>';
        expect(readSeatShownAt('offered:Drive Creation 1')).toBeTypeOf('number');
        expect(readSeatShownAt('taken:Drive Creation 1')).toBe(false);

        document.body.innerHTML = '<div class="play-status"></div><button>Reset</button>';
        expect(readSeatShownAt('offered:Drive Creation 1')).toBe(false);
        expect(readSeatShownAt('taken:Drive Creation 1')).toBeTypeOf('number');
    });

    it('does not take a page that waits for its host as a taken seat', () => {
        document.body.innerHTML = '<div class="play-status"><span>Waiting for host…</span></div><button>Reset</button>';
        expect(readSeatShownAt('taken:Drive Creation 1')).toBe(false);
    });

    it('does not take a page that lost its room as a taken seat', () => {
        document.body.innerHTML = '<button>Enter world</button>';
        expect(readSeatShownAt('taken:Drive Creation 1')).toBe(false);
    });
});
