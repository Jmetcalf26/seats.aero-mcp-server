/**
 * Candidate destination sets for open-ended discovery.
 *
 * The Seats.aero `search` endpoint requires a destination, so "where can I go
 * cheaply?" is always answered over a named candidate list. Whoever supplies
 * that list decides the answer, which is why it lives here as shared domain
 * data rather than being improvised per caller: if the MCP server and the web
 * app disagreed about what `caribbean` means, the same question would return
 * two different answers and neither would be reproducible.
 *
 * These are curated bets, not gazetteers. Airports with essentially no partner
 * award coverage are deliberately absent — every one of them would burn a slot
 * in the upstream page budget to produce a "no space" row that is pure noise.
 * Notable exclusions: JAC/EGE/ASE/MSO (ski, near-zero partner space — DEN and
 * SLC cover the region), SEZ/MRU (bookable in theory, effectively never from
 * North America), HAV (US booking restrictions make it a bad recommendation at
 * any price).
 *
 * A destination absent from every set is invisible to discovery. That is a
 * real limitation, and it is why the tool takes an explicit list as an
 * override and why every result states which set it ranked over.
 */

export interface DestinationSet {
  readonly name: string;
  /** Shown to the model so it can pick, and echoed in the result. */
  readonly description: string;
  readonly airports: readonly string[];
}

const SETS = [
  {
    name: 'domestic_east',
    description: 'US East Coast, Southeast and Gulf',
    airports: [
      'ATL', 'BNA', 'BOS', 'CHS', 'CLT', 'EWR', 'FLL', 'JAX', 'JFK', 'LGA',
      'MCO', 'MIA', 'MSY', 'PBI', 'PHL', 'PIT', 'RDU', 'RSW', 'SAV', 'TPA',
    ],
  },
  {
    name: 'domestic_west',
    description: 'US Midwest, Mountain, Southwest and West Coast',
    airports: [
      'ABQ', 'AUS', 'DEN', 'DFW', 'IAH', 'LAS', 'LAX', 'MCI', 'MSP', 'OAK',
      'ORD', 'PDX', 'PHX', 'RNO', 'SAN', 'SAT', 'SEA', 'SFO', 'SJC', 'SLC',
    ],
  },
  {
    name: 'sun_short_haul',
    description:
      'Warm-weather getaways within short-haul award pricing of the US East Coast',
    airports: [
      'CUN', 'CHS', 'FLL', 'LAS', 'MBJ', 'MCO', 'MIA', 'MSY', 'NAS', 'PBI',
      'PHX', 'PUJ', 'RSW', 'SAN', 'SAV', 'SJD', 'SJU', 'STT', 'TPA',
    ],
  },
  {
    name: 'caribbean_mexico',
    description: 'Caribbean islands, Mexico and Central America beach routes',
    airports: [
      'ANU', 'AUA', 'BGI', 'CUN', 'CUR', 'GCM', 'KIN', 'LIR', 'MBJ', 'MEX',
      'NAS', 'PVR', 'PUJ', 'SDQ', 'SJD', 'SJO', 'SJU', 'STT', 'STX', 'SXM',
    ],
  },
  {
    name: 'europe',
    description: 'Western, Northern and Southern Europe plus Istanbul',
    airports: [
      'AMS', 'ARN', 'ATH', 'BCN', 'BRU', 'CDG', 'CPH', 'DUB', 'FCO', 'FRA',
      'GVA', 'HEL', 'IST', 'KEF', 'LGW', 'LHR', 'LIS', 'MAD', 'MUC', 'MXP',
      'OPO', 'OSL', 'VCE', 'VIE', 'ZRH',
    ],
  },
  {
    name: 'latin_america',
    description: 'Mexico, Central and South America',
    airports: [
      'BOG', 'CTG', 'CUN', 'EZE', 'GDL', 'GIG', 'GRU', 'GUA', 'GYE', 'LIM',
      'MDE', 'MEX', 'MTY', 'PTY', 'SAL', 'SCL', 'SJO', 'UIO',
    ],
  },
  {
    name: 'asia',
    description: 'East, Southeast and South Asia',
    airports: [
      'BKK', 'BOM', 'CGK', 'DEL', 'DPS', 'HAN', 'HKG', 'HKT', 'HND', 'ICN',
      'KIX', 'KUL', 'MNL', 'NRT', 'PEK', 'PVG', 'SGN', 'SIN', 'TPE',
    ],
  },
  {
    name: 'oceania_pacific',
    description: 'Australia, New Zealand, the South Pacific and Hawaii',
    airports: ['AKL', 'BNE', 'CHC', 'HNL', 'KOA', 'LIH', 'MEL', 'NAN', 'OGG', 'PPT', 'SYD'],
  },
  {
    name: 'africa_mideast',
    description: 'Africa and the Middle East',
    airports: [
      'ACC', 'ADD', 'AUH', 'CAI', 'CMN', 'CPT', 'DOH', 'DXB', 'JED', 'JNB',
      'LOS', 'NBO', 'RUH', 'TLV',
    ],
  },
  {
    name: 'canada',
    description: 'Canada',
    airports: ['YEG', 'YHZ', 'YOW', 'YQB', 'YUL', 'YVR', 'YWG', 'YYC', 'YYZ'],
  },
] as const satisfies readonly DestinationSet[];

export type DestinationSetName = (typeof SETS)[number]['name'];

export const DESTINATION_SETS: readonly DestinationSet[] = SETS;

export const DESTINATION_SET_NAMES = SETS.map((set) => set.name) as [
  DestinationSetName,
  ...DestinationSetName[],
];

export function destinationSet(name: string): DestinationSet | undefined {
  return SETS.find((set) => set.name === name);
}

/** `domestic_east — US East Coast, Southeast and Gulf (20 airports)`, for tool descriptions. */
export function describeDestinationSets(): string {
  return SETS.map(
    (set) => `${set.name} — ${set.description} (${set.airports.length} airports)`
  ).join('; ');
}
