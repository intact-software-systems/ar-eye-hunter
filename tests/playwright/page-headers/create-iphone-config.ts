import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

/**
 * Runs the page header journey of a game in WebKit, the engine of Safari, on the screen of an iPhone. The game's own
 * configuration serves the built page; its browser options are left out, because they are Chromium's.
 */
export function createIphoneConfig(game: PlaywrightTestConfig): PlaywrightTestConfig {
    return defineConfig({
        ...game,
        testMatch: '**/page-headers.spec.ts',
        outputDir: `${game.outputDir}-iphone`,
        use: {
            ...devices['iPhone 13'],
            // WebKit draws in software here, and a phone's own pixel ratio takes nine times the work.
            deviceScaleFactor: 1,
            baseURL: game.use?.baseURL,
            actionTimeout: 15_000
        }
    });
}
