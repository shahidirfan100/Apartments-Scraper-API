import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import * as apartmentHelpers from '../src/apartments.js';

import {
    buildNextPageUrl,
    buildSearchUrl,
    classifySearchPage,
    extractAmenitiesFromMedia,
    extractJsonLd,
    filterItems,
    isChallengePage,
    isDetailUrl,
    locationToSlug,
    mapProperty,
    normalizeFilters,
    normalizeInput,
    parseDetailPage,
    parseSearchPage,
    resolveLocationUrl,
} from '../src/apartments.js';

function searchPage({
    items = [],
    page = 1,
    pages = 3,
    total = 100,
    next = 'https://www.apartments.com/brooklyn-ny/2/',
} = {}) {
    const collection = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'CollectionPage',
                mainEntity: {
                    '@type': 'ItemList',
                    itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, item })),
                },
            },
        ],
    };
    return `<html><head><title>Apartments for Rent in Brooklyn NY</title><link rel="next" href="${next}"></head><body><span class="pageRange">Page ${page} of ${pages}</span><p class="searchResults">Showing 40 of ${total} Results</p><script type="application/ld+json">${JSON.stringify(collection)}</script></body></html>`;
}

function sampleProduct(overrides = {}) {
    return {
        '@type': ['Product', 'RealEstateListing'],
        name: 'Test Residences',
        url: 'https://www.apartments.com/test-residences-brooklyn-ny/abc123/',
        telephone: '+1-555-0100',
        description: 'Test Residences',
        mainEntity: {
            '@type': 'ApartmentComplex',
            name: 'Test Residences',
            address: {
                '@type': 'PostalAddress',
                streetAddress: '1 Test St',
                addressLocality: 'Brooklyn',
                addressRegion: 'NY',
                postalCode: '11201',
                addressCountry: 'US',
            },
            geo: { '@type': 'GeoCoordinates', latitude: 40.1, longitude: -73.9 },
            amenityFeature: [
                { '@type': 'LocationFeatureSpecification', name: 'Parking', value: 'true' },
                { '@type': 'LocationFeatureSpecification', name: 'Fitness Center', value: 'true' },
            ],
        },
        offers: {
            '@type': 'AggregateOffer',
            priceCurrency: 'USD',
            lowPrice: 2000,
            highPrice: 3500,
            availability: 'https://schema.org/InStock',
        },
        image: 'https://images.example.com/test.jpg',
        ...overrides,
    };
}

describe('location handling', () => {
    it('converts city and state names to Apartments.com slugs', () => {
        expect(locationToSlug('Brooklyn, NY')).toBe('brooklyn-ny');
        expect(locationToSlug('Austin, Texas')).toBe('austin-tx');
        expect(locationToSlug('New York, New York')).toBe('new-york-ny');
        expect(locationToSlug('New York')).toBe('new-york-ny');
        expect(locationToSlug('New York City')).toBe('new-york-ny');
        expect(locationToSlug('Williamsburg, Brooklyn, New York')).toBe('williamsburg-brooklyn-ny');
        expect(locationToSlug('NYC')).toBe('new-york-ny');
    });

    it('builds filtered search URLs', () => {
        const filters = normalizeFilters({ propertyType: 'condos', bedrooms: 1 });
        expect(buildSearchUrl('brooklyn-ny', filters)).toBe(
            'https://www.apartments.com/condos/brooklyn-ny/1-bedrooms/',
        );
    });

    it('accepts a full Apartments.com URL in location mode', async () => {
        const filters = normalizeFilters({});
        await expect(resolveLocationUrl('https://www.apartments.com/austin-tx/', filters)).resolves.toBe(
            'https://www.apartments.com/austin-tx/',
        );
    });
});

