# API Discovery: Apartments.com

Date: 2026-12-04. Target: https://www.apartments.com/

## Target

Apartment rental search and property pages for the United States. Search URLs accept a city, neighborhood, state, ZIP, property type, bedroom count, price, amenities, and a page number.

## Selected API (primary)

Server-rendered HTML with JSON-LD. No browser is required.

- Search page: a `SearchResultsPage` graph with `mainEntity.itemListElement` (40 to 43 listings).
- Property page: `Product` / `RealEstateListing` JSON-LD.
- Media: `POST /services/property/media/` returns every photo and its alt text for one listing.

### Proxy split

- Page requests: Apify **Unblocker** (`apifyProxyGroups: ["UNBLOCKER"]`) through impit `ios18`. Unblocker handles the site's Akamai challenge.
- Media requests: Apify **Residential** in GB or AU. A fresh residential session can call the media endpoint without the page cookies; IE and the default pool returned 403.
- Page fallback: residential GB, IE, AU, NL, then the default pool. A challenged residential session is rotated.

## Request contract

### Search and property pages

- Method: `GET`
- Profile: impit `ios18`. Chrome, Firefox, and okhttp profiles are rejected at the edge.
- Headers: `accept` (HTML), `accept-language: en-US,en;q=0.9`
- Proxy: Apify Unblocker. `ignoreTlsErrors: true` is required because Unblocker terminates TLS with its own certificate.
- Pagination: `<link rel="next">` plus the visible `Page X of Y` marker.
- Page size: 40 to 43 listings.
- Latency: about 12 to 13 seconds per page through Unblocker.

### Media endpoint

- Method: `POST https://www.apartments.com/services/property/media/`
- Body: `{"ListingKey":"<key>","ListingType":5}`
- Required headers: `content-type: application/json`, `origin`, `referer` (the search page), `x-requested-with: XMLHttpRequest`, `sec-fetch-site: same-origin`, `sec-fetch-mode: cors`, `sec-fetch-dest: empty`, `accept-language`.
- Proxy: Apify Residential GB or AU. The first request on a fresh GB session returned 49, 103, and 38 photos for three listings. IE and the default pool returned 403 on all three.
- Response: `{ "ListingKey": "...", "Items": [{ "Url": "...", "Description": "...", "AltText": "..." }], "FoundMatchingScene": ... }`

### ZIP resolution

`GET https://api.zippopotam.us/us/<zip>` returns the city and state. The search URL is `https://www.apartments.com/<city>-<state>-<zip>/`, verified with ZIP 11201. A bare `/11201/` URL returns 404.

## Response shape

Search listing item:

```json
{
    "@type": ["Product", "RealEstateListing"],
    "name": "FOUND Study Brooklyn Heights",
    "url": "https://www.apartments.com/found-study-brooklyn-heights-brooklyn-ny/vh82btd/",
    "telephone": "551-205-0753",
    "description": "FOUND Study Brooklyn Heights Apartments",
    "mainEntity": {
        "@type": "ApartmentComplex",
        "address": {
            "streetAddress": "97 Columbia Heights",
            "addressLocality": "Brooklyn",
            "addressRegion": "NY",
            "postalCode": "11201",
            "addressCountry": "US"
        },
        "geo": { "latitude": 40.69977, "longitude": -73.99544 },
        "amenityFeature": [{ "name": "Fitness Center" }]
    },
    "offers": {
        "@type": "AggregateOffer",
        "priceCurrency": "USD",
        "lowPrice": 1550,
        "highPrice": 3650,
        "availability": "https://schema.org/InStock"
    },
    "image": "https://images1.apartments.com/..."
}
```

Observed variants: `offers` is `AggregateOffer` (low/high), `Offer` (single `price`), or absent (3 of 40 listings). `mainEntity.@type` is `ApartmentComplex` or `Apartment`. Every sampled item had `name`, `url`, and a street address.

## Pagination

- `rel=next` is present on normal pages.
- `Page X of Y` is authoritative. Pages beyond `Y` serve page 1 content again (`/brooklyn-ny/19/` and `/25/` both returned the page 1 set), so `Y` is the stop condition.
- When `rel=next` is missing but `X < Y`, the next URL is built by appending or incrementing the trailing page segment: `/brooklyn-ny/2/`, `/brooklyn-ny/1-bedrooms/3/`.
- A repeated URL stops the loop (`pagination_loop`).

## Field mapping

| Dataset field                                            | Source                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------ |
| `name`                                                   | `item.name` or `item.mainEntity.name`                                    |
| `url`                                                    | `item.url`                                                               |
| `listing_key`                                            | last path segment of `item.url`                                          |
| `phone`                                                  | `item.telephone` or `mainEntity.telephone`                               |
| `description`                                            | `item.description` when it differs from the name                         |
| `street_address`, `city`, `state`, `zip_code`, `country` | `mainEntity.address`                                                     |
| `latitude`, `longitude`                                  | `mainEntity.geo`                                                         |
| `property_type`                                          | `mainEntity.@type` or `item.@type`                                       |
| `price_min`, `price_max`                                 | `item.offers.lowPrice` / `highPrice`, or `price`                         |
| `currency`                                               | `item.offers.priceCurrency`                                              |
| `availability`                                           | `item.offers.availability`                                               |
| `amenities`                                              | `mainEntity.amenityFeature`, the search placard link, and media alt text |
| `image_url`, `image_urls`                                | JSON-LD `image`, then the media endpoint when available                  |
| `search_url`, `page`, `position`                         | search page context                                                      |
| `scraped_at`                                             | run timestamp                                                            |

