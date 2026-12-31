// Relative paths: each app's Vite config loads this file, and a config is loaded without the path aliases.
import type { PlatformBuild } from '../../../shared/api/api-config.ts';
import { decodePlatformBuildEnvironment } from '../../../shared/api/platform-build/decode-platform-build-environment.ts';
import { decodePlatformBuildJson } from '../../../shared/api/platform-build/decode-platform-build-json.ts';

/** The part of Vite's plugin contract the page build uses; this package does not depend on Vite. */
export interface PageBuildPlugin {
    readonly name: string;
    readonly transformIndexHtml: () => PageBuildTag[];
}

export interface PageBuildTag {
    readonly tag: 'meta';
    readonly attrs: Record<'name' | 'content', string>;
    readonly injectTo: 'head';
}

const PAGE_BUILD_NAME = 'rallar-page-build';

/** The build this page was built from, or null for a page that states none, as a local build, or states it damaged. */
export function getPageBuild(): PlatformBuild | null {
    if (typeof document === 'undefined') {
        return null;
    }
    const tag = document.querySelector<HTMLMetaElement>(`meta[name=${PAGE_BUILD_NAME}]`);
    return tag && decodePlatformBuildJson(tag.content);
}

/**
 * The Vite plugin with which each app's config states the page's build in its HTML, from the two values the API is
 * started with: both, or neither for a local build. A deploy must not ship a page with a wrong build, so any other
 * input fails the build. No script or style may hold the build: it would rename them on every release, and a player
 * would download again what did not change.
 */
export function createPageBuildPlugin(environment: Readonly<Record<string, string | undefined>>): PageBuildPlugin {
    const build = decodePlatformBuildEnvironment(environment);
    if (build.left !== undefined) {
        // A Vite config is the framework's exception boundary: this one throw fails the build for every app.
        throw new Error(`The page build is invalid: ${build.left.join(' ')}`);
    }
    const tags: PageBuildTag[] = build.right
        ? [{ tag: 'meta', attrs: { name: PAGE_BUILD_NAME, content: JSON.stringify(build.right) }, injectTo: 'head' }]
        : [];
    return { name: PAGE_BUILD_NAME, transformIndexHtml: () => tags };
}