describe('input normalization', () => {
    it('keeps a supplied start URL ahead of location', () => {
        const input = normalizeInput({
            startUrl: 'https://www.apartments.com/austin-tx/',
            location: 'Brooklyn, NY',
            results_wanted: 5,
            max_pages: 2,
        });
        expect(input.startUrl).toBe('https://www.apartments.com/austin-tx/');
        expect(input.location).toBe('Brooklyn, NY');
        expect(input.resultsWanted).toBe(5);
        expect(input.maxPages).toBe(2);
    });

    it('rejects non-Apartments.com URLs', () => {
        expect(() => normalizeInput({ startUrl: 'https://example.com/search' })).toThrow(
            'Only Apartments.com URLs are supported.',
        );
    });

    it('normalizes filters and rejects invalid ranges', () => {
        const filters = normalizeFilters({
            bedrooms: 'studio',
            minPrice: '1000',
            maxPrice: '2500',
            propertyType: 'apartment',
        });
        expect(filters).toEqual({
            bedrooms: 0,
            minPrice: 1000,
            maxPrice: 2500,
            propertyType: 'apartments',
        });
        expect(() => normalizeFilters({ minPrice: 3000, maxPrice: 2000 })).toThrow(
            'filters.minPrice cannot be greater than filters.maxPrice.',
        );
    });
});

describe('URL classification', () => {
    it('detects property detail URLs without flagging search URLs', () => {
        expect(isDetailUrl('https://www.apartments.com/the-fleet-brooklyn-ny/fzq0ycv/')).toBe(true);
        expect(isDetailUrl('https://www.apartments.com/brooklyn-ny/')).toBe(false);
        expect(isDetailUrl('https://www.apartments.com/brooklyn-ny/2/')).toBe(false);
        expect(isDetailUrl('https://www.apartments.com/brooklyn-ny/1-bedrooms/')).toBe(false);
        expect(isDetailUrl('https://www.apartments.com/brooklyn-ny/luxury/')).toBe(false);
    });
});

describe('search page parsing', () => {
    it('reads listings and pagination metadata', () => {
        const parsed = parseSearchPage(
            searchPage({ items: [sampleProduct()] }),
            'https://www.apartments.com/brooklyn-ny/',
        );
        expect(parsed.items).toHaveLength(1);
        expect(parsed.items[0].name).toBe('Test Residences');
        expect(parsed.pageNumber).toBe(1);
        expect(parsed.totalPages).toBe(3);
        expect(parsed.totalResults).toBe(100);
        expect(parsed.nextUrl).toBe('https://www.apartments.com/brooklyn-ny/2/');
        expect(parsed.notFound).toBe(false);
    });

    it('flags a 404 page', () => {
        const parsed = parseSearchPage(
            '<html><head><title>404 Page Not Found</title></head><body></body></html>',
            'https://www.apartments.com/missing/',
        );
        expect(parsed.notFound).toBe(true);
        expect(parsed.items).toHaveLength(0);
    });
});

describe('page classification', () => {
    it('separates listing pages from empty and invalid pages', () => {
        const withItems = searchPage({ items: [sampleProduct()] });
        expect(classifySearchPage(withItems, 'https://www.apartments.com/brooklyn-ny/').kind).toBe('items');

        const empty = searchPage({ items: [], total: 0 });
        expect(classifySearchPage(empty, 'https://www.apartments.com/brooklyn-ny/').kind).toBe('empty');

        const missing = '<html><head><title></title></head><body>no data</body></html>';
        expect(classifySearchPage(missing, 'https://www.apartments.com/brooklyn-ny/').kind).toBe('invalid');

        const titleOnly = '<html><head><title>Apartments for rent</title></head><body></body></html>';
        expect(classifySearchPage(titleOnly, 'https://www.apartments.com/brooklyn-ny/').kind).toBe('invalid');

        const missingItems = searchPage({ items: [], total: 12 });
        expect(classifySearchPage(missingItems, 'https://www.apartments.com/brooklyn-ny/').kind).toBe('invalid');

        const notFound = '<html><head><title>404 Page Not Found</title></head><body></body></html>';
        expect(classifySearchPage(notFound, 'https://www.apartments.com/missing/').kind).toBe('not_found');
    });

    it('recognizes challenge pages', () => {
        expect(isChallengePage('<div id="sec-if-cpt-container"></div>')).toBe(true);
        expect(isChallengePage('<p class="scf-akamai-protected-by">Powered and protected by</p>')).toBe(true);
        expect(isChallengePage('<title>Apartments for Rent in Brooklyn NY</title>')).toBe(false);
    });
});

