// Streaming services: TMDB watch provider, original network.
// `region` forces a country when the service is not available in the profile's one (e.g. Hulu).

export interface Service {
  label: string;
  /** TMDB watch provider ID(s), "|" = any of them. */
  provider: number | string;
  network?: number;
  /** TMDB network used only for the logo on folder covers (its shows are not the service's originals). */
  logo?: number;
  region?: string;
}

export const SERVICES: Record<string, Service> = {
  netflix: { label: 'Netflix', provider: 8, network: 213 },
  prime: { label: 'Prime Video', provider: 119, network: 1024 },
  disney: { label: 'Disney+', provider: 337, network: 2739 },
  hbo: { label: 'HBO Max', provider: 1899, network: 3186 },
  apple: { label: 'Apple TV+', provider: 350, network: 2552 },
  paramount: { label: 'Paramount+', provider: 531, network: 4330 },
  hulu: { label: 'Hulu', provider: 15, network: 453, region: 'US' },
  crunchyroll: { label: 'Crunchyroll', provider: 283, network: 1112 },
  discovery: { label: 'Discovery+', provider: '524|584', logo: 4741 },
  pluto: { label: 'Pluto TV', provider: 300, logo: 3245 },
  now: { label: 'NOW', provider: 39, logo: 5652 },
  skygo: { label: 'Sky Go', provider: 29, logo: 7520 },
  timvision: { label: 'Timvision', provider: 109, logo: 1322 },
  infinity: { label: 'Mediaset Infinity', provider: 359, logo: 7919 },
  raiplay: { label: 'RaiPlay', provider: 222, logo: 3463 },
  mubi: { label: 'MUBI', provider: 11, logo: 8303 },
};
