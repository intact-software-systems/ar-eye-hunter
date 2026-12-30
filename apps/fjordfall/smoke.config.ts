import { defineConfig } from '@playwright/test';
import playwrightConfig from './playwright.config.ts';

// The core journeys a pull request runs on every device: arrive, draw, place, play, save and return.
// The full suite runs nightly. Four CI shards take about ten minutes each; keep additions within that.
const smokeSpecs = [
    'account',
    'adventures',
    'backup',
    'build-selection',
    'companion',
    'creation-journey',
    'desktop',
    'draw-play-repeat',
    'drawing-history',
    'explorer',
    'first-flight',
    'first-visit',
    'games',
    'home',
    'library',
    'logic-blocks',
    'offline',
    'phone-workspace',
    'placement-adjustments',
    'quick-wheels',
    'rule-steps',
    'save-identity',
    'scene-visibility',
    'touch',
    'travel',
    'workshop'
];

export default defineConfig(playwrightConfig, {
    testMatch: smokeSpecs.map((name) => '**/fjordfall/' + name + '.spec.ts')
});
