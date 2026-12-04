import { Actor, log } from 'apify';
import { Impit } from 'impit';
import { CookieJar } from 'tough-cookie';

import {
    buildNextPageUrl,
    classifySearchPage,
    DEFAULT_LOCATION,
    extractAmenitiesFromMedia,
    filterItems,
    isChallengePage,
    isDetailUrl,
    mapProperty,
    normalizeInput,
    parseDetailPage,
    resolveLocationUrl,
} from './apartments.js';

const PAGE_TIMEOUT_MS = 45000;
const UNBLOCKER_TIMEOUT_MS = 60000;
const MAX_ATTEMPTS = 6;
const DEFAULT_PROXY_CONFIGURATION = {
    useApifyProxy: true,
    apifyProxyGroups: ['UNBLOCKER'],
};
// Unblocker passes the page challenge. Media is cheaper and faster from a fresh residential GB or AU session.
const RESIDENTIAL_COUNTRIES = ['GB', 'IE', 'AU', 'NL'];
const MEDIA_COUNTRIES = ['GB', 'AU'];
// shortcut: media is best-effort; a few failures stop it rather than block the run.
const MEDIA_FAILURE_LIMIT = 5;

const PAGE_HEADERS = {
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
};
// The media endpoint rejects requests without the browser fetch metadata headers.
const MEDIA_HEADERS = {
    accept: 'application/json, text/plain, */*',
    'accept-language': 'en-US,en;q=0.9',
    'content-type': 'application/json',
    origin: 'https://www.apartments.com',
    'x-requested-with': 'XMLHttpRequest',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
};

let pageSession = null;
let mediaSession = null;
let mediaAttempt = 0;
let proxyWarningLogged = false;
let mediaFailures = 0;
let mediaDisabled = false;

const sleep = (milliseconds) =>
    new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });

function normalizeGroups(value) {
    return Array.isArray(value) ? value.map((group) => String(group).toUpperCase()) : [];
}

async function createApifyConfiguration(options, kind) {
    try {
        const configuration = await Actor.createProxyConfiguration({ useApifyProxy: true, ...options });
        return configuration ? { configuration, kind } : null;
    } catch (error) {
        log.debug(`Could not create the ${kind} proxy (${error.message}).`);
        return null;
    }
}

async function createProxyPools(inputProxyConfiguration) {
    const config =
        inputProxyConfiguration && typeof inputProxyConfiguration === 'object'
            ? inputProxyConfiguration
            : DEFAULT_PROXY_CONFIGURATION;
    const customUrls = Array.isArray(config.proxyUrls) && config.proxyUrls.length > 0;
    const disabled = config.useApifyProxy === false;

    if (customUrls || disabled) {
        const configuration = await Actor.createProxyConfiguration(config);
        const entry = { configuration: configuration || null, kind: 'custom' };
        return { page: [entry], media: [entry] };
    }

    if (!process.env.APIFY_PROXY_PASSWORD && !process.env.APIFY_TOKEN) {
        log.warning('No Apify proxy credentials were found. Requests will use the runner IP.');
        const entry = { configuration: null, kind: 'direct' };
        return { page: [entry], media: [entry] };
    }

    const groups = normalizeGroups(config.apifyProxyGroups);
    const wantsUnblocker = groups.length === 0 || groups.includes('UNBLOCKER');
    const fallbackGroups = groups.filter((group) => group !== 'UNBLOCKER');
    const residentialGroups = fallbackGroups.length ? fallbackGroups : ['RESIDENTIAL'];
    const countries = config.apifyProxyCountry ? [config.apifyProxyCountry] : RESIDENTIAL_COUNTRIES;

    const page = [];
    if (wantsUnblocker) {
        const unblocker = await createApifyConfiguration({ apifyProxyGroups: ['UNBLOCKER'] }, 'unblocker');
        if (unblocker) page.push(unblocker);
    }

    const media = [];
    for (const country of countries) {
        const entry = await createApifyConfiguration(
            { apifyProxyGroups: residentialGroups, apifyProxyCountry: country },
            'apify',
        );
        if (!entry) continue;
        entry.country = country;
        page.push(entry);
        if (config.apifyProxyCountry || MEDIA_COUNTRIES.includes(country)) media.push(entry);
    }
    if (!media.length) {
        for (const country of MEDIA_COUNTRIES) {
            const entry = await createApifyConfiguration(
                { apifyProxyGroups: residentialGroups, apifyProxyCountry: country },
                'apify',
            );
            if (entry) {
                entry.country = country;
                media.push(entry);
            }
        }
    }
    const rotating = await createApifyConfiguration({ apifyProxyGroups: residentialGroups }, 'apify');
    if (rotating) page.push(rotating);

    if (!page.length) page.push({ configuration: null, kind: 'direct' });
    if (!media.length) media.push({ configuration: null, kind: 'direct' });
    return { page, media };
}