describe('pagination links', () => {
    it('uses rel=next when the page provides it', () => {
        expect(
            buildNextPageUrl('https://www.apartments.com/brooklyn-ny/', {
                nextUrl: 'https://www.apartments.com/brooklyn-ny/2/',
                pageNumber: 1,
                totalPages: 3,
            }),
        ).toBe('https://www.apartments.com/brooklyn-ny/2/');
    });

    it('builds the next page from the page range when rel=next is missing', () => {
        expect(buildNextPageUrl('https://www.apartments.com/brooklyn-ny/', { pageNumber: 1, totalPages: 3 })).toBe(
            'https://www.apartments.com/brooklyn-ny/2/',
        );
        expect(
            buildNextPageUrl('https://www.apartments.com/brooklyn-ny/1-bedrooms/', {
                pageNumber: 2,
                totalPages: 6,
            }),
        ).toBe('https://www.apartments.com/brooklyn-ny/1-bedrooms/3/');
        expect(buildNextPageUrl('https://www.apartments.com/brooklyn-ny/2/', { pageNumber: 2, totalPages: 6 })).toBe(
            'https://www.apartments.com/brooklyn-ny/3/',
        );
    });

    it('stops on the last page', () => {
        expect(
            buildNextPageUrl('https://www.apartments.com/brooklyn-ny/3/', { pageNumber: 3, totalPages: 3 }),
        ).toBeNull();
    });
});

describe('property mapping', () => {
    it('maps structured data and removes null fields', () => {
        const item = mapProperty(sampleProduct(), {
            searchUrl: 'https://www.apartments.com/brooklyn-ny/',
            pageNumber: 1,
            position: 1,
            scrapedAt: '2026-01-01T00:00:00.000Z',
        });

        expect(item).toMatchObject({
            name: 'Test Residences',
            url: 'https://www.apartments.com/test-residences-brooklyn-ny/abc123/',
            listing_key: 'abc123',
            phone: '+1-555-0100',
            street_address: '1 Test St',
            city: 'Brooklyn',
            state: 'NY',
            zip_code: '11201',
            country: 'US',
            latitude: 40.1,
            longitude: -73.9,
            property_type: 'Apartment Complex',
            price_min: 2000,
            price_max: 3500,
            currency: 'USD',
            availability: 'Available',
            amenities: ['Parking', 'Fitness Center'],
            image_url: 'https://images.example.com/test.jpg',
            source: 'apartments.com',
            page: 1,
            position: 1,
            scraped_at: '2026-01-01T00:00:00.000Z',
        });
        expect(item).not.toHaveProperty('description');
    });

    it('omits price and amenity fields when the listing has none', () => {
        const item = mapProperty(
            sampleProduct({
                description: 'A different description',
                offers: undefined,
                mainEntity: {
                    '@type': 'ApartmentComplex',
                    address: {},
                    geo: {},
                    amenityFeature: [],
                },
            }),
            { scrapedAt: '2026-01-01T00:00:00.000Z' },
        );

        expect(item.description).toBe('A different description');
        expect(item).not.toHaveProperty('price_min');
        expect(item).not.toHaveProperty('price_max');
        expect(item).not.toHaveProperty('amenities');
        expect(item).not.toHaveProperty('street_address');
    });

    it('parses detail pages that use an encoded JSON-LD type', () => {
        const detail = {
            '@context': 'https://schema.org',
            '@graph': [sampleProduct()],
        };
        const html = `<html><head><title>Test</title></head><body><script type="application/ld&#x2B;json">${JSON.stringify(detail)}</script></body></html>`;
        const documents = extractJsonLd(html);
        expect(documents).toHaveLength(1);
        const parsed = parseDetailPage(html, 'https://www.apartments.com/test-residences-brooklyn-ny/abc123/');
        expect(parsed.product?.name).toBe('Test Residences');
    });
});

describe('filters', () => {
    const base = {
        amenities: ['Parking', 'Fitness Center'],
        price_min: 2000,
        price_max: 3500,
    };

    it('filters by price range', () => {
        const filters = normalizeFilters({ minPrice: 2500, maxPrice: 4000 });
        expect(filterItems([base], filters)).toHaveLength(1);

        const tooExpensive = normalizeFilters({ maxPrice: 1500 });
        expect(filterItems([base], tooExpensive)).toHaveLength(0);

        const tooCheap = normalizeFilters({ minPrice: 5000 });
        expect(filterItems([base], tooCheap)).toHaveLength(0);
    });

    it('excludes listings without a price when a price filter is set', () => {
        const filters = normalizeFilters({ minPrice: 1000 });
        expect(filterItems([{ amenities: ['Parking'] }], filters)).toHaveLength(0);
    });
});

