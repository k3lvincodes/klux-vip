export interface LocationSuggestion {
  id: string;
  placeName: string;
  mainText: string;
  secondaryText: string;
  lat: number;
  lng: number;
  placeId?: string;
}

const searchCache = new Map<string, LocationSuggestion[]>();
const reverseCache = new Map<string, LocationSuggestion>();
const inflight = new Map<string, Promise<LocationSuggestion[]>>();

let googleLoadPromise: Promise<boolean> | null = null;
let googleAutocompleteService: any = null;
let googleGeocoder: any = null;
let googlePlacesUnavailable = false;

function getGoogleApiKey(): string {
  const key = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  if (!key || key.startsWith('your_')) return '';
  return key.trim();
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 4000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function loadGooglePlacesSdk(): Promise<boolean> {
  if (googlePlacesUnavailable) return Promise.resolve(false);
  const apiKey = getGoogleApiKey();
  if (!apiKey) return Promise.resolve(false);

  const w = window as any;
  if (w.google?.maps?.places?.AutocompleteService) {
    try {
      if (!googleAutocompleteService) {
        googleAutocompleteService = new w.google.maps.places.AutocompleteService();
      }
      if (!googleGeocoder && w.google.maps.Geocoder) {
        googleGeocoder = new w.google.maps.Geocoder();
      }
      return Promise.resolve(true);
    } catch {
      googlePlacesUnavailable = true;
      return Promise.resolve(false);
    }
  }

  if (googleLoadPromise) return googleLoadPromise;

  googleLoadPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, permanentFailure = false) => {
      if (settled) return;
      settled = true;
      if (!ok) {
        googleLoadPromise = null;
        if (permanentFailure) googlePlacesUnavailable = true;
      }
      resolve(ok);
    };

    const timeout = window.setTimeout(() => finish(false, false), 4000);

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="maps.googleapis.com/maps/api/js"]'
    );
    if (existingScript) {
      window.setTimeout(() => {
        window.clearTimeout(timeout);
        const win = window as any;
        finish(Boolean(win.google?.maps?.places?.AutocompleteService));
      }, 400);
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      window.clearTimeout(timeout);
      try {
        const win = window as any;
        if (win.google?.maps?.places?.AutocompleteService) {
          googleAutocompleteService = new win.google.maps.places.AutocompleteService();
          if (win.google.maps.Geocoder) {
            googleGeocoder = new win.google.maps.Geocoder();
          }
          finish(true);
        } else {
          finish(false);
        }
      } catch {
        finish(false);
      }
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      finish(false);
    };
    document.head.appendChild(script);
  });

  return googleLoadPromise;
}

/**
 * Instant prefix lookup from cached predictions while fresh network results load.
 */
export function getInstantPrefixSuggestions(query: string): LocationSuggestion[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const exact = searchCache.get(`${normalized}_all`);
  if (exact && exact.length > 0) return exact;

  let longestPrefixKey = '';
  for (const key of searchCache.keys()) {
    const rawKey = key.replace(/_all$/, '');
    if (normalized.startsWith(rawKey) && rawKey.length > longestPrefixKey.length) {
      longestPrefixKey = key;
    }
  }

  if (!longestPrefixKey) return [];

  const parentResults = searchCache.get(longestPrefixKey) || [];
  return parentResults.filter(
    (r) =>
      r.placeName.toLowerCase().includes(normalized) ||
      r.mainText.toLowerCase().includes(normalized)
  );
}

/**
 * Resolves exact lat/lng for a Google Places prediction when selected.
 */
