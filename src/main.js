import { Actor, log } from 'apify';
import { Impit } from 'impit';
import { CookieJar } from 'tough-cookie';

import {
    DEFAULT_LOCATION,
    extractAmenitiesFromMedia,
    filterItems,
    isDetailUrl,
    mapProperty,
    normalizeInput,
    parseDetailPage,
    parseSearchPage,
    resolveLocationUrl,
} from './apartments.js';

const REQUEST_TIMEOUT_MS = 60000;
const MAX_RETRIES = 8;
const DEFAULT_PROXY_CONFIGURATION = {
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
};
const FALLBACK_PROXY_COUNTRIES = ['GB', 'IE', 'AU', 'NL'];
const MEDIA_CONCURRENCY = 4;
let mediaFailures = 0;
let persistentPageClient = null;

const sleep = (milliseconds) =>
    new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });

function isBlocked(html) {
    return /<title>\s*Access Denied\s*<\/title>|Pardon Our Interruption|Verify you are a human|cf-chl|Attention Required!|sec-if-cpt-container|behavioral-content|akamai-logo-sec-abc|Powered and protected by/i.test(
        html,
    );
}

async function createProxyPool(inputProxyConfiguration) {
    const config =
        inputProxyConfiguration && typeof inputProxyConfiguration === 'object'
            ? inputProxyConfiguration
            : DEFAULT_PROXY_CONFIGURATION;
    const hasCountry = Boolean(config.apifyProxyCountry);
    const hasCustomUrls = Array.isArray(config.proxyUrls) && config.proxyUrls.length > 0;
    const disabled = config.useApifyProxy === false;

    if (hasCountry || hasCustomUrls || disabled) {
        const created = await Actor.createProxyConfiguration(config);
        return created ? [created] : [undefined];
    }

    const groups =
        Array.isArray(config.apifyProxyGroups) && config.apifyProxyGroups.length
            ? config.apifyProxyGroups
            : DEFAULT_PROXY_CONFIGURATION.apifyProxyGroups;
    const pool = [];

    for (const country of FALLBACK_PROXY_COUNTRIES) {
        try {
            const created = await Actor.createProxyConfiguration({
                ...config,
                useApifyProxy: true,
                apifyProxyGroups: groups,
                apifyProxyCountry: country,
            });
            if (created) pool.push(created);
        } catch (error) {
            log.warning(`Could not enable the ${country} proxy location: ${error.message}`);
        }
    }

    try {
        const created = await Actor.createProxyConfiguration({
            ...config,
            useApifyProxy: true,
            apifyProxyGroups: groups,
        });
        if (created) pool.push(created);
    } catch (error) {
        log.warning(`Could not enable the rotating proxy location: ${error.message}`);
    }

    return pool.length ? pool : [undefined];
}

async function createClient(proxyPool, attempt) {
    const proxyConfiguration = proxyPool[(attempt - 1) % proxyPool.length];
    let proxyUrl;
    if (proxyConfiguration) {
        try {
            proxyUrl = await proxyConfiguration.newUrl();
        } catch (error) {
            log.warning(`Could not create a proxy session: ${error.message}`);
        }
    }
    return new Impit({
        browser: 'ios18',
        timeout: REQUEST_TIMEOUT_MS,
        cookieJar: new CookieJar(),
        ...(proxyUrl ? { proxyUrl } : {}),
    });
}

async function getPageClient(proxyPool, attempt) {
    if (!persistentPageClient) persistentPageClient = await createClient(proxyPool, attempt);
    return persistentPageClient;
}

function resetPageClient() {
    persistentPageClient = null;
}

async function fetchHtml(url, proxyPool, validate) {
    let lastError;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
        const client = await getPageClient(proxyPool, attempt);
        try {
            const response = await client.fetch(url, {
                headers: {
                    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'accept-language': 'en-US,en;q=0.9',
                },
            });
            const html = await response.text();
            if (response.status === 404) return { status: 404, html };
            if (response.status === 200 && !isBlocked(html) && (!validate || validate(html))) {
                return { status: 200, html };
            }
            let reason = `HTTP ${response.status}`;
            if (response.status === 200) {
                reason = isBlocked(html) ? 'blocked page' : 'missing expected data';
            }
            lastError = new Error(reason);
            log.debug(`Request attempt ${attempt}/${MAX_RETRIES} failed for ${url}: ${reason}`);
        } catch (error) {
            lastError = error;
            log.debug(`Request attempt ${attempt}/${MAX_RETRIES} errored for ${url}: ${error.message}`);
        }
        resetPageClient();
        if (attempt < MAX_RETRIES) await sleep(attempt * 1000 + Math.random() * 500);
    }
    throw lastError || new Error(`Request failed for ${url}`);
}