describe('ZIP resolution', () => {
    it('builds a ZIP-specific search URL from the resolved city and state', async () => {
        vi.stubGlobal('fetch', async () => ({
            ok: true,
            json: async () => ({
                places: [{ 'place name': 'Brooklyn', 'state abbreviation': 'NY' }],
            }),
        }));
        const filters = normalizeFilters({});
        await expect(resolveLocationUrl('11201', filters)).resolves.toBe(
            'https://www.apartments.com/brooklyn-ny-11201/',
        );
        vi.unstubAllGlobals();
    });
});
it('ignores filters when a start URL is supplied', () => {
    const input = normalizeInput({
        startUrl: 'https://www.apartments.com/austin-tx/',
        filters: { minPrice: 5000, maxPrice: 1000 },
    });
    expect(input.filters).toEqual({
        bedrooms: null,
        minPrice: null,
        maxPrice: null,
        propertyType: 'apartments',
    });
});

it('reads amenities and the fallback photo from a search placard', () => {
    const html = `<html><body><article data-listingid="abc123" data-listing-photo="https://images.example.com/photo.jpg"><a class="property-link property-amenities" href="#">Pets Allowed, Fitness Center</a></article></body></html>`;
    const parsed = parseSearchPage(html, 'https://www.apartments.com/brooklyn-ny/');
    expect(parsed.placards.abc123).toEqual({
        amenities: ['Pets Allowed', 'Fitness Center'],
        image: 'https://images.example.com/photo.jpg',
    });
});
describe('media metadata', () => {
    it('extracts amenity labels from media text', () => {
        const labels = extractAmenitiesFromMedia([
            { AltText: 'Rooftop Pool - The Bay' },
            { AltText: 'Fitness Center - The Bay' },
            { Description: 'Pickleball Court' },
            { AltText: '2BR, 2BA - Balcony - Ocean Drive' },
            { AltText: 'Parking Garage - The Bay' },
        ]);
        expect(labels).toEqual(
            expect.arrayContaining(['Pool', 'Fitness Center', 'Pickleball Court', 'Balcony', 'Parking Garage']),
        );
    });
});

for (const [input, wanted, slug, expectedPages] of [
    [{}, 20, 'brooklyn-ny', 1],
    [{ location: 'Austin, Texas', results_wanted: 2 }, 2, 'austin-tx', 1],
    [{ startUrl: 'https://www.apartments.com/chicago-il/', location: 'Brooklyn, NY', max_pages: 5, results_wanted: 100 }, 100, 'chicago-il', 5],
]) {
    it(`saves ${wanted} unique properties for ${slug}`, async () => {
        const raw = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
        const source = raw.replace(/^import \{[\s\S]*?\} from .*?;\r?\n/gm, '');
        const requests = [];
        const dataset = [];
        const exits = [];
        await vm.runInNewContext(`(async () => { ${source} })()`, {
            ...apartmentHelpers,
            Actor: {
                init: async () => {},
                getInput: async () => input,
                pushData: async (rows) => dataset.push(...rows),
                exit: async ({ exitCode = 0 } = {}) => exits.push(exitCode),
            },
            Impit: class {
                async fetch(url, options) {
                    if (options?.method === 'POST') return { ok: true, json: async () => ({ Items: [] }) };
                    const parts = new URL(url).pathname.split('/').filter(Boolean);
                    const page = Number(parts.at(-1)) || 1;
                    requests.push({ slug: parts[0], page });
                    const items = Array.from({ length: 25 }, (_, index) => {
                        const id = 10000 + ((page - 1) * 24) + index;
                        return sampleProduct({
                            url: `https://www.apartments.com/test-residences-${slug}/prop${id}/`,
                            name: `Property ${id}`,
                        });
                    });
                    const next = `https://www.apartments.com/${slug}/${page + 1}/`;
                    return { status: 200, text: async () => searchPage({ items, page, next, pages: 8, total: 193 }) };
                }
            },
            CookieJar: class {},
            log: { info() {}, warning() {}, debug() {}, error() {} },
            process: { env: {} },
            URL,
            setTimeout: (resolve) => resolve(),
        });
        expect(exits).toEqual([0]);
        expect(dataset).toHaveLength(wanted);
        expect(new Set(dataset.map((item) => item.listing_key)).size).toBe(wanted);
        expect(requests).toEqual(Array.from({ length: expectedPages }, (_, i) => ({ slug, page: i + 1 })));
    });
}
