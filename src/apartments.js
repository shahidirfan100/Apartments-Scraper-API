export const DEFAULT_LOCATION = 'Brooklyn, NY';
export const DEFAULT_RESULTS_WANTED = 20;
export const DEFAULT_MAX_PAGES = 10;

const BASE_URL = 'https://www.apartments.com';
const DETAIL_KEY_PATTERN = /^[a-z0-9]{5,10}$/i;
const KNOWN_SEARCH_SEGMENTS = new Set([
    'apartments',
    'condos',
    'houses',
    'townhomes',
    'studios',
    '1-bedrooms',
    '2-bedrooms',
    '3-bedrooms',
    '4-bedrooms',
    '5-bedrooms',
    'luxury',
    'cheap',
    'pet-friendly',
    'furnished',
    'short-term',
    'corporate',
    'student-housing',
    'low-income',
    'rent-specials',
    'recent-build',
    'washer-dryer',
    'parking',
    'pool',
    'air-conditioning',
    'fitness-center',
    'elevator',
    'balcony',
    'dishwasher',
    'doorman',
    'utilities-included',
    'wheelchair-accessible',
    'garage',
    'gated',
    'hardwood-floors',
    'high-ceilings',
    'walk-in-closets',
    'yard',
    'storage-units',
    'ev-charging',
    'dog-park',
    'walk-up',
    'lofts',
    'basement',
    'living-room',
    'over-2000',
    'over-3000',
    'over-4000',
    'over-5000',
    'under-1000',
    'under-1500',
    'under-2000',
    'under-2500',
    'under-3000',
    'under-4000',
    'under-5000',
]);

const STATE_ABBREVIATIONS = {
    alabama: 'al',
    alaska: 'ak',
    arizona: 'az',
    arkansas: 'ar',
    california: 'ca',
    colorado: 'co',
    connecticut: 'ct',
    delaware: 'de',
    florida: 'fl',
    georgia: 'ga',
    hawaii: 'hi',
    idaho: 'id',
    illinois: 'il',
    indiana: 'in',
    iowa: 'ia',
    kansas: 'ks',
    kentucky: 'ky',
    louisiana: 'la',
    maine: 'me',
    maryland: 'md',
    massachusetts: 'ma',
    michigan: 'mi',
    minnesota: 'mn',
    mississippi: 'ms',
    missouri: 'mo',
    montana: 'mt',
    nebraska: 'ne',
    nevada: 'nv',
    'new hampshire': 'nh',
    'new jersey': 'nj',
    'new mexico': 'nm',
    'new york': 'ny',
    'north carolina': 'nc',
    'north dakota': 'nd',
    ohio: 'oh',
    oklahoma: 'ok',
    oregon: 'or',
    pennsylvania: 'pa',
    'rhode island': 'ri',
    'south carolina': 'sc',
    'south dakota': 'sd',
    tennessee: 'tn',
    texas: 'tx',
    utah: 'ut',
    vermont: 'vt',
    virginia: 'va',
    washington: 'wa',
    'west virginia': 'wv',
    wisconsin: 'wi',
    wyoming: 'wy',
    'district of columbia': 'dc',
};

const PROPERTY_TYPE_PREFIXES = {
    apartments: '',
    condos: 'condos/',
    houses: 'houses/',
    townhomes: 'townhomes/',
};

const PROPERTY_TYPE_ALIASES = {
    any: 'apartments',
    apartment: 'apartments',
    apartments: 'apartments',
    condo: 'condos',
    condos: 'condos',
    house: 'houses',
    houses: 'houses',
    'single-family': 'houses',
    townhome: 'townhomes',
    townhomes: 'townhomes',
    townhouse: 'townhomes',
    townhouses: 'townhomes',
};

export function normalizeText(value) {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\s+/g, ' ').trim();
    return text || null;
}

export function toNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string') return null;
    const cleaned = value.replace(/[$,]/g, '').trim();
    if (!cleaned) return null;
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
}

function positiveInteger(value, fallback) {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
    return fallback;
}

function parseBedrooms(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string') {
        const lowered = value.trim().toLowerCase();
        if (lowered === 'studio') return 0;
        if (lowered === 'any') return null;
    }
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 5) return parsed;
    throw new Error('filters.bedrooms must be 0 for studio, or an integer from 1 to 5.');
}

