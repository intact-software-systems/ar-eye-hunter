import { Either } from '../../../packages/shared/resilience/Either.ts';

import { toEffectiveHetznerRunManifestScope, validateHetznerRunManifestScope } from './hetzner-run-manifest-scope.mjs';

/** @typedef {import('../../../packages/shared-test/rallar-bb-test/distributed-run.ts').RallarBlackBoxDistributedGroupRef} ManifestRoom */

/**
 * The rooms of a manifest, its group first. A manifest of several rooms gives the ids of the others in
 * `metadata.furtherRooms`; they share the group's application and workspace. A manifest of one room has no such field.
 *
 * @returns {Either<readonly string[], readonly ManifestRoom[]>}
 */
export function decodeHetznerRunManifestRooms(manifest, groupRef) {
    const furtherRooms = manifest.metadata?.furtherRooms;
    if (furtherRooms === undefined) {
        return Either.ofRight([groupRef]);
    }
    if (
        !Array.isArray(furtherRooms) || furtherRooms.length === 0 ||
        !furtherRooms.every((roomId) => typeof roomId === 'string' && roomId.trim().length > 0)
    ) {
        return Either.ofLeft([
            `$.metadata.furtherRooms is ${JSON.stringify(furtherRooms)}; expected an array of one room id or more`
        ]);
    }
    const roomIds = [groupRef.groupId, ...furtherRooms];
    const issues = [
        ...roomIds
            .filter((roomId, index) => roomIds.indexOf(roomId) !== index)
            .map((roomId) => `$.metadata.furtherRooms declares room ${JSON.stringify(roomId)} a second time`),
        ...(Array.isArray(manifest.recipes) ? [] : ['$.recipes must be an array in a manifest of several rooms'])
    ];
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight(roomIds.map((groupId) => ({ ...groupRef, groupId })));
}

/**
 * The first room is the run's effective group. Each other one is named after it by its place, except in a run that
 * keeps its manifest's group: that run keeps every authored id.
 *
 * @param {readonly ManifestRoom[]} sourceRooms
 * @returns {readonly ManifestRoom[]}
 */
export function toEffectiveHetznerRunManifestRooms(sourceRooms, { isolationMode, effectiveGroupRef }) {
    if (isolationMode === 'preserved') {
        return sourceRooms;
    }
    return sourceRooms.map((_room, index) =>
        index === 0
            ? effectiveGroupRef
            : { ...effectiveGroupRef, groupId: `${effectiveGroupRef.groupId}-${index + 1}` }
    );
}

/**
 * Everything beside the recipes belongs to the first room, and each recipe to exactly one of the rooms.
 *
 * @param {readonly ManifestRoom[]} rooms
 * @returns {readonly string[]}
 */
export function validateHetznerRunManifestRooms(manifest, rooms) {
    if (rooms.length === 1) {
        return validateHetznerRunManifestScope(manifest, rooms[0]);
    }
    const issuesByRecipe = manifest.recipes.map((_recipe, index) =>
        rooms.map((room) => validateRecipeScope(manifest.recipes, index, room))
    );
    return [
        ...validateHetznerRunManifestScope({ ...manifest, recipes: [] }, rooms[0]),
        ...issuesByRecipe.flatMap((issuesByRoom, index) => validateRecipeRoom(issuesByRoom, index, rooms)),
        ...rooms
            .filter((_room, roomIndex) => issuesByRecipe.every((issuesByRoom) => issuesByRoom[roomIndex].length > 0))
            .map((room) => `no recipe is in the declared room ${JSON.stringify(room.groupId)}`)
    ];
}

/**
 * The manifest with each recipe moved from its source room to the effective room at the same place, and everything else
 * from the first to the first. The manifest is one `validateHetznerRunManifestRooms` finds no issue in.
 *
 * @param {readonly ManifestRoom[]} sourceRooms
 * @param {readonly ManifestRoom[]} effectiveRooms
 */
export function toEffectiveHetznerRunManifest(manifest, sourceRooms, effectiveRooms) {
    if (sourceRooms.length === 1) {
        return toEffectiveHetznerRunManifestScope(manifest, sourceRooms[0], effectiveRooms[0]);
    }
    const besideRecipes = toEffectiveHetznerRunManifestScope(
        { ...manifest, recipes: [] },
        sourceRooms[0],
        effectiveRooms[0]
    );
    return {
        ...besideRecipes,
        recipes: manifest.recipes.map((recipe) => {
            const roomIndex = sourceRooms.findIndex((room) =>
                validateHetznerRunManifestScope(recipe, room).length === 0
            );
            return toEffectiveHetznerRunManifestScope(recipe, sourceRooms[roomIndex], effectiveRooms[roomIndex]);
        }),
        metadata: {
            ...besideRecipes.metadata,
            furtherRooms: effectiveRooms.slice(1).map((room) => room.groupId)
        }
    };
}

/** The other recipes are left out, not removed, so an issue names the recipe by its place in the manifest. */
function validateRecipeScope(recipes, recipeIndex, room) {
    return validateHetznerRunManifestScope(
        { recipes: recipes.map((recipe, index) => index === recipeIndex ? recipe : null) },
        room
    );
}

function validateRecipeRoom(issuesByRoom, recipeIndex, rooms) {
    const matchCount = issuesByRoom.filter((issues) => issues.length === 0).length;
    if (matchCount === 1) {
        return [];
    }
    if (matchCount > 1) {
        return [`$.recipes[${recipeIndex}] names no room; a recipe of a manifest of several rooms names its own`];
    }
    const closest = issuesByRoom.reduce(
        (best, issues, index) => issues.length < issuesByRoom[best].length ? index : best,
        0
    );
    const declared = rooms.map((room) => JSON.stringify(room.groupId)).join(', ');
    return [
        `$.recipes[${recipeIndex}] is in none of the declared rooms ${declared}; ` +
        `the closest is ${JSON.stringify(rooms[closest].groupId)}`,
        ...issuesByRoom[closest]
    ];
}
