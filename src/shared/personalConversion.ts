/** Positive integer minor units. Round half up once, without floating point. */
export function lydToEgpMinor(lydMinor: number, rateMicros: number): bigint {
  const numerator = BigInt(lydMinor) * BigInt(rateMicros);
  return (numerator + 5_000_000n) / 10_000_000n;
}
