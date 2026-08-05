/**
 * Cents-per-mile valuation. Pure, synchronous, no upstream calls.
 *
 * UNITS WARNING. `valueAwards` works in MAJOR units (dollars) throughout,
 * because a cash fare is quoted that way. Seats.aero reports taxes in MINOR
 * units — `TotalTaxes: 560` is $5.60 — and `CollectedTrip.taxes` carries that
 * raw. Feeding a trip's taxes straight in overstates them 100x. Convert with
 * `awardFromTrip`, which is the single place that division lives.
 */

import type { CollectedTrip } from '../tools/analysis/collect.js';
import { formatMiles } from '../tools/format.js';

export type AmountBasis = 'per_passenger' | 'total';

export interface AwardInput {
  readonly label?: string;
  readonly source?: string;
  readonly miles: number;
  readonly milesBasis?: AmountBasis;
  /** MAJOR units (dollars), not the minor units Seats.aero reports. */
  readonly taxes?: number;
  readonly taxesBasis?: AmountBasis;
  readonly taxesCurrency?: string;
}

export interface ValuationInput {
  readonly cashPrice: number;
  readonly cashPriceBasis?: AmountBasis;
  readonly cashCurrency?: string;
  readonly passengers?: number;
  readonly targetCpm?: number;
  readonly awards: readonly AwardInput[];
}

export interface ValuedAward {
  readonly label: string;
  /** Totals across all passengers. */
  readonly miles: number;
  readonly taxes: number;
  readonly taxesCurrency: string;
  readonly cashAvoided: number;
  readonly cpm: number;
  /** Taxes were in another currency, so they were excluded, not converted. */
  readonly currencyMismatch: boolean;
  readonly vsTarget?: number;
}

export interface Valuation {
  readonly cashTotal: number;
  readonly cashCurrency: string;
  readonly passengers: number;
  readonly targetCpm?: number;
  /** Cents per mile, descending. */
  readonly awards: readonly ValuedAward[];
  readonly best?: ValuedAward;
  readonly anyCurrencyMismatch: boolean;
}

/**
 * The only supported way to value a collected trip. Divides Seats.aero's
 * minor-unit taxes into the major units `valueAwards` expects.
 */
export function awardFromTrip(
  trip: CollectedTrip,
  overrides: { readonly label?: string } = {}
): AwardInput {
  return {
    label:
      overrides.label ??
      [trip.source, trip.flightNumbers.join('>')].filter(Boolean).join(' '),
    source: trip.source || undefined,
    miles: trip.miles,
    milesBasis: 'per_passenger',
    taxes: trip.taxes === undefined ? 0 : trip.taxes / 100,
    taxesBasis: 'per_passenger',
    taxesCurrency: trip.taxesCurrency,
  };
}

export function valueAwards(input: ValuationInput): Valuation {
  const {
    cashPrice,
    cashPriceBasis = 'per_passenger',
    cashCurrency = 'USD',
    passengers = 1,
    targetCpm,
    awards,
  } = input;

  const toTotal = (amount: number, basis: AmountBasis) =>
    basis === 'total' ? amount : amount * passengers;

  const cashTotal = toTotal(cashPrice, cashPriceBasis);

  const valued: ValuedAward[] = awards.map((award) => {
    const milesTotal = toTotal(award.miles, award.milesBasis ?? 'per_passenger');
    const taxesTotal = toTotal(
      award.taxes ?? 0,
      award.taxesBasis ?? 'per_passenger'
    );
    const currency = award.taxesCurrency ?? cashCurrency;
    const currencyMismatch =
      currency.toUpperCase() !== cashCurrency.toUpperCase() && taxesTotal > 0;

    // Subtracting taxes denominated in another currency would be arithmetic
    // nonsense, so those are excluded and the row is flagged instead.
    const cashAvoided = currencyMismatch ? cashTotal : cashTotal - taxesTotal;
    const cpm = (cashAvoided * 100) / milesTotal;

    return {
      label:
        award.label ??
        [award.source, `${formatMiles(award.miles)} miles`]
          .filter(Boolean)
          .join(' '),
      miles: milesTotal,
      taxes: taxesTotal,
      taxesCurrency: currency,
      cashAvoided,
      cpm,
      currencyMismatch,
      ...(targetCpm === undefined ? {} : { vsTarget: cpm - targetCpm }),
    };
  });

  const ranked = [...valued].sort((a, b) => b.cpm - a.cpm);

  return {
    cashTotal,
    cashCurrency,
    passengers,
    targetCpm,
    awards: ranked,
    best: ranked[0],
    anyCurrencyMismatch: ranked.some((award) => award.currencyMismatch),
  };
}