function parsePrice(value, label) {
    if (value === null || value === undefined || value === '') return null;
    const parsed = toNumber(String(value));
    if (parsed !== null && parsed >= 0) return parsed;
    throw new Error(`${label} must be a non-negative number.`);
}

function normalizePropertyType(value) {
    const text = normalizeText(value);
    if (!text) return 'apartments';
    const normalized = PROPERTY_TYPE_ALIASES[text.toLowerCase()];
    if (!normalized) {
        throw new Error('filters.propertyType must be one of: apartments, condos, houses, townhomes.');
    }
    return normalized;
}

export function normalizeFilters(rawFilters) {
    const filters = rawFilters && typeof rawFilters === 'object' && !Array.isArray(rawFilters) ? rawFilters : {};
    const bedrooms = parseBedrooms(filters.bedrooms);
    const minPrice = parsePrice(filters.minPrice, 'filters.minPrice');
    const maxPrice = parsePrice(filters.maxPrice, 'filters.maxPrice');
    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
        throw new Error('filters.minPrice cannot be greater than filters.maxPrice.');
    }
    return {
        bedrooms,
        minPrice,
        maxPrice,
        propertyType: normalizePropertyType(filters.propertyType),
    };
}

export function normalizeStartUrl(value) {
    let text = normalizeText(value);
    if (!text) return null;
    if (!/^https?:\/\//i.test(text)) {
        if (text.startsWith('//')) text = `https:${text}`;
        else if (text.startsWith('/')) text = `${BASE_URL}${text}`;
        else text = `https://${text}`;
    }
    const parsed = new URL(text);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'apartments.com' && !host.endsWith('.apartments.com')) {
        throw new Error('Only Apartments.com URLs are supported.');
    }
    parsed.hash = '';
    return parsed.toString();
}

export function isApartmentUrl(value) {
    const text = normalizeText(value);
    if (!text || !/apartments\.com/i.test(text)) return false;
    try {
        normalizeStartUrl(text);
        return true;
    } catch {
        return false;
    }
}

function firstStartUrl(input) {
    const candidates = [];
    if (input.startUrl) candidates.push(input.startUrl);
    if (input.url) candidates.push(input.url);
    if (Array.isArray(input.startUrls)) {
        for (const item of input.startUrls) {
            if (typeof item === 'string') candidates.push(item);
            else if (item && typeof item.url === 'string') candidates.push(item.url);
        }
    }
    for (const candidate of candidates) {
        const text = normalizeText(candidate);
        if (text) return text;
    }
    return null;
}

export function normalizeInput(rawInput) {
    const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const rawStartUrl = firstStartUrl(input);
    const startUrl = rawStartUrl ? normalizeStartUrl(rawStartUrl) : null;
    return {
        startUrl,
        location: normalizeText(input.location),
        filters: startUrl ? normalizeFilters({}) : normalizeFilters(input.filters),
        resultsWanted: positiveInteger(input.results_wanted, DEFAULT_RESULTS_WANTED),
        maxPages: positiveInteger(input.max_pages, DEFAULT_MAX_PAGES),
    };
}

export function isDetailUrl(value) {
    try {
        const parsed = new URL(value);
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments.length < 2) return false;
        const last = segments[segments.length - 1].toLowerCase();
        if (KNOWN_SEARCH_SEGMENTS.has(last)) return false;
        if (!DETAIL_KEY_PATTERN.test(last)) return false;
        return !/^\d+$/.test(last);
    } catch {
        return false;
    }
}