export async function resolveLocationCoordinates(
  suggestion: LocationSuggestion
): Promise<LocationSuggestion | null> {
  if (Number.isFinite(suggestion.lat) && Number.isFinite(suggestion.lng) && (suggestion.lat !== 0 || suggestion.lng !== 0)) {
    return suggestion;
  }

  if (suggestion.placeId && (await loadGooglePlacesSdk()) && googleGeocoder) {
    try {
      const coords = await new Promise<{ lat: number; lng: number } | null>((resolve) => {
        const timer = window.setTimeout(() => resolve(null), 1800);
        try {
          googleGeocoder.geocode(
            { placeId: suggestion.placeId },
            (results: any[], status: string) => {
              window.clearTimeout(timer);
              if (status === 'OK' && results?.[0]?.geometry?.location) {
                const loc = results[0].geometry.location;
                resolve({ lat: loc.lat(), lng: loc.lng() });
              } else {
                resolve(null);
              }
            }
          );
        } catch {
          window.clearTimeout(timer);
          resolve(null);
        }
      });
      if (coords && (coords.lat !== 0 || coords.lng !== 0)) {
        return { ...suggestion, lat: coords.lat, lng: coords.lng };
      }
    } catch {
      // ignore geocode error
    }
  }

  try {
    const res = await fetchWithTimeout(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(suggestion.placeName)}&limit=1`,
      {},
      3000
    );
    if (res.ok) {
      const data = await res.json();
      const coords = data?.features?.[0]?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
          return { ...suggestion, lng, lat };
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Searches places starting from 1 character query.
 * Priority: Google Places JS SDK (with strict timeout) -> Mapbox -> Photon -> Nominatim.
 */
export async function searchPlaces(
  query: string,
  countryCode?: string
): Promise<LocationSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 1) return [];

  const cacheKey = `${trimmed.toLowerCase()}_${countryCode || 'all'}`;

  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey)!;
  }

  if (inflight.has(cacheKey)) {
    return inflight.get(cacheKey)!;
  }

  const prefixMatches = getInstantPrefixSuggestions(trimmed);

  const fetchPromise = (async () => {
    try {
      // 1. Primary: Google Places Autocomplete (with 1.5s timeout & instant fallback)
      if (!googlePlacesUnavailable && (await loadGooglePlacesSdk()) && googleAutocompleteService) {
        try {
          const predictions = await new Promise<any[]>((resolve) => {
            const timer = window.setTimeout(() => resolve([]), 1500);
            try {
              const req: Record<string, any> = { input: trimmed };
              if (countryCode) {
                req.componentRestrictions = { country: countryCode.toLowerCase() };
              }
              googleAutocompleteService.getPlacePredictions(
                req,
                (preds: any[] | null, status: string) => {
                  window.clearTimeout(timer);
                  if (status === 'OK' && Array.isArray(preds)) {
                    resolve(preds);
                  } else {
                    if (status === 'REQUEST_DENIED' || status === 'INVALID_REQUEST') {
                      googlePlacesUnavailable = true;
                    }
                    resolve([]);
                  }
                }
              );
            } catch {
              window.clearTimeout(timer);
              googlePlacesUnavailable = true;
              resolve([]);
            }
          });

          if (predictions.length > 0) {
            const suggestions: LocationSuggestion[] = predictions.slice(0, 7).map((p: any) => ({
              id: p.place_id || p.description,
              placeId: p.place_id,
              placeName: p.description,
              mainText: p.structured_formatting?.main_text || p.description.split(',')[0],
              secondaryText:
                p.structured_formatting?.secondary_text ||
                p.description.split(',').slice(1).join(',').trim(),
              lat: 0,
              lng: 0,
            }));
            searchCache.set(cacheKey, suggestions);
            return suggestions;
          }
        } catch {
          googlePlacesUnavailable = true;
        }
      }

      // 2. Mapbox Geocoding (if configured)
      const mapboxToken = import.meta.env.VITE_MAPBOX_TOKEN;
      if (mapboxToken && mapboxToken.startsWith('pk.')) {
        try {
          const countryParam = countryCode ? `&country=${encodeURIComponent(countryCode)}` : '';
          const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
            trimmed
          )}.json?access_token=${mapboxToken}&autocomplete=true&types=address,poi,place,neighborhood&limit=6${countryParam}`;

          const res = await fetchWithTimeout(url, {}, 3500);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.features) && data.features.length > 0) {
              const suggestions: LocationSuggestion[] = data.features.map((f: any) => {
                const secondaryParts = f.context
                  ? f.context.map((c: any) => c.text).join(', ')
                  : '';
                return {
                  id: f.id,
                  placeName: f.place_name,
                  mainText: f.text || f.place_name.split(',')[0],
                  secondaryText:
                    secondaryParts || f.place_name.split(',').slice(1).join(',').trim(),
                  lng: f.center[0],
                  lat: f.center[1],
                };
              });
              searchCache.set(cacheKey, suggestions);
              return suggestions;
            }
          }
        } catch {
          // fall through to Photon
        }
      }

      // 3. Photon (Komoot) — fast, CORS-friendly autocomplete
      try {
        const photonRes = await fetchWithTimeout(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=7`,
          {},
          3500
        );
        if (photonRes.ok) {
          const photonData = await photonRes.json();
          if (Array.isArray(photonData.features) && photonData.features.length > 0) {
            const suggestions: LocationSuggestion[] = photonData.features.map((f: any, idx: number) => {
              const props = f.properties || {};
              const coords = f.geometry?.coordinates || [0, 0];
              const mainText =
                props.name ||
                [props.housenumber, props.street].filter(Boolean).join(' ') ||
                props.city ||
                'Location';
              const secondaryParts = [
                props.street && props.name && props.street !== props.name ? props.street : null,
                props.city,
                props.state,
                props.country,
              ].filter(Boolean);
              const secondaryText = secondaryParts.join(', ');
              const placeName = secondaryText ? `${mainText}, ${secondaryText}` : mainText;
              return {
                id: String(props.osm_id || `${idx}-${placeName}`),
                placeName,
                mainText,
                secondaryText,
                lng: Number(coords[0]) || 0,
                lat: Number(coords[1]) || 0,
              };
            });
            searchCache.set(cacheKey, suggestions);
            return suggestions;
          }
        }
      } catch {
        // fall through to Nominatim
      }

      // 4. OpenStreetMap Nominatim fallback
      const nominatimCodes = countryCode
        ? `&countrycodes=${encodeURIComponent(countryCode.toLowerCase())}`
        : '';
      const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
        trimmed
      )}&format=json&addressdetails=1&limit=6${nominatimCodes}`;

      const res = await fetchWithTimeout(
        nominatimUrl,
        { headers: { Accept: 'application/json' } },
        4000
      );

      if (!res.ok) return prefixMatches;

      const data = await res.json();
      if (!Array.isArray(data)) return prefixMatches;

      const suggestions: LocationSuggestion[] = data.map((item: any) => {
        const parts = String(item.display_name || '')
          .split(',')
          .map((s) => s.trim());
        const mainText = parts[0] || 'Location';
        const secondaryText = parts.slice(1, 4).join(', ');
        return {
          id: String(item.place_id),
          placeName: item.display_name,
          mainText,
          secondaryText,
          lat: parseFloat(item.lat),
          lng: parseFloat(item.lon),
        };
      });

      searchCache.set(cacheKey, suggestions);
      return suggestions;
    } catch {
      return prefixMatches;
    } finally {
      inflight.delete(cacheKey);
    }
  })();

  inflight.set(cacheKey, fetchPromise);
  return fetchPromise;
}

