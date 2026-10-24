# API Discovery: Apartments.com

Date: 2026-10-24
Target: https://www.apartments.com/brooklyn-ny/

## Selected source

Server-rendered search and property pages that expose listing data as JSON-LD (`CollectionPage` on search pages and `Product` / `RealEstateListing` on property pages).

- Method: GET
- Request profile: impit browser profile `ios18`
- Proxy: Apify Residential. GB, IE, and AU returned the US pages on every tested request; NL was close behind. US and CA were frequently served an Akamai behavioral challenge. The Actor acquires a working session, reuses its proxy and cookies for later pages, and rotates only after a blocked or invalid response.
- Pagination: `<link rel="next">` and path-based pages such as `/brooklyn-ny/2/`, `/brooklyn-ny/1-bedrooms/2/`
- Listings per search page: 40 to 43
- Fields available: name, URL, listing key, phone, description, street address, city, state, ZIP, country, latitude, longitude, property type, low/high rent, currency, availability, amenities, image URLs
- Images: `POST /services/property/media/` with `{ ListingKey, ListingType }` returns every media item for a listing. THE FLEET returned 104 image URLs; Sky Three returned 54.
- Amenities: search JSON-LD and the visible `property-amenities` placard link publish amenities for featured listings only (4 of 40 in testing). Media alt text adds more amenity labels for other listings.
- Detail page fields: full description, full community amenity list, rent range, address, phone. Detail pages are not fetched by the Actor.
- Browser required: no

## Candidate matrix

| Candidate                                    | Request profile                                                                           | Result                          | Fields                          | Pagination       | Decision            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------- | ---------------- | ------------------- |
| Search page JSON-LD                          | impit `ios18` + GB residential proxy                                                      | 200, 4/4 tested requests        | Rich                            | `rel=next`       | Selected            |
| Search page JSON-LD                          | impit `ios18` + IE residential proxy                                                      | 200, 4/4 tested requests        | Rich                            | `rel=next`       | Fallback            |
| Search page JSON-LD                          | impit `ios18` + AU residential proxy                                                      | 200, 4/4 tested requests        | Rich                            | `rel=next`       | Fallback            |
| Search page JSON-LD                          | impit `ios18` + NL residential proxy                                                      | 200, 3/4 tested requests        | Rich                            | `rel=next`       | Fallback            |
| Search page JSON-LD                          | impit `ios18` + DE residential proxy                                                      | 200, 1/4 tested requests        | Rich                            | `rel=next`       | Rejected            |
| Search page JSON-LD                          | impit `ios18` + FR residential proxy                                                      | 200 challenge page, 0/4         | None                            | Unknown          | Rejected            |
| Search page JSON-LD                          | impit `ios18` + US/CA residential proxy                                                   | 200 challenge page, no listings | None                            | Unknown          | Rejected            |
| Search page JSON-LD                          | impit `chrome142`                                                                         | 403                             | None                            | Unknown          | Rejected            |
| Search page JSON-LD                          | impit `firefox144`                                                                        | 403                             | None                            | Unknown          | Rejected            |
| Search page JSON-LD                          | impit `okhttp5`                                                                           | 403                             | None                            | Unknown          | Rejected            |
| Search page JSON-LD                          | Direct IP, iOS Safari headers                                                             | 403 after repeated requests     | None                            | Unknown          | Rejected            |
| `/api/listing-search` POST                   | impit `ios18`, residential, `X-Antiforgery-Challenge`                                     | 403, zero-byte response         | None                            | `paging` in body | Rejected            |
| `/api/listing-search` POST                   | Playwright Firefox, residential                                                           | Blocked before page load        | None                            | Unknown          | Rejected            |
| `/api/listing-search` POST                   | Playwright Chromium, residential                                                          | Blocked before page load        | None                            | Unknown          | Rejected            |
| `/services/property/media/` POST             | impit `ios18`, residential                                                                | 200, 104 items for THE FLEET    | `Url`, `Description`, `AltText` | None             | Selected for images |
| `/services/placard/unitsInfo` GET            | impit `ios18`, residential                                                                | 200                             | `UnitCount`, `IsSingleFamily`   | None             | Not used            |
| `/services/placard/renterApplicationFee` GET | impit `ios18`, residential                                                                | 200                             | `ApplicationFee`                | None             | Not used            |
| Amenities endpoint probes                    | `/services/property/amenities`, `/services/placard/amenities`, `/services/property/units` | 404                             | None                            | Unknown          | Rejected            |

## Rejected internal API evidence

The site bundle defines `POST /api/listing-search` and sends `X-Antiforgery-Challenge` from `window.aptsState.c.aft`. Replaying the request with the same anti-forgery token, cookies, referer, origin, content type, and residential proxy returned HTTP 403 with an empty body for every tested criteria shape. The endpoint appears to require a browser-generated Akamai sensor payload that is not available to a plain HTTP client.

Both Playwright Firefox and Playwright Chromium were also rejected by the site edge when routed through the same residential proxy, so browser automation did not provide a working path. The JSON-LD source is stable, structured, and reachable without a browser.

## Accepted source behavior

- Search URL patterns verified: city, neighborhood, state, ZIP, bedrooms, price, property type, amenities, page numbers, and detail URLs.
- Detail JSON-LD uses an encoded script type (`application/ld&#x2B;json`) and is decoded before parsing.
- Listings without prices, amenities, or descriptions omit those fields instead of writing null values.
- Every listing is enriched from `/services/property/media/`, so `image_urls` contains the full media set instead of the single JSON-LD photo.
- Amenities are merged from the JSON-LD `amenityFeature` list, the search placard's `property-amenities` text, and media alt-text labels. The Actor does not fetch detail pages.
- Search pages do not publish a full amenity list for every listing. A listing with no amenity data in those sources has no `amenities` field.
- A 200 response without the expected JSON-LD is treated as a retryable failure.
- A successful page session is reused for later pages, and its cookie jar persists across those pages. The client is discarded only after a blocked, invalid, or failed response.
- HTTP 403, 429, 5xx, TLS handshake failures, and blocked pages retry with a new residential session, rotating across GB, IE, AU, NL, and the default location pool.

## Risks and maintenance

- JSON-LD field names can change when Apartments.com updates its page schema.
- The `rel=next` link and page range markup are the pagination contract.
- The `ios18` impit profile is the only tested profile that returns a page; Chrome, Firefox, and okhttp profiles are blocked.
- Residential proxy availability is required for reliable access from data-center IPs.
- Media alt text is heuristic. Some amenities may be missing or grouped under a broader label, and media sets can change when a property updates its photos.
- Full amenity lists for every property remain on detail pages. The Actor intentionally does not fetch them because the project requirement is to avoid detail-page visits.
