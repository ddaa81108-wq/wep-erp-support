export function privateAmount(minor: number, decimals: number) {
  const whole = BigInt(minor) / 10n ** BigInt(decimals);
  const fraction = (BigInt(minor) % 10n ** BigInt(decimals)).toString().padStart(decimals, '0');
  return `${whole.toLocaleString('en-US')}.${fraction}`;
}
export function privateDecimal(minor: number, decimals: number) {
  return privateAmount(minor, decimals).replaceAll(',', '');
}
export function libyaInput(iso = new Date().toISOString()) {
  return new Date(new Date(iso).getTime() + 120 * 60_000).toISOString().slice(0, 16);
}
export function savePrivateFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