export async function reverseGeocode(lat: number, lng: number): Promise<LocationSuggestion | null> {
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (reverseCache.has(cacheKey)) {
    return reverseCache.get(cacheKey)!;
  }

  try {
    const res = await fetchWithTimeout(
      `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`,
      {},
      3000
    );
    if (res.ok) {
      const data = await res.json();
      const f = data?.features?.[0];
      if (f?.properties) {
        const p = f.properties;
        const mainText =
          p.name ||
          [p.housenumber, p.street].filter(Boolean).join(' ') ||
          p.city ||
          'Selected Location';
        const secondaryText = [p.city, p.state, p.country].filter(Boolean).join(', ');
        const placeName = secondaryText ? `${mainText}, ${secondaryText}` : mainText;
        const result: LocationSuggestion = {
          id: `rev-${cacheKey}`,
          placeName,
          mainText,
          secondaryText,
          lat,
          lng,
        };
        reverseCache.set(cacheKey, result);
        return result;
      }
    }
  } catch {
    // fall through to Nominatim
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1`;
    const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 3500);
    if (res.ok) {
      const data = await res.json();
      if (data?.display_name) {
        const parts = String(data.display_name).split(',').map((s) => s.trim());
        const result: LocationSuggestion = {
          id: String(data.place_id || Date.now()),
          placeName: data.display_name,
          mainText: parts[0] || 'Current Location',
          secondaryText: parts.slice(1, 4).join(', '),
          lat,
          lng,
        };
        reverseCache.set(cacheKey, result);
        return result;
      }
    }
  } catch {
    // ignore
  }

  return {
    id: `gps-${Date.now()}`,
    placeName: `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    mainText: 'Pinned Location',
    secondaryText: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    lat,
    lng,
  };
}

export async function getCurrentUserLocation(): Promise<LocationSuggestion> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by your browser'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        try {
          const result = await reverseGeocode(latitude, longitude);
          resolve(
            result || {
              id: 'current-loc',
              placeName: `Current Location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
              mainText: 'Current Location',
              secondaryText: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
              lat: latitude,
              lng: longitude,
            }
          );
        } catch {
          resolve({
            id: 'current-loc',
            placeName: 'Current Location',
            mainText: 'Current Location',
            secondaryText: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
            lat: latitude,
            lng: longitude,
          });
        }
      },
      (error) => {
        let msg = 'Unable to retrieve location';
        if (error.code === error.PERMISSION_DENIED) {
          msg = 'Location permission was denied. Please allow location access.';
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          msg = 'Location information is unavailable.';
        } else if (error.code === error.TIMEOUT) {
          msg = 'Location request timed out.';
        }
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  });
}
