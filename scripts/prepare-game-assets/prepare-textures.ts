import {
    ImageUtils,
    Material,
    type Document,
    type Texture
} from '@gltf-transform/core';
import { listTextureSlots } from '@gltf-transform/functions';
import sharp, { type Sharp } from 'sharp';

import { Either } from '../../packages/shared/resilience/Either.ts';

import type { AssetBudget } from './asset-description.ts';

export interface TextureResize {
    readonly maxEdge: number;
    readonly divisor: number;
}

export interface TextureCost {
    readonly textureSize: number;
    readonly textureBytes: number;
}

interface TextureLimits extends TextureCost {
    readonly resize: TextureResize | undefined;
}

interface TextureFilter {
    readonly resizeTo: number;
    readonly hasAlpha: boolean;
}

export async function prepareTextures(
    document: Document,
    budget: AssetBudget,
    resize: TextureResize | undefined
): Promise<Either<string, TextureCost>> {
    let total = { textureBytes: 0, textureSize: 0 };
    const textures = document.getRoot().listTextures();
    if (!textures.length) {
        return Either.ofRight(total);
    }
    const { textureSize, textureBytes } = budget;
    if (!textureSize || !textureBytes) {
        return Either.ofLeft('textured asset requires textureSize and textureBytes limits');
    }

    for (const [index, texture] of textures.entries()) {
        const result = await decodeTexture(texture, total, { textureSize, textureBytes, resize });
        if (result.right === undefined) {
            return Either.ofLeft(`image ${index} ${result.left}`);
        }
        total = result.right;
    }
    return Either.ofRight(total);
}

async function decodeTexture(
    texture: Texture,
    total: TextureCost,
    limits: TextureLimits
): Promise<Either<string, TextureCost>> {
    const image = texture.getImage();
    const mime = texture.getMimeType();
    if (!image || ImageUtils.getMimeType(image) !== mime || (mime !== 'image/png' && mime !== 'image/jpeg')) {
        return Either.ofLeft(`expected embedded PNG or JPEG matching declared type ${mime}`);
    }

    const { textureSize, textureBytes, resize } = limits;
    try {
        const decoder = sharp(image, { ignoreIcc: true, failOn: 'warning', limitInputPixels: textureSize ** 2 });
        const { width, height, hasAlpha } = await decoder.metadata();
        const edge = Math.max(width, height);
        if (edge > textureSize) {
            return Either.ofLeft(`actual ${width}x${height}, expected <= ${textureSize}px`);
        }
        const required = total.textureBytes + computeMipBytes(width, height);
        if (required > textureBytes) {
            return Either.ofLeft(`textureBytes actual ${required}, expected <= ${textureBytes} including mipmaps`);
        }

        const cost = { textureBytes: required, textureSize: Math.max(total.textureSize, edge) };
        const resizeTo = resize && Math.max(1, Math.floor(Math.min(edge, resize.maxEdge) / resize.divisor));
        if (!resizeTo || edge <= resizeTo) {
            await decoder.raw().toBuffer();
            return Either.ofRight(cost);
        }
        const resized = await resizeTexture(texture, decoder, { resizeTo, hasAlpha });
        if (!resized.right) {
            return Either.ofLeft(String(resized.left));
        }
        texture.setImage(resized.right).setMimeType('image/png');
        return Either.ofRight(cost);
    }
    catch (error) {
        return Either.ofLeft(`expected decodable ${mime} <= ${textureSize}px, actual ${String(error)}`);
    }
}

async function resizeTexture(
    texture: Texture,
    decoder: Sharp,
    { resizeTo, hasAlpha }: TextureFilter
): Promise<Either<string, Uint8Array>> {
    const slots = listTextureSlots(texture);
    const colour = slots.filter((slot) => slot === 'baseColorTexture' || slot === 'emissiveTexture');
    if (colour.length && colour.length !== slots.length) {
        return Either.ofLeft('cannot resize a shared sRGB and linear image. Export separate maps.');
    }
    const materials = texture.listParents().filter((parent) => parent instanceof Material);
    const opacity = hasAlpha &&
        materials.some((material) =>
            material.getBaseColorTexture() === texture && material.getAlphaMode() !== 'OPAQUE'
        );
    if (opacity && (slots.length > 1 || materials.some((material) => material.getAlphaMode() === 'OPAQUE'))) {
        return Either.ofLeft('cannot resize a shared image with conflicting alpha usage. Export separate maps.');
    }
    const pixels = hasAlpha && !opacity ? await readOpaquePixels(decoder) : decoder;
    // Filter colours in linear light and encode back to sRGB. Data channels already contain linear values.
    if (colour.length) {
        pixels.pipelineColourspace('scrgb');
    }
    return Either.ofRight(await pixels.resize({ width: resizeTo, height: resizeTo, fit: 'inside' }).png().toBuffer());
}

async function readOpaquePixels(decoder: Sharp): Promise<Sharp> {
    // Sharp removes alpha after resizing. Finish this decode first so ignored alpha cannot weight RGB samples.
    const { data, info } = await decoder.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
}

function computeMipBytes(width: number, height: number): number {
    let bytes = 4;
    while (width > 1 || height > 1) {
        bytes += width * height * 4;
        width = Math.max(1, Math.floor(width / 2));
        height = Math.max(1, Math.floor(height / 2));
    }
    return bytes;
}
