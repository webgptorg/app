import type { RasterImage } from './raster';

export type JpegDataUrl = `data:image/jpeg;base64,${string}`;

const JPEG_PREFIX = 'data:image/jpeg;base64,';
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;

/** Tried in order until one fits: quality first, since text stays legible at lower quality longer than when shrunk. */
const FIT_STEPS = [
    { scale: 1, quality: 0.85 },
    { scale: 1, quality: 0.7 },
    { scale: 1, quality: 0.55 },
    { scale: 0.75, quality: 0.6 },
    { scale: 0.75, quality: 0.45 },
    { scale: 0.5, quality: 0.5 },
    { scale: 0.5, quality: 0.35 },
] as const;

export type JpegEncoder = (image: RasterImage, scale: number, quality: number) => JpegDataUrl;

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no 2D canvas');
    return ctx;
}

export function canvasOf(image: RasterImage): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    context(canvas).putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    return canvas;
}

/** Draws `source` at `width` × `height` and reads the pixels back; the browser's scaler does the downscale. */
export function rasterize(source: CanvasImageSource, width: number, height: number): RasterImage {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = context(canvas);
    ctx.drawImage(source, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { width, height, data };
}

export const encodeJpeg: JpegEncoder = (image, scale, quality) => {
    let canvas = canvasOf(image);
    if (scale < 1) {
        const scaled = document.createElement('canvas');
        scaled.width = Math.max(1, Math.round(image.width * scale));
        scaled.height = Math.max(1, Math.round(image.height * scale));
        context(scaled).drawImage(canvas, 0, 0, scaled.width, scaled.height);
        canvas = scaled;
    }
    const url = canvas.toDataURL('image/jpeg', quality);
    if (!isJpegDataUrl(url)) throw new Error('the browser did not encode a JPEG');
    return url;
};

/**
 * The largest, best JPEG of `image` whose data URL is at most `maxLength` characters, or null when even the smallest
 * step is too big. Stepping down instead of failing keeps a screenshot in reports that have a size limit.
 */
export function encodeJpegToFit(
    image: RasterImage,
    maxLength: number,
    encode: JpegEncoder = encodeJpeg,
): JpegDataUrl | null {
    for (const step of FIT_STEPS) {
        const url = encode(image, step.scale, step.quality);
        if (url.length <= maxLength) return url;
    }
    return null;
}

export function isJpegDataUrl(value: string): value is JpegDataUrl {
    return value.startsWith(JPEG_PREFIX);
}

/** The bytes of a base64 JPEG data URL, or null unless it is canonical base64 that starts like a JPEG file. */
export function jpegBytes(url: string): Uint8Array<ArrayBuffer> | null {
    if (!isJpegDataUrl(url)) return null;
    const base64 = url.slice(JPEG_PREFIX.length);
    if (base64.length === 0 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
    let binary: string;
    try {
        binary = atob(base64);
    } catch {
        return null;
    }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return JPEG_MAGIC.every((byte, index) => bytes[index] === byte) ? bytes : null;
}

/**
 * Decodes a JPEG data URL into pixels through `createImageBitmap`, never an `<img>`: a strict CSP's `img-src` has no
 * `data:`, and nothing in the file reaches the DOM as markup.
 */
export async function decodeJpeg(url: string): Promise<RasterImage> {
    const bytes = jpegBytes(url);
    if (bytes === null) throw new Error('not a JPEG data URL');
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    try {
        return rasterize(bitmap, bitmap.width, bitmap.height);
    } finally {
        bitmap.close();
    }
}
