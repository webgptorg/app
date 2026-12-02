import { describe, expect, it } from 'vitest';

import { fitWidth, flatten, markBetween } from './raster';
import type { RasterImage } from './raster';

/** A grey image whose every pixel is (100, 150, 200). */
function grey(width: number, height: number): RasterImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let index = 0; index < data.length; index += 4) data.set([100, 150, 200, 255], index);
    return { width, height, data };
}

function pixel(image: RasterImage, x: number, y: number): number[] {
    const index = (y * image.width + x) * 4;
    return [...image.data.subarray(index, index + 4)];
}

describe('fitWidth', () => {
    it('keeps an image that already fits', () => {
        expect(fitWidth(1280, 720)).toEqual({ width: 1280, height: 720 });
    });

    it('scales a wide image down to 1920 px, keeping its aspect ratio', () => {
        expect(fitWidth(3840, 2160)).toEqual({ width: 1920, height: 1080 });
        expect(fitWidth(5000, 1)).toEqual({ width: 1920, height: 1 });
    });
});

describe('markBetween', () => {
    const image = { width: 100, height: 50 };

    it('spans two points in either order, in whole pixels', () => {
        expect(markBetween('redact', { x: 60.4, y: 40.2 }, { x: 10.6, y: 5.9 }, image)).toEqual({
            tool: 'redact',
            x: 10,
            y: 5,
            width: 51,
            height: 36,
        });
    });

    it('is clipped to the image', () => {
        expect(markBetween('highlight', { x: -20, y: -20 }, { x: 500, y: 500 }, image)).toEqual({
            tool: 'highlight',
            x: 0,
            y: 0,
            width: 100,
            height: 50,
        });
    });

    it('drops a click or a sliver', () => {
        expect(markBetween('redact', { x: 10, y: 10 }, { x: 11, y: 11 }, image)).toBeNull();
        expect(markBetween('redact', { x: 10, y: 10 }, { x: 90, y: 12 }, image)).toBeNull();
    });
});

describe('flatten', () => {
    it('burns a redaction into the pixels as opaque black, leaving the rest and the original as they were', () => {
        const image = grey(20, 10);
        const out = flatten(image, [{ tool: 'redact', x: 2, y: 3, width: 5, height: 4 }]);
        for (let y = 3; y < 7; y++) {
            for (let x = 2; x < 7; x++) expect(pixel(out, x, y)).toEqual([0, 0, 0, 255]);
        }
        expect(pixel(out, 1, 3)).toEqual([100, 150, 200, 255]);
        expect(pixel(out, 7, 6)).toEqual([100, 150, 200, 255]);
        expect(pixel(out, 2, 7)).toEqual([100, 150, 200, 255]);
        expect(pixel(image, 3, 4)).toEqual([100, 150, 200, 255]);
    });

    it('overwrites every channel, so no trace of what was under a redaction is left', () => {
        const image = grey(8, 8);
        image.data.set([255, 255, 255, 10], (4 * 8 + 4) * 4);
        const out = flatten(image, [{ tool: 'redact', x: 0, y: 0, width: 8, height: 8 }]);
        expect(new Set(out.data)).toEqual(new Set([0, 255]));
        expect([...out.data].filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
    });

    it('outlines a highlight without covering its inside', () => {
        const out = flatten(grey(40, 40), [{ tool: 'highlight', x: 5, y: 5, width: 30, height: 30 }]);
        expect(pixel(out, 5, 5)).toEqual([234, 88, 12, 255]);
        expect(pixel(out, 34, 34)).toEqual([234, 88, 12, 255]);
        expect(pixel(out, 8, 20)).toEqual([234, 88, 12, 255]);
        expect(pixel(out, 9, 20)).toEqual([100, 150, 200, 255]);
        expect(pixel(out, 20, 20)).toEqual([100, 150, 200, 255]);
        expect(pixel(out, 4, 4)).toEqual([100, 150, 200, 255]);
    });

    it('applies marks in order, so a later redaction covers an earlier highlight', () => {
        const out = flatten(grey(20, 20), [
            { tool: 'highlight', x: 0, y: 0, width: 20, height: 20 },
            { tool: 'redact', x: 0, y: 0, width: 20, height: 20 },
        ]);
        expect(pixel(out, 0, 0)).toEqual([0, 0, 0, 255]);
    });

    it('keeps a thin highlight inside its own box', () => {
        const out = flatten(grey(20, 20), [{ tool: 'highlight', x: 2, y: 2, width: 4, height: 4 }]);
        expect(pixel(out, 2, 2)).toEqual([234, 88, 12, 255]);
        expect(pixel(out, 6, 6)).toEqual([100, 150, 200, 255]);
    });
});