export function extractListingKey(value) {
    if (!value) return null;
    try {
        const parsed = new URL(value);
        const segments = parsed.pathname.split('/').filter(Boolean);
        const last = segments[segments.length - 1];
        if (!last || !DETAIL_KEY_PATTERN.test(last) || /^\d+$/.test(last)) return null;
        return last.toLowerCase();
    } catch {
        return null;
    }
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function locationToSlug(value) {
    let text = normalizeText(value);
    if (!text) return null;
    text = text.replace(/,\s*(USA|United States(?: of America)?)\.?$/i, '');

    const plain = text.toLowerCase();
    if (plain === 'new york' || plain === 'new york city') return 'new-york-ny';

    const parts = text
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);

    let joined;
    if (parts.length > 1) {
        const last = parts[parts.length - 1];
        const abbreviation = STATE_ABBREVIATIONS[last.toLowerCase()];
        if (abbreviation) parts[parts.length - 1] = abbreviation;
        joined = parts.join(' ');
    } else {
        const stateNames = Object.keys(STATE_ABBREVIATIONS).sort((a, b) => b.length - a.length);
        const trailingState = new RegExp(`\\s+(${stateNames.map(escapeRegExp).join('|')})$`, 'i');
        const match = text.match(trailingState);
        if (match) {
            const abbreviation = STATE_ABBREVIATIONS[match[1].toLowerCase()];
            text = `${text.slice(0, text.length - match[1].length).trim()} ${abbreviation}`;
        }
        joined = text;
    }

    joined = joined.replace(/\bnew york city\b/gi, 'new york').replace(/\bnyc\b/gi, 'new york ny');

    const slug = joined
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '');

    return slug || null;
}

export function buildSearchUrl(slug, filters) {
    if (!slug) throw new Error('A location is required to build a search URL.');
    const prefix = PROPERTY_TYPE_PREFIXES[filters.propertyType] || '';
    const { bedrooms } = filters;
    let bedroomSegment = '';
    if (bedrooms === 0) bedroomSegment = 'studios/';
    else if (bedrooms) bedroomSegment = `${bedrooms}-bedrooms/`;
    return `${BASE_URL}/${prefix}${slug}/${bedroomSegment}`;
}

async function lookupZip(zip) {
    try {
        const response = await fetch(`https://api.zippopotam.us/us/${zip}`, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) return null;
        const data = await response.json();
        const place = data?.places?.[0];
        if (!place) return null;
        const city = normalizeText(place['place name']);
        const state = normalizeText(place['state abbreviation'] || place.state);
        return city && state ? `${city}, ${state}` : null;
    } catch {
        return null;
    }
}

export async function resolveLocationUrl(location, filters) {
    const text = normalizeText(location);
    if (!text) throw new Error('Provide an Apartments.com URL or a location.');

    if (isApartmentUrl(text)) return normalizeStartUrl(text);

    const zipMatch = text.match(/^(\d{5})(?:-\d{4})?$/);
    let slug;
    if (zipMatch) {
        const resolved = await lookupZip(zipMatch[1]);
        if (!resolved) throw new Error(`Could not resolve ZIP code ${zipMatch[1]}.`);
        const citySlug = locationToSlug(resolved);
        if (!citySlug) throw new Error(`Could not resolve ZIP code ${zipMatch[1]}.`);
        slug = `${citySlug}-${zipMatch[1]}`;
    } else {
        slug = locationToSlug(text);
    }

    if (!slug) throw new Error('Could not resolve the provided location.');
    return buildSearchUrl(slug, filters);
}

function decodeHtml(value) {
    return value
        .replace(/&#x2B;|&#43;/gi, '+')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

function safeJsonParse(value) {
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function extractBalancedJson(text, startIndex) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = startIndex; index < text.length; index += 1) {
        const char = text[index];
        if (inString) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') inString = false;
            continue;
        }
        if (char === '"') {
            inString = true;
            continue;
        }
        if (char === '{') depth += 1;
        else if (char === '}') {
            depth -= 1;
            if (depth === 0) return text.slice(startIndex, index + 1);
        }
    }
    return null;
}

export function extractJsonLd(html) {
    const documents = [];
    const scriptPattern =
        /<script[^>]*type=["']application\/ld(?:\+|&#x2B;|&#43;)json[^"']*["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = scriptPattern.exec(html)) !== null) {
        const parsed = safeJsonParse(decodeHtml(match[1].trim()));
        if (parsed) documents.push(parsed);
    }
    if (documents.length) return documents;

    const marker = '{"@context":"https://schema.org"';
    let index = html.indexOf(marker);
    while (index !== -1) {
        const jsonText = extractBalancedJson(html, index);
        if (jsonText) {
            const parsed = safeJsonParse(jsonText);
            if (parsed) documents.push(parsed);
        }
        index = html.indexOf(marker, index + 1);
    }
    return documents;
}

