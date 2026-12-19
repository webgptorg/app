/** The private HTTPS origin that Electron uses for the project renderer. */
export function isDesktopOrigin(origin: string): boolean {
    const url = URL.parse(origin);
    return url?.protocol === 'https:' && url.host === 'desktop.localhost' && url.origin === origin;
}
