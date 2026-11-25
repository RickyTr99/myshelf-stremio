// Streaming services: TMDB watch provider, original network.
// `region` forces a country when the service is not available in the profile's one (e.g. Hulu).

export interface Service {
  label: string;
  /** TMDB watch provider ID(s), "|" = any of them. */
  provider: number | string;
  network?: number;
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
  discovery: { label: 'Discovery+', provider: '524|584' },
  pluto: { label: 'Pluto TV', provider: 300 },
  now: { label: 'NOW', provider: 39 },
  skygo: { label: 'Sky Go', provider: 29 },
  timvision: { label: 'Timvision', provider: 109 },
  infinity: { label: 'Mediaset Infinity', provider: 359 },
  raiplay: { label: 'RaiPlay', provider: 222 },
  mubi: { label: 'MUBI', provider: 11 },
};
