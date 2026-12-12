import { getLocale } from '../paraglide/runtime';

/** Presentational language only. The gateway must not read browser storage. */
export function gatewaySearch(params: Readonly<Record<string, string>> = {}): string {
    return new URLSearchParams({ ...params, lang: getLocale() }).toString();
}