function extractRelLink(html, rel) {
    const first = new RegExp(`<link[^>]*\\brel=["']${rel}["'][^>]*\\bhref=["']([^"']+)["']`, 'i');
    const second = new RegExp(`<link[^>]*\\bhref=["']([^"']+)["'][^>]*\\brel=["']${rel}["']`, 'i');
    const match = html.match(first) || html.match(second);
    return match ? decodeHtml(match[1]) : null;
}

function extractPagination(html) {
    const pageRange = html.match(
        /<span[^>]*class="[^"]*\bpageRange\b[^"]*"[^>]*>\s*Page\s+(\d+)\s+of\s+(\d+)\s*<\/span>/i,
    );
    const totalResults = html.match(/Showing\s+[\d,]+\s+of\s+([\d,]+)\s+Results/i);
    return {
        pageNumber: pageRange ? Number(pageRange[1]) : null,
        totalPages: pageRange ? Number(pageRange[2]) : null,
        totalResults: totalResults ? Number(totalResults[1].replace(/,/g, '')) : null,
        nextUrl: extractRelLink(html, 'next'),
    };
}

function pageTitle(html) {
    const match = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    return match ? decodeHtml(match[1]).trim() : '';
}

function splitAmenityText(value) {
    if (!value) return [];
    const text = decodeHtml(value)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
}

export function extractPlacardData(html) {
    const placards = {};
    const articlePattern = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi;
    let match;
    while ((match = articlePattern.exec(html)) !== null) {
        const attributes = match[1];
        const keyMatch = attributes.match(/data-listingid="([^"]+)"/i);
        if (!keyMatch) continue;
        const key = keyMatch[1];
        const body = match[2];
        const amenitiesMatch = body.match(/<a[^>]*class="[^"]*property-amenities[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
        const imageMatch =
            attributes.match(/data-listing-photo="([^"]+)"/i) || body.match(/data-listing-photo="([^"]+)"/i);
        placards[key] = {
            amenities: amenitiesMatch ? splitAmenityText(amenitiesMatch[1]) : [],
            image: imageMatch ? decodeHtml(imageMatch[1]) : null,
        };
    }
    return placards;
}

export function parseSearchPage(html, pageUrl) {
    const documents = extractJsonLd(html);
    let items = [];

    for (const document of documents) {
        const graph = document?.['@graph'] || (Array.isArray(document) ? document : [document]);
        for (const node of graph) {
            const itemList = node?.mainEntity?.itemListElement;
            if (Array.isArray(itemList) && itemList.length) {
                items = itemList.map((entry) => entry?.item).filter(Boolean);
                break;
            }
            if (node?.['@type'] === 'ItemList' && Array.isArray(node.itemListElement)) {
                items = node.itemListElement.map((entry) => entry?.item).filter(Boolean);
                break;
            }
        }
        if (items.length) break;
    }

    const title = pageTitle(html);
    return {
        items,
        placards: extractPlacardData(html),
        notFound: items.length === 0 && /page not found|404/i.test(title),
        pageUrl,
        title,
        ...extractPagination(html),
    };
}

export function isChallengePage(html) {
    return /sec-if-cpt-container|Powered and protected by|Pardon Our Interruption|Verify you are a human|cf-chl|Attention Required!|akamai-logo-sec-abc|<title>\s*Access Denied\s*<\/title>/i.test(
        html,
    );
}

export function classifySearchPage(html, pageUrl) {
    const parsed = parseSearchPage(html, pageUrl);
    if (parsed.items.length) return { kind: 'items', parsed };
    if (parsed.notFound) return { kind: 'not_found', parsed };
    if (parsed.totalResults === 0 || /(^|\D)0\s+(apartments|rentals|results?)/i.test(parsed.title)) {
        return { kind: 'empty', parsed };
    }
    if (parsed.totalPages || parsed.pageNumber) return { kind: 'empty', parsed };
    if (/apartments|rentals/i.test(parsed.title)) return { kind: 'empty', parsed };
    return { kind: 'invalid', parsed };
}

