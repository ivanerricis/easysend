import { describe, expect, it } from 'vitest';
import {
  DRAFT_STORAGE_KEY,
  clearDraft,
  forgetUploads,
  loadDraft,
  matchPickedFiles,
  saveDraft,
  splitDraftFiles,
  type DraftRecord,
} from './draft';

const draft: DraftRecord = {
  userId: 'u1',
  transferId: 't1',
  values: {
    mode: 'email',
    title: 'Hi',
    message: '',
    recipients: ['a@example.com'],
    expiresIn: '1w',
    maxDownloads: '',
  },
  files: [{ name: 'a.txt', size: 3, lastModified: 1, path: '' }],
  createdAt: 1,
};

describe('draft storage', () => {
  it('round-trips and clears', () => {
    saveDraft(draft);
    expect(loadDraft('u1')).toEqual(draft);
    clearDraft();
    expect(loadDraft('u1')).toBeNull();
  });

  it('ignores corrupt data', () => {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, '{not json');
    expect(loadDraft('u1')).toBeNull();
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ transferId: 1 }));
    expect(loadDraft('u1')).toBeNull();
  });

  it('is only for its owner: anyone else finds nothing and it is removed', () => {
    saveDraft(draft);
    expect(loadDraft('someone-else')).toBeNull();
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
    // Stored by a version that did not record the owner.
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ ...draft, userId: undefined }));
    expect(loadDraft('u1')).toBeNull();
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('forgets the uploads of the account but not the ones sent through a request link', () => {
    saveDraft(draft);
    const guest = JSON.stringify({ transferId: 'guest1', submissionToken: 's' });
    window.localStorage.setItem('easysend-submission-tok', guest);
    window.localStorage.setItem('tus::easysend-t1--secret.pdf-1::1', '{}');
    window.localStorage.setItem('tus::easysend-guest1--mine.pdf-1::2', '{}');
    window.localStorage.setItem('easysend-theme', 'dark');
    forgetUploads();
    expect(Object.keys(window.localStorage).sort()).toEqual([
      'easysend-submission-tok',
      'easysend-theme',
      'tus::easysend-guest1--mine.pdf-1::2',
    ]);
    window.localStorage.clear();
  });

  it('never stores a password field', () => {
    saveDraft(draft);
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).not.toContain('password');
  });
});

describe('draft files without a path', () => {
  it('reads an old draft as root files', () => {
    window.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ ...draft, files: [{ name: 'a.txt', size: 3, lastModified: 1 }] }),
    );
    expect(loadDraft('u1')?.files).toEqual([{ name: 'a.txt', size: 3, lastModified: 1, path: '' }]);
    clearDraft();
  });
});

describe('splitDraftFiles', () => {
  it('uses each server file once', () => {
    const rows = splitDraftFiles(
      [
        { name: 'a', size: 1 },
        { name: 'a', size: 1 },
        { name: 'b', size: 2 },
      ],
      [{ name: 'a', size: 1 }],
    );
    expect(rows.map((r) => r.done)).toEqual([true, false, false]);
  });

  it('tells apart the same name in different folders', () => {
    const rows = splitDraftFiles(
      [
        { name: 'a.txt', size: 1, path: 'x' },
        { name: 'a.txt', size: 1, path: 'y' },
      ],
      [{ name: 'a.txt', size: 1, path: 'y' }],
    );
    expect(rows.map((r) => r.done)).toEqual([false, true]);
  });
});

describe('names changed by the server', () => {
  const local = { name: 'e\u0301tude: 1?.txt', size: 1, path: 'con/a:b' };

  it('recognises a file already sent', () => {
    const stored = { name: 'étude_ 1_.txt', size: 1, path: '_con/a_b' };
    expect(splitDraftFiles([local], [stored]).map((r) => r.done)).toEqual([true]);
  });

  it('matches a file picked again with the composed form of the same name', () => {
    const picked = { file: new File(['x'], 'étude: 1?.txt'), path: 'con/a:b' };
    expect(matchPickedFiles([local], [picked]).matches[0]).toBe(picked);
  });
});

describe('matchPickedFiles', () => {
  it('matches by path, name and size and lists what is missing', () => {
    const a = { file: new File(['abc'], 'a.txt'), path: '' };
    const other = { file: new File(['xx'], 'a.txt'), path: '' };
    const { matches, missing } = matchPickedFiles(
      [
        { name: 'a.txt', size: 3 },
        { name: 'b.txt', size: 1 },
      ],
      [other, a],
    );
    expect(matches[0]).toBe(a);
    expect(matches[1]).toBeNull();
    expect(missing).toEqual([{ name: 'b.txt', size: 1 }]);
  });

  it('does not match a file picked from another folder', () => {
    const elsewhere = { file: new File(['abc'], 'a.txt'), path: 'other' };
    const inside = { file: new File(['abc'], 'a.txt'), path: 'photos/2030' };
    const { matches } = matchPickedFiles(
      [{ name: 'a.txt', size: 3, path: 'photos/2030' }],
      [elsewhere, inside],
    );
    expect(matches[0]).toBe(inside);
  });
});
