import { FILENAME_MAX_LENGTH } from './constants.js';

/** Longest extension (with its dot) kept intact when a name has to be shortened. */
const MAX_EXTENSION_LENGTH = 16;
const FALLBACK_NAME = 'file';
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Controls (C0, DEL, C1) and bidirectional overrides that can disguise an extension (U+202E).
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** Path separators plus the characters Windows refuses in a file name. */
const UNSAFE = /[/\\<>:"|?*]/g;

/** Name without extension and extension with its dot ('' when there is none). */
export function splitExtension(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || name.length - dot > MAX_EXTENSION_LENGTH) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

/** A loop, not `/[.\s]+$/`: that one takes quadratic time on a name with thousands of dots. */
function trimDotsAndSpaces(name: string): string {
  const drop = (index: number): boolean => /[.\s]/.test(name.charAt(index));
  let start = 0;
  let end = name.length;
  while (start < end && drop(start)) start += 1;
  while (end > start && drop(end - 1)) end -= 1;
  return name.slice(start, end);
}

/**
 * Makes a client-supplied file name safe to show, to put in a zip and to use as a download
 * name: no path separators or control characters, no leading dots or spaces, no Windows reserved
 * names, at most `FILENAME_MAX_LENGTH` characters (the extension is preserved). Never empty.
 * Names are only metadata: files on disk are stored under a random UUID.
 */
export function sanitizeFileName(name: string): string {
  let clean = trimDotsAndSpaces(name.normalize('NFC').replace(INVISIBLE, '').replace(UNSAFE, '_'));
  if (clean === '') return FALLBACK_NAME;

  if (clean.length > FILENAME_MAX_LENGTH) {
    const { stem, ext } = splitExtension(clean);
    clean = `${stem.slice(0, FILENAME_MAX_LENGTH - ext.length).trimEnd()}${ext}`;
  }
  if (WINDOWS_RESERVED.test(splitExtension(clean).stem)) clean = `_${clean}`;
  return clean;
}

/**
 * Folder of a file inside a transfer (`a/b`, `a\\b`) as clean segments: splits on `/` and `\\`, drops
 * empty and `.` ones and sanitises the others like file names. Null when it holds a `..`.
 */
export function sanitizePathSegments(raw: string): string[] | null {
  const segments = raw.split(/[/\\]/).filter((segment) => segment !== '' && segment !== '.');
  return segments.includes('..') ? null : segments.map(sanitizeFileName);
}
