import type { z } from 'zod';
import { valueAwards, type ValuedAward } from '../../core/valueAward.js';
import { ValueAwardSchema } from '../../schema.js';
import { compactResult, renderTable, type Column } from '../format.js';
import { errorResult } from '../seatsApi.js';

type ValueAwardParams = z.infer<typeof ValueAwardSchema>;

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
    } = params;

    const valuation = valueAwards(params);
    const ranked = valuation.awards;
    const best = valuation.best;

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
      {
        header: 'TAXES',
        align: 'right',
        value: (row) => (row.taxes > 0 ? money(row.taxes, row.taxesCurrency) : '-'),
      },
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
          const delta = row.vsTarget ?? row.cpm - targetCpm;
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
        valuation.cashTotal,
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
        valuation.anyCurrencyMismatch
          ? '(*) Taxes are in a different currency from the cash price. No exchange rate is applied, so those taxes are excluded and the row overstates CPM. Re-run with matching currencies for an exact figure.'
          : undefined,
      ],
    });
  } catch (error) {
    return errorResult('valuing awards', error);
  }
}
