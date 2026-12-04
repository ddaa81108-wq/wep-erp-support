type Sample = { at: number; ms: number; serverMs: number | null; write: boolean };
const samples: Sample[] = [];
export function recordRoundTrip(ms: number, serverTiming: string | null, write: boolean) {
  if (!Number.isFinite(ms) || ms < 0) return;
  const match = serverTiming?.match(/(?:^|,)\s*total;dur=([\d.]+)/);
  samples.push({ at: Date.now(), ms, serverMs: match ? Number(match[1]) : null, write });
  if (samples.length > 200) samples.shift();
}
export function clearClientMeasurements() {
  samples.length = 0;
}
export function clientMeasurements() {
  const recent = samples.filter((item) => item.at > Date.now() - 3600000);
  const p95 = (values: number[]) =>
    values.length ? Math.round(values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]) : null;
  return {
    count: recent.length,
    roundTripP95: p95(recent.map((item) => item.ms)),
    serverP95: p95(recent.flatMap((item) => (item.serverMs === null ? [] : [item.serverMs]))),
    writeP95: p95(recent.filter((item) => item.write).map((item) => item.ms)),
  };
}
