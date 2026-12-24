/**
 * Compact form of "some of the files of a transfer", for the URL of a zip download: one bit per
 * file, in the order of `downloads.info`, as base64url. 5000 files take 834 characters, where a
 * list of ids would exceed the header limits of proxies after about a hundred.
 */
export function encodeFileSelection(selected: readonly boolean[]): string {
  const bytes = new Uint8Array(Math.ceil(selected.length / 8));
  selected.forEach((on, index) => {
    if (on) bytes[index >> 3]! |= 1 << (index & 7);
  });
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** One flag per file, or undefined when `value` was not made for a transfer with `total` files. */
export function decodeFileSelection(value: string, total: number): boolean[] | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  let binary: string;
  try {
    binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  } catch {
    return undefined;
  }
  if (binary.length !== Math.ceil(total / 8)) return undefined;
  const bit = (index: number) => ((binary.charCodeAt(index >> 3) >> (index & 7)) & 1) === 1;
  for (let index = total; index < binary.length * 8; index += 1) if (bit(index)) return undefined;
  return Array.from({ length: total }, (_, index) => bit(index));
}
