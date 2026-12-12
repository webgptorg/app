import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canvasPixels, fakeJpeg, fakeSource, installCanvasStub } from '../../testing/canvas';
import { canvasOf, decodeJpeg, encodeJpeg, encodeJpegToFit, isJpegDataUrl, jpegBytes, rasterize } from './jpeg';
import type { JpegEncoder } from './jpeg';

function solid(width: number, height: number, value: number) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) };
}

/** Width, height and quality from a {@link fakeJpeg}. */
function header(url: string): [number, number, number] {
    const bytes = jpegBytes(url);
    if (bytes === null) throw new Error('not a JPEG');
    return [(bytes[3] ?? 0) * 256 + (bytes[4] ?? 0), (bytes[5] ?? 0) * 256 + (bytes[6] ?? 0), bytes[7] ?? 0];
}

describe('encodeJpegToFit', () => {
    it('takes the first step that fits, best quality first', () => {
        const encode = vi.fn<JpegEncoder>((image, scale, quality) =>
            fakeJpeg(Math.round(image.width * scale), Math.round(image.height * scale), quality),
        );
        const image = solid(100, 100, 0);
        const fits = encodeJpegToFit(image, 1000, encode);
        expect(fits === null ? null : header(fits)).toEqual([100, 100, 70]);
        expect(encode.mock.calls.map(([, scale, quality]) => [scale, quality])).toEqual([
            [1, 0.85],
            [1, 0.7],
        ]);
    });

    it('gives null when even the smallest step is too big', () => {
        const encode = vi.fn<JpegEncoder>(() => fakeJpeg(1000, 1000, 1));
        expect(encodeJpegToFit(solid(10, 10, 0), 100, encode)).toBeNull();
        expect(encode).toHaveBeenCalledTimes(7);
    });
});

describe('jpegBytes', () => {
    it('reads a canonical base64 JPEG', () => {
        expect(jpegBytes(fakeJpeg(1, 1, 0.5))?.subarray(0, 3)).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
        expect(isJpegDataUrl(fakeJpeg(1, 1, 0.5))).toBe(true);
    });

    it.each([
        ['another type', 'data:image/png;base64,iVBORw0KGgo='],
        ['no bytes', 'data:image/jpeg;base64,'],
        ['broken padding', 'data:image/jpeg;base64,/9j/4A=='.replace('==', '=A')],
        ['other bytes', `data:image/jpeg;base64,${btoa('GIF89a')}`],
        ['too few bytes', `data:image/jpeg;base64,${btoa('\xff')}`],
    ])('refuses %s', (_, url) => {
        expect(jpegBytes(url)).toBeNull();
    });

    it('refuses what atob refuses', () => {
        vi.spyOn(globalThis, 'atob').mockImplementationOnce(() => {
            throw new DOMException('bad', 'InvalidCharacterError');
        });
        expect(jpegBytes(fakeJpeg(1, 1, 0.5))).toBeNull();
        vi.restoreAllMocks();
    });
});

describe('on a canvas', () => {
    beforeEach(() => {
        installCanvasStub();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('puts a raster on a canvas of its size', () => {
        const canvas = canvasOf(solid(3, 2, 7));
        expect([canvas.width, canvas.height]).toEqual([3, 2]);
        expect(canvasPixels(canvas)?.data[0]).toBe(7);
    });

    it('rasterizes a source at the size asked', () => {
        const image = rasterize(fakeSource(solid(8, 4, 9)), 4, 2);
        expect([image.width, image.height, image.data.length, image.data[0]]).toEqual([4, 2, 32, 9]);
    });

    it('encodes at full size, or scaled down', () => {
        expect(header(encodeJpeg(solid(40, 20, 0), 1, 0.85))).toEqual([40, 20, 85]);
        expect(header(encodeJpeg(solid(40, 20, 0), 0.5, 0.5))).toEqual([20, 10, 50]);
    });

    it('refuses what the browser did not encode as JPEG', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
        expect(() => encodeJpeg(solid(1, 1, 0), 1, 0.85)).toThrow('did not encode a JPEG');
    });

    it('fails without a 2D context', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        expect(() => canvasOf(solid(1, 1, 0))).toThrow('no 2D canvas');
    });

    it('decodes a JPEG data URL through createImageBitmap, never an <img>', async () => {
        const bitmap = fakeSource(solid(6, 3, 42));
        const createImageBitmap = vi.fn(() => Promise.resolve(bitmap));
        vi.stubGlobal('createImageBitmap', createImageBitmap);
        const createElement = vi.spyOn(document, 'createElement');
        const image = await decodeJpeg(fakeJpeg(6, 3, 0.8));
        expect([image.width, image.height, image.data[0]]).toEqual([6, 3, 42]);
        expect(createImageBitmap.mock.calls[0]).toEqual([expect.any(Blob)]);
        expect(createElement.mock.calls.map(([tag]) => tag)).toEqual(['canvas']);
        expect(bitmap.close).toHaveBeenCalledOnce();
    });

    it('refuses to decode anything but a JPEG data URL', async () => {
        await expect(decodeJpeg('data:image/svg+xml;base64,PHN2Zz4=')).rejects.toThrow('not a JPEG');
    });
});