export function buildNextPageUrl(currentUrl, pagination) {
    if (pagination?.nextUrl) {
        try {
            return new URL(pagination.nextUrl, currentUrl).toString();
        } catch {
            return null;
        }
    }
    const page = pagination?.pageNumber;
    const total = pagination?.totalPages;
    if (!page || !total || page >= total) return null;
    try {
        const url = new URL(currentUrl);
        const parts = url.pathname.split('/').filter(Boolean);
        if (/^\d+$/.test(parts[parts.length - 1] || '')) parts[parts.length - 1] = String(page + 1);
        else parts.push(String(page + 1));
        url.pathname = `/${parts.join('/')}/`;
        url.search = '';
        return url.toString();
    } catch {
        return null;
    }
}

export function parseDetailPage(html, pageUrl) {
    const documents = extractJsonLd(html);
    for (const document of documents) {
        const graph = document?.['@graph'] || (Array.isArray(document) ? document : [document]);
        for (const node of graph) {
            const types = Array.isArray(node?.['@type']) ? node['@type'] : [node?.['@type']];
            if (types.includes('Product') || types.includes('RealEstateListing')) {
                return { product: node, pageUrl, title: pageTitle(html) };
            }
        }
    }
    return { product: null, pageUrl, title: pageTitle(html) };
}

function collectImages(product, complex) {
    const sources = [product?.image, complex?.image];
    const images = [];
    for (const source of sources) {
        if (!source) continue;
        const list = Array.isArray(source) ? source : [source];
        for (const entry of list) {
            const url = typeof entry === 'string' ? entry : entry?.url;
            if (typeof url === 'string' && /^https?:\/\//i.test(url)) images.push(url);
        }
    }
    return [...new Set(images)].slice(0, 10);
}

function collectAmenities(complex) {
    const features = complex?.amenityFeature;
    if (!Array.isArray(features)) return [];
    const names = [];
    for (const feature of features) {
        const name = normalizeText(feature?.name || (typeof feature === 'string' ? feature : null));
        if (name) names.push(name);
    }
    return [...new Set(names)];
}

function extractPrice(offers) {
    const low = toNumber(offers?.lowPrice);
    const high = toNumber(offers?.highPrice);
    const price = toNumber(offers?.price);
    if (low !== null || high !== null) {
        return {
            min: low ?? price ?? high,
            max: high ?? price ?? low,
        };
    }
    if (price !== null) return { min: price, max: price };
    return { min: null, max: null };
}

function mapAvailability(value) {
    const text = normalizeText(value);
    if (!text) return null;
    if (/instock/i.test(text)) return 'Available';
    if (/outofstock|soldout/i.test(text)) return 'Unavailable';
    if (/preorder|presale/i.test(text)) return 'Coming Soon';
    return text;
}

function humanizeType(value) {
    const types = Array.isArray(value) ? value : [value];
    const preferred = types.find((type) => type && type !== 'Product' && type !== 'RealEstateListing') || types[0];
    if (!preferred) return null;
    const words = String(preferred)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim();
    return words || null;
}

export function mapProperty(product, context = {}) {
    const complex = product?.mainEntity || {};
    const address = complex.address || {};
    const geo = complex.geo || {};
    const offers = product?.offers || {};
    const name = normalizeText(product?.name || complex.name);
    const description = normalizeText(product?.description);
    const images = collectImages(product, complex);
    const price = extractPrice(offers);
    const propertyUrl = normalizeText(product?.url) || context.pageUrl || null;

    const item = {
        name,
        url: propertyUrl,
        listing_key: extractListingKey(propertyUrl),
        phone: normalizeText(product?.telephone || complex.telephone),
        description: description && description !== name ? description : null,
        street_address: normalizeText(address.streetAddress),
        city: normalizeText(address.addressLocality),
        state: normalizeText(address.addressRegion),
        zip_code: normalizeText(address.postalCode),
        country: normalizeText(address.addressCountry),
        latitude: toNumber(geo.latitude),
        longitude: toNumber(geo.longitude),
        property_type: humanizeType(complex['@type'] || product?.['@type']),
        price_min: price.min,
        price_max: price.max,
        currency: normalizeText(offers.priceCurrency),
        availability: mapAvailability(offers.availability),
        amenities: collectAmenities(complex),
        image_url: images[0] || null,
        image_urls: images,
        source: 'apartments.com',
        search_url: context.searchUrl || null,
        page: context.pageNumber || null,
        position: context.position || null,
        scraped_at: context.scrapedAt || new Date().toISOString(),
    };

    return compactObject(item);
}

function compactValue(value) {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string') {
        const text = value.trim();
        return text || undefined;
    }
    if (Array.isArray(value)) {
        const list = value.map(compactValue).filter((entry) => entry !== undefined);
        return list.length ? list : undefined;
    }
    if (typeof value === 'object') return compactObject(value);
    return value;
}

