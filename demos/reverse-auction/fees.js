/**
 * What the app charges, in plain numbers. This is the demo fee schedule: it uses the
 * tiers in engine.js (FEE_TIERS) and adds nothing new. The fee is a percent of the goods
 * sold at the final price. There is no listing fee and no sign-up fee in the demo.
 */
import { FEE_TIERS, feeRate, roundMoney } from "./engine.js";

export { FEE_TIERS };

/** The fee on one sale: units at the final price. Rounded to the cent. */
export function saleFee({ unitPrice, quantity }) {
  const price = Number(unitPrice) || 0;
  const units = Math.max(0, Math.floor(Number(quantity) || 0));
  const gross = roundMoney(price * units);
  const rate = feeRate(price);
  const fee = roundMoney(gross * rate);
  return { unitPrice: roundMoney(price), quantity: units, gross, rate, fee, net: roundMoney(gross - fee) };
}

/** Rows for the fee table: tier label, rate, and a worked example at a price inside the tier. */
export function feeTable() {
  const examples = [20, 50, 100, 400, 1200];
  return FEE_TIERS.map((tier, index) => ({
    label: tier.label,
    rate: tier.rate,
    example: saleFee({ unitPrice: examples[index], quantity: 10 }),
  }));
}
