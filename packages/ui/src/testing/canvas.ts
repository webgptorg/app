import { vi } from 'vitest';

import type { JpegDataUrl } from '../components/feedback/jpeg';
import type { RasterImage } from '../components/feedback/raster';

/**
 * jsdom has no 2D canvas and no `ImageData`. This stand-in keeps each canvas's pixels so code that puts, draws
 * (nearest-neighbour) and reads them back can be tested; real rendering and encoding run in engine-ui's and the
 * dashboard's `test:csp` in Chromium.
 */
class FakeImageData {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;

    constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
    }
}

/** A drawable source with pixels, standing in for an `ImageBitmap` or a playing `<video>`. */
export interface FakeSource extends RasterImage {
    close: () => void;
}

export function fakeSource(image: RasterImage): FakeSource {
    return { ...image, close: vi.fn() };
}

const pixelsOf = new WeakMap<object, RasterImage>();

export function canvasPixels(canvas: HTMLCanvasElement): RasterImage | undefined {
    return pixelsOf.get(canvas);
}

function scaled(source: RasterImage, width: number, height: number): RasterImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const from =
                (Math.floor((y * source.height) / height) * source.width + Math.floor((x * source.width) / width)) * 4;
            data.set(source.data.subarray(from, from + 4), (y * width + x) * 4);
        }
    }
    return { width, height, data };
}

/**
 * `toDataURL('image/jpeg', q)` answers a JPEG data URL whose bytes are the JPEG magic, then width and height (16-bit)
 * and the quality in percent, padded to a length that grows with width × height × quality, so size stepping shows.
 */
export function fakeJpeg(width: number, height: number, quality: number): JpegDataUrl {
    const header = [0xff, 0xd8, 0xff, width >> 8, width & 0xff, height >> 8, height & 0xff, Math.round(quality * 100)];
    const padding = Math.round((width * height * quality) / 10);
    const bytes = String.fromCharCode(...header) + '\0'.repeat(padding);
    return `data:image/jpeg;base64,${btoa(bytes)}`;
}

export function installCanvasStub(): void {
    vi.stubGlobal('ImageData', FakeImageData);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        return {
            putImageData: (image: RasterImage) => {
                pixelsOf.set(this, {
                    width: image.width,
                    height: image.height,
                    data: new Uint8ClampedArray(image.data),
                });
            },
            drawImage: (source: object, _x: number, _y: number, width: number, height: number) => {
                // A canvas draws its pixels, a fake source its own; anything else (a `<video>`) draws black.
                const pixels =
                    source instanceof HTMLCanvasElement
                        ? pixelsOf.get(source)
                        : 'data' in source
                          ? (source as RasterImage)
                          : { width, height, data: new Uint8ClampedArray(width * height * 4) };
                if (pixels !== undefined) pixelsOf.set(this, scaled(pixels, width, height));
            },
            getImageData: (_x: number, _y: number, width: number, height: number) =>
                pixelsOf.get(this) ?? { width, height, data: new Uint8ClampedArray(width * height * 4) },
        } as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
        this: HTMLCanvasElement,
        _type?: string,
        quality?: unknown,
    ) {
        return fakeJpeg(this.width, this.height, typeof quality === 'number' ? quality : 0.92);
    });
}
