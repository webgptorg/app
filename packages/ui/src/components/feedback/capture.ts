import { rasterize } from './jpeg';
import { fitWidth } from './raster';
import type { RasterImage } from './raster';

export type CaptureOutcome =
    | { readonly kind: 'captured'; readonly image: RasterImage }
    /** The person said no in the browser's prompt, or closed it. */
    | { readonly kind: 'declined' }
    | { readonly kind: 'failed' };

/**
 * Chromium's hints for "share this tab": offer the current tab first, never a whole screen, and no switching to
 * another tab once shared. Not all are in TypeScript's DOM types yet; browsers ignore the ones they do not know.
 */
interface TabCaptureOptions extends DisplayMediaStreamOptions {
    readonly preferCurrentTab: boolean;
    readonly selfBrowserSurface: 'include';
    readonly surfaceSwitching: 'exclude';
    readonly monitorTypeSurfaces: 'exclude';
}

export const TAB_CAPTURE_OPTIONS: TabCaptureOptions = {
    video: { displaySurface: 'browser' },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'exclude',
};

/** Long enough for the browser's "sharing this tab" bar to appear and the page to settle under it. */
const SETTLE_MS = 300;

interface FrameGrabber {
    grabFrame(): Promise<ImageBitmap>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => FrameGrabber;

/** Without `getDisplayMedia` (phones, older Safari) there is no screenshot, and the report goes without one. */
export function canCaptureTab(mediaDevices: MediaDevices | undefined): mediaDevices is MediaDevices {
    return typeof mediaDevices?.getDisplayMedia === 'function';
}

/**
 * One frame of the tab the person chooses in the browser's prompt, at most 1920 px wide. Every
 * track is stopped as soon as the frame is read, so the browser's sharing indicator goes away at once. Call it from
 * the click itself: `getDisplayMedia` needs the user's activation.
 */
export async function captureTab(
    mediaDevices: MediaDevices,
    options: { readonly settleMs?: number } = {},
): Promise<CaptureOutcome> {
    let stream: MediaStream;
    try {
        stream = await mediaDevices.getDisplayMedia(TAB_CAPTURE_OPTIONS);
    } catch (error) {
        return { kind: error instanceof DOMException && error.name === 'NotAllowedError' ? 'declined' : 'failed' };
    }
    try {
        const [track] = stream.getVideoTracks();
        if (track === undefined) return { kind: 'failed' };
        await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? SETTLE_MS));
        return { kind: 'captured', image: await grabFrame(track, stream) };
    } catch {
        return { kind: 'failed' };
    } finally {
        for (const track of stream.getTracks()) track.stop();
    }
}

async function grabFrame(track: MediaStreamTrack, stream: MediaStream): Promise<RasterImage> {
    const ImageCapture = (globalThis as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
    if (ImageCapture !== undefined) {
        const bitmap = await new ImageCapture(track).grabFrame();
        try {
            const size = fitWidth(bitmap.width, bitmap.height);
            return rasterize(bitmap, size.width, size.height);
        } finally {
            bitmap.close();
        }
    }
    // Firefox and Safari: a detached, muted video plays the stream and its current frame is drawn.
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    try {
        await video.play();
        const size = fitWidth(video.videoWidth, video.videoHeight);
        return rasterize(video, size.width, size.height);
    } finally {
        video.pause();
        video.srcObject = null;
    }
}
