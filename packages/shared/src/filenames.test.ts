import { describe, expect, it } from 'vitest';
import { FILENAME_MAX_LENGTH } from './constants.js';
import { sanitizeFileName, sanitizePathSegments } from './filenames.js';

describe('sanitizeFileName', () => {
  it('keeps ordinary names', () => {
    expect(sanitizeFileName('report 2024.pdf')).toBe('report 2024.pdf');
    expect(sanitizeFileName('città è già.txt')).toBe('città è già.txt');
  });

  it('neutralises path separators and traversal', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(sanitizeFileName('a\\b/c.txt')).toBe('a_b_c.txt');
    expect(sanitizeFileName('..')).toBe('file');
  });

  it('removes control and bidirectional characters', () => {
    expect(sanitizeFileName('a\u0000b\nc\u202Etxt.exe')).toBe('abctxt.exe');
  });

  it('strips leading dots and spaces and trailing dots and spaces', () => {
    expect(sanitizeFileName('  ..hidden.txt. ')).toBe('hidden.txt');
  });

  it('stays fast on names full of dots', () => {
    const started = performance.now();
    expect(sanitizeFileName(`a${'.'.repeat(200_000)}b`)).toHaveLength(FILENAME_MAX_LENGTH);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('prefixes Windows reserved names', () => {
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('nul.txt')).toBe('_nul.txt');
    expect(sanitizeFileName('lpt1.log')).toBe('_lpt1.log');
    expect(sanitizeFileName('console.txt')).toBe('console.txt');
  });

  it('falls back to "file" when nothing is left', () => {
    expect(sanitizeFileName('')).toBe('file');
    expect(sanitizeFileName('   ')).toBe('file');
    expect(sanitizeFileName('\u0001\u0002')).toBe('file');
  });

  it('shortens long names keeping the extension', () => {
    const result = sanitizeFileName(`${'a'.repeat(400)}.tar.gz`);
    expect(result).toHaveLength(FILENAME_MAX_LENGTH);
    expect(result.endsWith('.gz')).toBe(true);
    expect(sanitizeFileName('b'.repeat(400))).toHaveLength(FILENAME_MAX_LENGTH);
  });
});

describe('sanitizePathSegments', () => {
  it('cleans every folder and refuses the parent folder', () => {
    expect(sanitizePathSegments('')).toEqual([]);
    expect(sanitizePathSegments('/a:b//./con\\c/')).toEqual(['a_b', '_con', 'c']);
    expect(sanitizePathSegments('a/../b')).toBeNull();
  });
});