async function mapWithConcurrency(items, limit, mapper) {
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;

            results[index] = await mapper(items[index], index);
        }
    });
    await Promise.all(workers);
    return results;
}

async function createMediaClients(proxyPool, count) {
    const clients = [];
    for (let index = 0; index < count; index += 1) {
        clients.push(await createClient(proxyPool, index + 1));
    }
    return clients;
}

async function fetchMediaItems(client, listingKey, referer) {
    const response = await client.fetch('https://www.apartments.com/services/property/media/', {
        method: 'POST',
        headers: {
            accept: 'application/json, text/plain, */*',
            'content-type': 'application/json',
            origin: 'https://www.apartments.com',
            referer,
            'x-requested-with': 'XMLHttpRequest',
        },
        body: JSON.stringify({ ListingKey: listingKey, ListingType: 5 }),
    });
    if (!response.ok) throw new Error(`Media request returned HTTP ${response.status}`);
    const data = await response.json();
    return Array.isArray(data?.Items) ? data.Items : [];
}

async function enrichWithMedia(items, proxyPool, referer) {
    const targets = items.filter((item) => item.listing_key);
    if (!targets.length) return items;

    const clients = await createMediaClients(proxyPool, Math.min(MEDIA_CONCURRENCY, targets.length));
    const enrichedTargets = await mapWithConcurrency(targets, clients.length, async (item, index) => {
        const start = index % clients.length;
        for (let attempt = 0; attempt < clients.length; attempt += 1) {
            const client = clients[(start + attempt) % clients.length];
            try {
                const media = await fetchMediaItems(client, item.listing_key, referer);
                if (media.length) {
                    const urls = [
                        ...new Set(
                            media
                                .map((entry) => entry?.Url)
                                .filter((url) => typeof url === 'string' && /^https?:\/\//.test(url)),
                        ),
                    ];
                    const labels = extractAmenitiesFromMedia(media);
                    const next = { ...item };
                    if (urls.length) {
                        next.image_urls = urls;
                        next.image_url = urls[0];
                    }
                    if (labels.length) {
                        next.amenities = [...new Set([...(item.amenities || []), ...labels])];
                    }
                    return next;
                }
                return item;
            } catch {
                // Try the next media client.
                continue;
            }
        }
        mediaFailures += 1;
        return item;
    });

    const enrichedByKey = new Map(enrichedTargets.map((item) => [item.listing_key, item]));
    return items.map((item) => (item.listing_key ? enrichedByKey.get(item.listing_key) || item : item));
}

function isUsableSearchPage(html, url) {
    const parsed = parseSearchPage(html, url);
    return (
        parsed.items.length > 0 ||
        parsed.notFound ||
        parsed.totalResults === 0 ||
        /0 (Apartments|Rentals)|No Results/i.test(parsed.title)
    );
}

function resolveNextUrl(nextUrl, currentUrl) {
    if (!nextUrl) return null;
    try {
        return new URL(nextUrl, currentUrl).toString();
    } catch {
        return null;
    }
}

async function scrapeSearch(startUrl, input, proxyPool, scrapedAt) {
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
        const { status, html } = await fetchHtml(pageUrl, proxyPool, (body) => isUsableSearchPage(body, pageUrl));
        if (status === 404) {
            if (pagesProcessed === 0) {
                throw new Error('Apartments.com returned 404 for the start URL. Check the URL or location.');
            }
            stopReason = 'not_found';
            break;
        }

        const parsed = parseSearchPage(html, currentUrl);
        if (parsed.notFound) {
            if (pagesProcessed === 0) {
                throw new Error(
                    'Apartments.com returned a not-found page for the start URL. Check the URL or location.',
                );
            }
            stopReason = 'not_found';
            break;
        }
        if (!parsed.items.length) {
            if (pagesProcessed === 0) {
                throw new Error('No listings were found on the start URL. Check the URL, location, or filters.');
            }
            stopReason = 'no_items';
            break;
        }

        pagesProcessed += 1;
        const pageNumber = parsed.pageNumber || pagesProcessed;
        const mapped = parsed.items.map((product, index) => {
            const item = mapProperty(product, {
                searchUrl: parsed.pageUrl,
                pageNumber,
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
        const amenitiesByKey = new Map();
        for (const item of mapped) {
            if (!item.listing_key) continue;
            const current = amenitiesByKey.get(item.listing_key) || [];
            if ((item.amenities?.length || 0) > current.length) {
                amenitiesByKey.set(item.listing_key, item.amenities || []);
            }
        }
        for (const item of mapped) {
            const best = amenitiesByKey.get(item.listing_key);
            if (best && best.length > (item.amenities?.length || 0)) item.amenities = best;
        }
        const enriched = await enrichWithMedia(mapped, proxyPool, pageUrl);
        const filtered = filterItems(enriched, input.filters);
        const batch = [];

        for (const item of filtered) {
            if (saved + batch.length >= input.resultsWanted) break;
            const key = item.listing_key || item.url;
            if (!key || seenListings.has(key)) continue;
            seenListings.add(key);
            batch.push(item);
        }

        if (batch.length) {
            await Actor.pushData(batch);
            saved += batch.length;
            log.info(`Saved ${batch.length} listings from page ${pageNumber} | total=${saved}/${input.resultsWanted}`);
        } else {
            log.info(`Page ${pageNumber} produced no matching listings | total=${saved}/${input.resultsWanted}`);
        }

        if (saved >= input.resultsWanted) {
            stopReason = 'results_reached';
            break;
        }
        if (parsed.totalPages && pageNumber >= parsed.totalPages) {
            stopReason = 'last_page';
            break;
        }

        const nextUrl = resolveNextUrl(parsed.nextUrl, currentUrl);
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

async function scrapeDetail(url, proxyPool, scrapedAt) {
    const { status, html } = await fetchHtml(url, proxyPool, (body) => Boolean(parseDetailPage(body, url).product));
    if (status === 404) throw new Error('Apartments.com returned 404 for the property URL.');

    const { product } = parseDetailPage(html, url);
    if (!product) {
        throw new Error('Could not read property data from the URL. Use a search URL or a valid property URL.');
    }

    const item = mapProperty(product, { scrapedAt });
    if (!item.name || !item.url) {
        throw new Error('The property page did not contain the expected structured data.');
    }
    const [enriched] = await enrichWithMedia([item], proxyPool, url);
    return enriched;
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
    const proxyPool = await createProxyPool(rawInput.proxyConfiguration);

    const target = await resolveTarget(input);
    const scrapedAt = new Date().toISOString();

    log.info(
        `Starting Apartments.com scrape | mode=${target.mode} | results=${input.resultsWanted} | maxPages=${input.maxPages}`,
    );

    if (isDetailUrl(target.url)) {
        const item = await scrapeDetail(target.url, proxyPool, scrapedAt);
        await Actor.pushData(item);
        if (mediaFailures > 0) log.warning(`Media metadata was unavailable for ${mediaFailures} listings.`);
        log.info('Run complete | saved=1 | pages=1 | mode=detail');
    } else {
        const summary = await scrapeSearch(target.url, input, proxyPool, scrapedAt);
        if (summary.saved === 0) {
            throw new Error('No listings were collected. Check the URL, location, filters, or proxy configuration.');
        }
        if (summary.saved < input.resultsWanted) {
            log.warning(
                `Collected ${summary.saved} of ${input.resultsWanted} requested listings | stop=${summary.stopReason}`,
            );
        }
        if (mediaFailures > 0) log.warning(`Media metadata was unavailable for ${mediaFailures} listings.`);
        log.info(
            `Run complete | saved=${summary.saved} | pages=${summary.pagesProcessed} | stop=${summary.stopReason}`,
        );
    }

    await Actor.exit();
} catch (error) {
    log.error(`Run failed: ${error.message}`);
    process.exitCode = 1;
    await Actor.exit({ exitCode: 1 });
}