async function createSession(entry) {
    let proxyUrl;
    if (entry.configuration) {
        try {
            proxyUrl = await entry.configuration.newUrl();
        } catch (error) {
            if (!proxyWarningLogged) {
                log.warning(`Could not create a proxy session (${error.message}). Requests will use the runner IP.`);
                proxyWarningLogged = true;
            }
        }
    }
    return new Impit({
        browser: 'ios18',
        timeout: entry.kind === 'unblocker' ? UNBLOCKER_TIMEOUT_MS : PAGE_TIMEOUT_MS,
        cookieJar: new CookieJar(),
        ...(proxyUrl ? { proxyUrl } : {}),
        // Unblocker terminates TLS with its own certificate, so impit cannot verify it.
        ...(entry.kind === 'unblocker' ? { ignoreTlsErrors: true } : {}),
    });
}

async function getPageSession(pool, attempt) {
    if (!pageSession) pageSession = await createSession(pool[(attempt - 1) % pool.length]);
    return pageSession;
}

function resetPageSession() {
    pageSession = null;
}

async function getMediaSession(pool) {
    if (!mediaSession) {
        mediaAttempt += 1;
        mediaSession = await createSession(pool[(mediaAttempt - 1) % pool.length]);
    }
    return mediaSession;
}

function resetMediaSession() {
    mediaSession = null;
}

function failureMessage(reason) {
    if (/challenge|denied|403/i.test(reason)) {
        return 'Apartments.com returned a bot challenge instead of listings. Enable the Apify Unblocker or Residential proxy and retry.';
    }
    return `Apartments.com did not return a search page (${reason}).`;
}

async function fetchPage(url, pool) {
    let lastReason = 'no response';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const client = await getPageSession(pool, attempt);
        try {
            const response = await client.fetch(url, { headers: PAGE_HEADERS });
            const html = await response.text();
            if (response.status === 404) return { status: 404, html };
            if (response.status === 200 && !isChallengePage(html)) return { status: 200, html };
            if (response.status === 200) lastReason = 'bot challenge';
            else if (response.status === 403) lastReason = 'access denied';
            else if (response.status === 429 || response.status >= 500) lastReason = `HTTP ${response.status}`;
            else return { status: response.status, html, reason: `HTTP ${response.status}` };
        } catch (error) {
            lastReason = error.message;
        }
        log.debug(`Request attempt ${attempt}/${MAX_ATTEMPTS} failed for ${url}: ${lastReason}`);
        resetPageSession();
        if (attempt < MAX_ATTEMPTS) await sleep(Math.min(1500 * 2 ** (attempt - 1), 8000) + Math.random() * 500);
    }
    return { status: 0, html: '', reason: lastReason };
}

async function fetchMediaItems(client, listingKey, referer) {
    const response = await client.fetch('https://www.apartments.com/services/property/media/', {
        method: 'POST',
        headers: { ...MEDIA_HEADERS, referer },
        body: JSON.stringify({ ListingKey: listingKey, ListingType: 5 }),
    });
    if (!response.ok) throw new Error(`Media request returned HTTP ${response.status}`);
    const data = await response.json();
    return Array.isArray(data?.Items) ? data.Items : [];
}