export function compactObject(value) {
    const output = {};
    for (const [key, entry] of Object.entries(value)) {
        const compacted = compactValue(entry);
        if (compacted !== undefined) output[key] = compacted;
    }
    return output;
}

const MEDIA_AMENITY_KEYWORDS = [
    ['pool', 'Pool'],
    ['fitness center', 'Fitness Center'],
    ['fitness', 'Fitness Center'],
    ['gym', 'Fitness Center'],
    ['laundry', 'Laundry Facilities'],
    ['elevator', 'Elevator'],
    ['parking', 'Parking'],
    ['garage', 'Parking Garage'],
    ['doorman', 'Doorman'],
    ['concierge', 'Concierge'],
    ['clubhouse', 'Clubhouse'],
    ['rooftop', 'Rooftop'],
    ['courtyard', 'Courtyard'],
    ['pickleball', 'Pickleball Court'],
    ['tennis', 'Tennis Court'],
    ['basketball', 'Basketball Court'],
    ['spa', 'Spa'],
    ['sauna', 'Sauna'],
    ['yoga', 'Yoga Studio'],
    ['theater', 'Theater Room'],
    ['movie', 'Movie Theater'],
    ['business center', 'Business Center'],
    ['co-working', 'Co-working Space'],
    ['coworking', 'Co-working Space'],
    ['dog park', 'Dog Park'],
    ['pet', 'Pet Friendly'],
    ['dishwasher', 'Dishwasher'],
    ['washer', 'Washer/Dryer'],
    ['dryer', 'Washer/Dryer'],
    ['kitchen', 'Kitchen'],
    ['dining', 'Dining Room'],
    ['lobby', 'Lobby'],
    ['lounge', 'Lounge'],
    ['game room', 'Game Room'],
    ['conference room', 'Conference Room'],
    ['play room', 'Playroom'],
    ['playroom', 'Playroom'],
    ['mailbox', 'Mailroom'],
    ['roof', 'Rooftop'],
    ['court', 'Court'],
    ['balcony', 'Balcony'],
    ['patio', 'Patio'],
    ['deck', 'Deck'],
    ['air conditioning', 'Air Conditioning'],
    ['heating', 'Heating'],
    ['storage', 'Storage'],
    ['bike', 'Bike Storage'],
    ['ev charging', 'EV Charging'],
    ['grill', 'Grill'],
    ['playground', 'Playground'],
    ['gated', 'Gated'],
    ['controlled access', 'Controlled Access'],
    ['walk-in closet', 'Walk-in Closets'],
    ['hardwood', 'Hardwood Floors'],
    ['high ceilings', 'High Ceilings'],
    ['yard', 'Yard'],
    ['office', 'Office'],
];

const MEDIA_AMENITY_PATTERNS = MEDIA_AMENITY_KEYWORDS.map(([keyword, label]) => [
    new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i'),
    label,
]);

export function extractAmenitiesFromMedia(items) {
    const found = new Set();
    for (const item of items) {
        const text = `${item?.AltText || ''} ${item?.Description || ''}`.trim();
        if (!text) continue;
        for (const [pattern, label] of MEDIA_AMENITY_PATTERNS) {
            if (pattern.test(text)) found.add(label);
        }
    }
    for (const specific of ['Pickleball Court', 'Tennis Court', 'Basketball Court']) {
        if (found.has(specific)) found.delete('Court');
    }
    if (found.has('Parking Garage')) found.delete('Parking');
    return [...found];
}

export function filterItems(items, filters) {
    return items.filter((item) => {
        if (filters.minPrice !== null || filters.maxPrice !== null) {
            const low = item.price_min ?? item.price_max;
            const high = item.price_max ?? item.price_min;
            if (low === null || low === undefined || high === null || high === undefined) return false;
            if (filters.minPrice !== null && high < filters.minPrice) return false;
            if (filters.maxPrice !== null && low > filters.maxPrice) return false;
        }

        return true;
    });
}
