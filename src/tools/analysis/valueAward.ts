import type { z } from 'zod';
import { ValueAwardSchema } from '../../schema.js';
import {
  compactResult,
  formatMiles,
  renderTable,
  type Column,
} from '../format.js';
import { errorResult } from '../seatsApi.js';

type ValueAwardParams = z.infer<typeof ValueAwardSchema>;

interface ValuedAward {
  readonly label: string;
  readonly miles: number;
  readonly taxes: number;
  readonly taxesLabel: string;
  readonly cashAvoided: number;
  readonly cpm: number;
  readonly currencyMismatch: boolean;
}

const money = (amount: number, currency: string) =>
  `${currency} ${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/**
 * Pure calculator — deliberately makes no upstream request, so it costs nothing
 * against the partner quota and is fully deterministic.
 */
export async function valueAwardTool(params: ValueAwardParams) {
  try {
    const {
      cashPrice,
      cashPriceBasis = 'per_passenger',
      cashCurrency = 'USD',
      passengers = 1,
      targetCpm,
      awards,
    } = params;

    const toTotal = (amount: number, basis: 'per_passenger' | 'total') =>
      basis === 'total' ? amount : amount * passengers;

    const cashTotal = toTotal(cashPrice, cashPriceBasis);

    const valued: ValuedAward[] = awards.map((award, index) => {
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

      return {
        label:
          award.label ??
          [award.source, `${formatMiles(award.miles)} miles`]
            .filter(Boolean)
            .join(' ') ??
          `award ${index + 1}`,
        miles: milesTotal,
        taxes: taxesTotal,
        taxesLabel: taxesTotal > 0 ? money(taxesTotal, currency) : '-',
        cashAvoided,
        cpm: (cashAvoided * 100) / milesTotal,
        currencyMismatch,
      };
    });

    const ranked = [...valued].sort((a, b) => b.cpm - a.cpm);
    const best = ranked[0];
    const anyMismatch = ranked.some((award) => award.currencyMismatch);

    const columns: Column<ValuedAward>[] = [
      {
        header: 'AWARD',
        value: (row) => `${row.label}${row.currencyMismatch ? ' (*)' : ''}`,
      },
      {
        header: 'MILES',
        align: 'right',
        value: (row) => row.miles.toLocaleString('en-US'),
      },
      { header: 'TAXES', align: 'right', value: (row) => row.taxesLabel },
      {
        header: 'CASH AVOIDED',
        align: 'right',
        value: (row) => money(row.cashAvoided, cashCurrency),
      },
      {
        header: 'CPM',
        align: 'right',
        value: (row) => `${row.cpm.toFixed(2)}c`,
      },
    ];

    if (targetCpm !== undefined) {
      columns.push({
        header: 'VS TARGET',
        align: 'right',
        value: (row) => {
          const delta = row.cpm - targetCpm;
          return `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}c`;
        },
      });
    }

    const verdict = best
      ? targetCpm === undefined
        ? `Best value: ${best.label} at ${best.cpm.toFixed(2)} cents per mile.`
        : `Best value: ${best.label} at ${best.cpm.toFixed(2)} cents per mile — ${(
            best.cpm / targetCpm
          ).toFixed(1)}x your ${targetCpm.toFixed(2)}c baseline.`
      : undefined;

    return compactResult({
      label: `Award value vs ${money(cashPrice, cashCurrency)} ${
        cashPriceBasis === 'total' ? 'total' : 'per passenger'
      } x ${passengers} passenger${passengers === 1 ? '' : 's'} = ${money(
        cashTotal,
        cashCurrency
      )} total cash`,
      body: renderTable(ranked, columns),
      shown: ranked.length,
      unit: 'awards',
      headerNotes:
        targetCpm === undefined
          ? []
          : [`Baseline target: ${targetCpm.toFixed(2)} cents per mile.`],
      footerNotes: [
        verdict,
        'Formula: (total cash price - total award taxes) x 100 / total miles.',
        anyMismatch
          ? '(*) Taxes are in a different currency from the cash price. No exchange rate is applied, so those taxes are excluded and the row overstates CPM. Re-run with matching currencies for an exact figure.'
          : undefined,
      ],
    });
  } catch (error) {
    return errorResult('valuing awards', error);
  }
}
