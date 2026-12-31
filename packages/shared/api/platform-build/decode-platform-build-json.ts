// Relative paths: each app's Vite config loads this file, and a config is loaded without the path aliases.
import { Try } from '../../resilience/Either.ts';
import { decodePlatformBuild, type PlatformBuild } from '../api-config.ts';

/** The build a stored or published text states, or null where the text is no JSON or no build the build rule allows. */
export function decodePlatformBuildJson(text: string): PlatformBuild | null {
    return Try.compute(() => decodePlatformBuild(JSON.parse(text)) ?? null).fold(() => null, (build) => build);
}
