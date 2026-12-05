import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSource, installCanvasStub } from '../../testing/canvas';
import { canCaptureTab, captureTab, TAB_CAPTURE_OPTIONS } from './capture';

function frame(width: number, height: number) {
    return fakeSource({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(5) });
}

function fakeStream(tracks: { stop: () => void }[]) {
    return {
        getVideoTracks: () => tracks,
        getTracks: () => tracks,
    } as unknown as MediaStream;
}

function devices(getDisplayMedia: () => Promise<MediaStream>): MediaDevices {
    return { getDisplayMedia: vi.fn(getDisplayMedia) } as unknown as MediaDevices;
}

describe('canCaptureTab', () => {
    it('needs getDisplayMedia', () => {
        expect(canCaptureTab(undefined)).toBe(false);
        expect(canCaptureTab({} as MediaDevices)).toBe(false);
        expect(canCaptureTab(devices(() => Promise.reject(new Error('unused'))))).toBe(true);
    });
});

describe('captureTab', () => {
    beforeEach(() => {
        installCanvasStub();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('asks for this tab only, without audio', async () => {
        const getDisplayMedia = vi.fn(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
        await captureTab({ getDisplayMedia } as unknown as MediaDevices, { settleMs: 0 });
        expect(getDisplayMedia).toHaveBeenCalledWith(TAB_CAPTURE_OPTIONS);
        expect(TAB_CAPTURE_OPTIONS).toMatchObject({
            video: { displaySurface: 'browser' },
            audio: false,
            preferCurrentTab: true,
            surfaceSwitching: 'exclude',
            monitorTypeSurfaces: 'exclude',
        });
    });

    it('reads one frame with ImageCapture, downscaled to 1920 px, and stops every track at once', async () => {
        const bitmap = frame(3840, 2160);
        const grabFrame = vi.fn(() => Promise.resolve(bitmap));
        vi.stubGlobal(
            'ImageCapture',
            vi.fn(function () {
                return { grabFrame };
            }),
        );
        const video = { stop: vi.fn() };
        const audio = { stop: vi.fn() };
        const outcome = await captureTab(
            devices(() => Promise.resolve(fakeStream([video, audio]))),
            { settleMs: 0 },
        );
        expect(outcome.kind).toBe('captured');
        if (outcome.kind === 'captured') expect([outcome.image.width, outcome.image.height]).toEqual([1920, 1080]);
        expect(grabFrame).toHaveBeenCalledOnce();
        expect(bitmap.close).toHaveBeenCalledOnce();
        expect(video.stop).toHaveBeenCalledOnce();
        expect(audio.stop).toHaveBeenCalledOnce();
    });

    it('falls back to a detached, muted video where there is no ImageCapture', async () => {
        vi.stubGlobal('ImageCapture', undefined);
        const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
        vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(800);
        vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(600);
        const appended = vi.spyOn(document.body, 'appendChild');
        const track = { stop: vi.fn() };
        const outcome = await captureTab(
            devices(() => Promise.resolve(fakeStream([track]))),
            { settleMs: 0 },
        );
        expect(outcome.kind).toBe('captured');
        if (outcome.kind === 'captured') expect([outcome.image.width, outcome.image.height]).toEqual([800, 600]);
        expect(play).toHaveBeenCalledOnce();
        expect(appended).not.toHaveBeenCalled();
        expect(track.stop).toHaveBeenCalledOnce();
    });

    it('reports a declined prompt', async () => {
        const outcome = await captureTab(
            devices(() => Promise.reject(new DOMException('no', 'NotAllowedError'))),
            { settleMs: 0 },
        );
        expect(outcome).toEqual({ kind: 'declined' });
    });

    it('reports any other failure, and still stops the tracks', async () => {
        expect(
            await captureTab(
                devices(() => Promise.reject(new Error('boom'))),
                { settleMs: 0 },
            ),
        ).toEqual({
            kind: 'failed',
        });
        const track = { stop: vi.fn() };
        vi.stubGlobal(
            'ImageCapture',
            vi.fn(function () {
                return { grabFrame: () => Promise.reject(new Error('no frame')) };
            }),
        );
        expect(
            await captureTab(
                devices(() => Promise.resolve(fakeStream([track]))),
                { settleMs: 0 },
            ),
        ).toEqual({
            kind: 'failed',
        });
        expect(track.stop).toHaveBeenCalledOnce();
    });

    it('reports a stream without video', async () => {
        expect(
            await captureTab(
                devices(() => Promise.resolve(fakeStream([]))),
                { settleMs: 0 },
            ),
        ).toEqual({
            kind: 'failed',
        });
    });
});
