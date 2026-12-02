/** RGBA pixels, row by row: the shape of `ImageData`, so a canvas reads and writes it without conversion. */
export interface RasterImage {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
}

export type MarkTool = 'highlight' | 'redact';

/** A rectangle drawn on a screenshot, in its pixels; `width` and `height` are never negative. */
export interface Mark {
    readonly tool: MarkTool;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/** Screenshots are downscaled to this width: legible for support, and small enough for the dashboard handoff. */
export const MAX_SCREENSHOT_WIDTH = 1920;

/**
 * The marks are burned into a raster, not drawn in a theme, so their colours are pixel values rather than tokens:
 * redaction is opaque black whatever the theme, and the highlight an orange that stands out on light and dark pages.
 */
const REDACT_RGB = [0, 0, 0] as const;
const HIGHLIGHT_RGB = [234, 88, 12] as const;
/** Thick enough to survive JPEG and a downscale by half. */
const HIGHLIGHT_STROKE = 4;
/** Smaller drags are taken for clicks and dropped. */
const MIN_MARK_SIZE = 4;

export function fitWidth(
    width: number,
    height: number,
    maxWidth: number = MAX_SCREENSHOT_WIDTH,
): { width: number; height: number } {
    if (width <= maxWidth) return { width, height };
    return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}

/** The rectangle between two points, clipped to the image and rounded to whole pixels; null when too small to mean anything. */
export function markBetween(
    tool: MarkTool,
    from: { x: number; y: number },
    to: { x: number; y: number },
    image: Pick<RasterImage, 'width' | 'height'>,
): Mark | null {
    const left = clamp(Math.floor(Math.min(from.x, to.x)), 0, image.width);
    const top = clamp(Math.floor(Math.min(from.y, to.y)), 0, image.height);
    const right = clamp(Math.ceil(Math.max(from.x, to.x)), 0, image.width);
    const bottom = clamp(Math.ceil(Math.max(from.y, to.y)), 0, image.height);
    if (right - left < MIN_MARK_SIZE || bottom - top < MIN_MARK_SIZE) return null;
    return { tool, x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The screenshot as it will be sent: a new raster with every mark written into its pixels, in order. A redaction
 * replaces what is under it, so nothing of it survives in the image, whatever a viewer does with the file later.
 */
export function flatten(image: RasterImage, marks: readonly Mark[]): RasterImage {
    const data = new Uint8ClampedArray(image.data);
    const out = { width: image.width, height: image.height, data };
    for (const mark of marks) {
        if (mark.tool === 'redact') {
            fill(out, mark, REDACT_RGB);
        } else {
            outline(out, mark, HIGHLIGHT_RGB);
        }
    }
    return out;
}

function outline(image: RasterImage, mark: Mark, rgb: readonly [number, number, number]): void {
    const stroke = Math.min(HIGHLIGHT_STROKE, Math.floor(mark.width / 2), Math.floor(mark.height / 2));
    const { x, y, width, height } = mark;
    fill(image, { x, y, width, height: stroke }, rgb);
    fill(image, { x, y: y + height - stroke, width, height: stroke }, rgb);
    fill(image, { x, y, width: stroke, height }, rgb);
    fill(image, { x: x + width - stroke, y, width: stroke, height }, rgb);
}

function fill(
    image: RasterImage,
    rect: Pick<Mark, 'x' | 'y' | 'width' | 'height'>,
    rgb: readonly [number, number, number],
): void {
    const left = clamp(rect.x, 0, image.width);
    const right = clamp(rect.x + rect.width, 0, image.width);
    const top = clamp(rect.y, 0, image.height);
    const bottom = clamp(rect.y + rect.height, 0, image.height);
    for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
            const index = (row * image.width + column) * 4;
            image.data[index] = rgb[0];
            image.data[index + 1] = rgb[1];
            image.data[index + 2] = rgb[2];
            image.data[index + 3] = 255;
        }
    }
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}
