// Relative paths: each app's Vite config loads this file, and a config is loaded without the path aliases.
import type { PlatformBuild } from '../../../shared/api/api-config.ts';
import { decodePlatformBuildEnvironment } from '../../../shared/api/platform-build/decode-platform-build-environment.ts';

// Each app's Vite build replaces this name with the define below; where nothing defined it, it names no binding.
declare const __RALLAR_PAGE_BUILD__: PlatformBuild | null;

/** The build this page was built from, or null for a page built without one, as a local build or a test. */
export function getPageBuild(): PlatformBuild | null {
    return typeof __RALLAR_PAGE_BUILD__ === 'undefined' ? null : __RALLAR_PAGE_BUILD__;
}

/**
 * The Vite `define` each app's config bakes into its pages, from the two values the API is started with: both, or
 * neither for a local build. A deploy must not ship a page with a wrong build, so any other input fails the build.
 * It lives beside `getPageBuild` so the one defined name has one owner.
 */
export function toPageBuildDefine(
    environment: Readonly<Record<string, string | undefined>>
): { readonly __RALLAR_PAGE_BUILD__: string; } {
    const build = decodePlatformBuildEnvironment(environment);
    if (build.left !== undefined) {
        // A Vite config is the framework's exception boundary: this one throw fails the build for all six apps.
        throw new Error(`The page build is invalid: ${build.left.join(' ')}`);
    }
    return { __RALLAR_PAGE_BUILD__: JSON.stringify(build.right) };
}
