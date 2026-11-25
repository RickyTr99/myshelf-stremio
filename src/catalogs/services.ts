// Streaming services: TMDB watch provider, original network, FlixPatrol slug.
// `region` forces a country when the service is not available in the profile's one (e.g. Hulu).

export interface Service {
  label: string;
  /** TMDB watch provider ID(s), "|" = any of them. */
  provider: number | string;
  network?: number;
  region?: string;
  flixpatrol?: string;
}

export const SERVICES: Record<string, Service> = {
  netflix: { label: 'Netflix', provider: 8, network: 213, flixpatrol: 'netflix' },
  prime: { label: 'Prime Video', provider: 119, network: 1024, flixpatrol: 'amazon-prime' },
  disney: { label: 'Disney+', provider: 337, network: 2739, flixpatrol: 'disney' },
  hbo: { label: 'HBO Max', provider: 1899, network: 3186, flixpatrol: 'hbo-max' },
  apple: { label: 'Apple TV+', provider: 350, network: 2552, flixpatrol: 'apple-tv' },
  paramount: { label: 'Paramount+', provider: 531, network: 4330, flixpatrol: 'paramount-plus' },
  hulu: { label: 'Hulu', provider: 15, network: 453, region: 'US', flixpatrol: 'hulu' },
  crunchyroll: { label: 'Crunchyroll', provider: 283, network: 1112, flixpatrol: 'crunchyroll' },
  discovery: { label: 'Discovery+', provider: '524|584', flixpatrol: 'discovery-plus' },
  pluto: { label: 'Pluto TV', provider: 300 },
  now: { label: 'NOW', provider: 39 },
  skygo: { label: 'Sky Go', provider: 29 },
  timvision: { label: 'Timvision', provider: 109 },
  infinity: { label: 'Mediaset Infinity', provider: 359 },
  raiplay: { label: 'RaiPlay', provider: 222 },
  mubi: { label: 'MUBI', provider: 11 },
};

/** FlixPatrol country slugs for the regions we know. */
export const FLIXPATROL_COUNTRY: Record<string, string> = {
  IT: 'italy', US: 'united-states', GB: 'united-kingdom', DE: 'germany', FR: 'france', ES: 'spain',
};
