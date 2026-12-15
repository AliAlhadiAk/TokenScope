const MICRODOLLARS_PER_DOLLAR = 1_000_000;
const CENT_MICRODOLLARS = 10_000;

const countFormat = new Intl.NumberFormat("en-US");

/** Dollars at the display edge only; `null` means unpriced, never zero. */
export function formatMicrodollars(value: number | null): string {
  if (value === null) return "unpriced";
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("microdollars must be a non-negative safe integer");
  const dollars = value / MICRODOLLARS_PER_DOLLAR;
  if (value > 0 && value < CENT_MICRODOLLARS) return `~$${dollars.toFixed(6).replace(/0+$/, "")}`;
  return `~$${dollars.toFixed(2)}`;
}

export function formatCount(value: number): string {
  return countFormat.format(value);
}