async function fetchMediaWithRetry(listingKey, referer, mediaPool) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const client = await getMediaSession(mediaPool);
        try {
            return await fetchMediaItems(client, listingKey, referer);
        } catch (error) {
            lastError = error;
            resetMediaSession();
            if (!/HTTP 403|HTTP 429|HTTP 5\d\d/.test(error.message)) break;
        }
    }
    throw lastError;
}

async function enrichWithMedia(items, referer, mediaPool) {
    if (mediaDisabled) return items;
    for (const item of items) {
        if (!item.listing_key) continue;
        try {
            const media = await fetchMediaWithRetry(item.listing_key, referer, mediaPool);
            if (!media.length) continue;
            const urls = [
                ...new Set(
                    media
                        .map((entry) => entry?.Url)
                        .filter((url) => typeof url === 'string' && /^https?:\/\//.test(url)),
                ),
            ];
            const labels = extractAmenitiesFromMedia(media);
            if (urls.length) {
                item.image_urls = urls;
                item.image_url = urls[0];
            }
            if (labels.length) {
                item.amenities = [...new Set([...(item.amenities || []), ...labels])];
            }
        } catch (error) {
            mediaFailures += 1;
            if (mediaFailures === 1) log.warning(`Media metadata is unavailable (${error.message}).`);
            if (mediaFailures >= MEDIA_FAILURE_LIMIT) {
                mediaDisabled = true;
                log.warning('Stopped requesting media metadata after repeated failures.');
                break;
            }
        }
    }
    return items;
}

function pageItems(parsed, scrapedAt) {
    return parsed.items.map((product, index) => {
        const item = mapProperty(product, {
            searchUrl: parsed.pageUrl,
            pageNumber: parsed.pageNumber,
            position: index + 1,
            scrapedAt,
        });
        const placard = parsed.placards?.[item.listing_key];
        if (placard?.amenities?.length) {
            item.amenities = [...new Set([...(item.amenities || []), ...placard.amenities])];
        }
        if (!item.image_url && placard?.image) {
            item.image_url = placard.image;
            item.image_urls = [placard.image];
        }
        return item;
    });
}

async function scrapeSearch(startUrl, input, pools, scrapedAt) {
    let currentUrl = startUrl;
    let pagesProcessed = 0;
    let saved = 0;
    let stopReason = 'no_next_page';
    const seenPages = new Set();
    const seenListings = new Set();

    while (currentUrl && pagesProcessed < input.maxPages) {
        if (seenPages.has(currentUrl)) {
            stopReason = 'pagination_loop';
            break;
        }
        seenPages.add(currentUrl);

        const pageUrl = currentUrl;
        const response = await fetchPage(pageUrl, pools.page);
        if (response.status === 404) {
            if (pagesProcessed === 0) {
                throw new Error('Apartments.com returned 404 for the start URL. Check the URL or location.');
            }
            stopReason = 'not_found';
            break;
        }
        if (response.status !== 200) {
            if (pagesProcessed === 0) throw new Error(failureMessage(response.reason));
            stopReason = 'request_failed';
            log.warning(`Stopped after page ${pagesProcessed}: ${failureMessage(response.reason)}`);
            break;
        }

        const verdict = classifySearchPage(response.html, currentUrl);
        if (verdict.kind === 'not_found') {
            if (pagesProcessed === 0) {
                throw new Error(
                    'Apartments.com returned a not-found page for the start URL. Check the URL or location.',
                );
            }
            stopReason = 'not_found';
            break;
        }
        if (verdict.kind === 'invalid') {
            if (pagesProcessed === 0) {
                throw new Error('Apartments.com returned a page without listings data. Try again later.');
            }
            stopReason = 'unexpected_page';
            log.warning(`Stopped after page ${pagesProcessed}: the next page had no listings data.`);
            break;
        }
        if (verdict.kind === 'empty') {
            if (pagesProcessed === 0) {
                throw new Error('No listings were found on the start URL. Check the URL, location, or filters.');
            }
            stopReason = 'no_items';
            break;
        }

        const { parsed } = verdict;
        pagesProcessed += 1;
        const { pageNumber } = parsed;
        const currentPage = pageNumber || pagesProcessed;
        const mapped = pageItems(parsed, scrapedAt);
        const filtered = filterItems(mapped, input.filters);
        const batch = [];

        for (const item of filtered) {
            if (saved + batch.length >= input.resultsWanted) break;
            const key = item.listing_key || item.url;
            if (!key || seenListings.has(key)) continue;
            seenListings.add(key);
            batch.push(item);
        }

        if (batch.length) {
            await enrichWithMedia(batch, pageUrl, pools.media);
            await Actor.pushData(batch);
            saved += batch.length;
            log.info(`Saved ${batch.length} listings from page ${currentPage} | total=${saved}/${input.resultsWanted}`);
        } else {
            log.info(`Page ${currentPage} produced no matching listings | total=${saved}/${input.resultsWanted}`);
        }

        if (saved >= input.resultsWanted) {
            stopReason = 'results_reached';
            break;
        }
        if (parsed.totalPages && currentPage >= parsed.totalPages) {
            stopReason = 'last_page';
            break;
        }

        const nextUrl = buildNextPageUrl(currentUrl, parsed);
        if (!nextUrl) {
            stopReason = 'no_next_page';
            break;
        }
        currentUrl = nextUrl;
    }

    if (pagesProcessed >= input.maxPages && saved < input.resultsWanted) {
        stopReason = 'max_pages';
    }

    return { saved, pagesProcessed, stopReason };
}

async function scrapeDetail(url, pools, scrapedAt) {
    const response = await fetchPage(url, pools.page);
    if (response.status === 404) throw new Error('Apartments.com returned 404 for the property URL.');
    if (response.status !== 200) throw new Error(failureMessage(response.reason));

    const { product } = parseDetailPage(response.html, url);
    if (!product) {
        throw new Error('Could not read property data from the URL. Use a search URL or a valid property URL.');
    }

    const item = mapProperty(product, { scrapedAt });
    if (!item.name || !item.url) {
        throw new Error('The property page did not contain the expected structured data.');
    }
    await enrichWithMedia([item], url, pools.media);
    return item;
}

async function resolveTarget(input) {
    if (input.startUrl) return { url: input.startUrl, mode: 'url' };
    const location = input.location || DEFAULT_LOCATION;
    const url = await resolveLocationUrl(location, input.filters);
    return { url, mode: 'location' };
}

await Actor.init();

try {
    const rawInput = (await Actor.getInput()) || {};
    const input = normalizeInput(rawInput);
    const pools = await createProxyPools(rawInput.proxyConfiguration);

    const target = await resolveTarget(input);
    const scrapedAt = new Date().toISOString();

    log.info(
        `Starting Apartments.com scrape | mode=${target.mode} | results=${input.resultsWanted} | maxPages=${input.maxPages} | pageProxy=${pools.page[0].kind}`,
    );

    if (isDetailUrl(target.url)) {
        const item = await scrapeDetail(target.url, pools, scrapedAt);
        await Actor.pushData(item);
        log.info('Run complete | saved=1 | pages=1 | mode=detail');
    } else {
        const summary = await scrapeSearch(target.url, input, pools, scrapedAt);
        if (summary.saved === 0) {
            throw new Error('No listings were collected. Check the URL, location, filters, or proxy configuration.');
        }
        if (summary.saved < input.resultsWanted) {
            log.warning(
                `Collected ${summary.saved} of ${input.resultsWanted} requested listings | stop=${summary.stopReason}`,
            );
        }
        log.info(
            `Run complete | saved=${summary.saved} | pages=${summary.pagesProcessed} | stop=${summary.stopReason}`,
        );
    }

    await Actor.exit();
} catch (error) {
    log.error(`Run failed: ${error.message}`);
    await Actor.exit({ exitCode: 1 });
}
