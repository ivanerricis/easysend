import { describe, expect, it } from 'vitest';
import { MAX_FILES_PER_TRANSFER_CAP } from './constants.js';
import { decodeFileSelection, encodeFileSelection } from './file-selection.js';

describe('file selection', () => {
  it('round-trips selections of any size and stays short', () => {
    for (const total of [1, 7, 8, 9, 100, MAX_FILES_PER_TRANSFER_CAP]) {
      const flags = Array.from({ length: total }, (_, i) => i % 3 === 0 || i === total - 1);
      const encoded = encodeFileSelection(flags);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(encoded.length).toBeLessThan(1000);
      expect(decodeFileSelection(encoded, total)).toEqual(flags);
    }
  });

  it('refuses malformed values and selections of another number of files', () => {
    const encoded = encodeFileSelection(Array.from({ length: 9 }, () => true));
    expect(decodeFileSelection(encoded, 8)).toBeUndefined();
    expect(decodeFileSelection(encoded, 17)).toBeUndefined();
    expect(decodeFileSelection(encodeFileSelection([true, true, true]), 2)).toBeUndefined();
    for (const bad of ['', '*', 'A', 'a b']) expect(decodeFileSelection(bad, 8)).toBeUndefined();
  });
});