Fields a listing does not publish are omitted, not written as null.

## Profile matrix (tested 2026-12-04)

| Candidate                                                                | Result                                           | Decision                            |
| ------------------------------------------------------------------------ | ------------------------------------------------ | ----------------------------------- |
| impit `ios18` + Unblocker                                                | HTTP 200, 40 listings, about 13 s                | Selected for pages                  |
| impit `ios18` + residential GB, IE, AU, NL, default                      | HTTP 200, 2609-byte Akamai challenge on all five | Fallback only                       |
| impit `chrome` / `firefox` + residential                                 | HTTP 403 Access Denied                           | Rejected                            |
| Playwright Chromium headless (shell, full, Chrome channel) + residential | HTTP 403 Access Denied for all three             | Rejected                            |
| Playwright Chromium with a warm profile                                  | Challenge clears after about 12 s                | Not reproducible from a cold runner |
| Unblocker + `POST` media                                                 | 200/502 mixed, 10 to 60 s per request            | Rejected for media                  |
| Residential GB/AU + `POST` media                                         | 200, 3 of 3 per country, under 1 s               | Selected for media                  |

## Rejected candidates

- `POST /api/listing-search` with `X-Antiforgery-Challenge`: HTTP 403 with an empty body, even with browser cookies. The bundle also requires an Akamai sensor payload.
- AMP and query variants (`?amp=1`, `/amp/`, `?output=1`, `?view=map`, `?format=json`, `?_escaped_fragment_=`): all return the same challenge page.
- `https://apartments.com/` and `https://m.apartments.com/`: challenge or no DNS record.
- `/services/property/amenities`, `/services/placard/amenities`, `/services/property/units`: 404.

## Failure log

### 2026-12-04: every residential session was challenged

Symptom: six attempts across GB, IE, AU, NL, and the default pool all returned the 2609-byte Akamai challenge, and the run failed.

Evidence: a direct request matrix also challenged all five countries, while a page through Apify Unblocker returned 40 listings. Headless Chromium through residential was hard-blocked in all three launch modes.

Fix: Unblocker is the default page proxy. The residential country pool remains as a fallback, and the error names the challenge cause.

### 2026-12-04: media always returned 403

Symptom: `image_urls` stayed at the single JSON-LD photo; the log warned that media metadata was unavailable for every listing.

Cause: media requests used separate impit clients with empty cookie jars and only `origin`, `referer`, `content-type`, and `x-requested-with`. The endpoint needs the browser fetch metadata headers, and a residential session from a working country.

Fix: media uses a dedicated residential session in GB or AU, sends `sec-fetch-site`, `sec-fetch-mode`, and `sec-fetch-dest`, retries once on a new country after 403/429/5xx, and enriches only the saved batch. Verified 38 to 103 photo URLs per listing.

### 2026-12-04: a non-listing page failed the whole run after 8 retries

Symptom: a 200 response without JSON-LD, or a page with no listings, was retried eight times and then threw, discarding the rest of the run.

Cause: validation only accepted pages with items, a 404 marker, or zero total results.

Fix: `classifySearchPage` returns `items`, `empty`, `not_found`, or `invalid`. `empty` stops pagination cleanly; `invalid` stops with a warning after page 1. A failure after the first page now finishes with the listings already saved instead of failing the run.

### 2026-12-04: media enrichment ran before the result cap

Symptom: a 40-listing page made 40 media requests even when `results_wanted` was 20, and each request used one of four extra proxy sessions.

Fix: filter and cap the batch first, then enrich it on the single media session. Media stops after five failures and logs once.

### 2026-12-04: 8 session rotations per page

Symptom: one blocked page cost about a minute of retries and created eight residential sessions.

Fix: five bounded attempts, exponential backoff with jitter, retries only for 403, 429, 5xx, network errors, and challenges. Permanent 4xx responses return immediately.

## Risks and maintenance

- Unblocker is billed in units per successful request. The default input uses it, and the README tells users how to switch to residential.
- Unblocker terminates TLS with its own certificate. `ignoreTlsErrors: true` applies only to Unblocker sessions, which carry no credentials.
- Media works from GB and AU today. If both are blocked, `image_urls` keeps the single JSON-LD photo and the run still succeeds.
- The `ios18` impit profile is the only tested working profile. If impit changes its profile names, update this file and the session factory.
- JSON-LD field names and the `rel=next` / page range markup are the contract. A change there is a parse break, not a retryable failure.
- Amenities are incomplete by design: 4 of 40 listings published them in JSON-LD; media alt text adds labels for other listings.
