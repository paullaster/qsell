import { describe, expect, it } from 'vitest';
import { blocksOf, freeSlug, helpfulShare, plainText, publishProblem, readArticle, readArticleFilter, slugify } from './crm-knowledge';

describe('readArticle', () => {
  it('needs a title and words, and keeps a staff article by default', () => {
    expect(readArticle({ title: 'How to reset', body: 'Open the page.' })).toMatchObject({ ok: true, value: { audience: 'staff', summary: null, reviewOn: null } });
    expect(readArticle({ title: ' ', body: 'x' }).ok).toBe(false);
    expect(readArticle({ title: 'x', body: '  ' }).ok).toBe(false);
    expect(readArticle({ title: 'x', body: 'y', categoryId: 'nope' }).ok).toBe(false);
    expect(readArticle({ title: 'x', body: 'y', reviewOn: '2027-02-30' }).ok).toBe(false);
    expect(readArticle({ title: 'x', body: 'y', audience: 'public', reviewOn: '2027-06-01' })).toMatchObject({ ok: true, value: { audience: 'public', reviewOn: '2027-06-01' } });
  });
});

describe('publishProblem', () => {
  const summary = (n: number) => 'a'.repeat(n);
  it('lets a staff article go out as it is and holds a public one to a summary of the right length', () => {
    expect(publishProblem({ audience: 'staff', summary: null, title: 'x' })).toBeNull();
    expect(publishProblem({ audience: 'public', summary: null, title: 'x' })).toMatch(/70 to 160/);
    expect(publishProblem({ audience: 'public', summary: summary(69), title: 'x' })).toMatch(/now 69/);
    expect(publishProblem({ audience: 'public', summary: summary(70), title: 'x' })).toBeNull();
    expect(publishProblem({ audience: 'public', summary: summary(160), title: 'x' })).toBeNull();
    expect(publishProblem({ audience: 'public', summary: summary(161), title: 'x' })).toMatch(/now 161/);
  });
});

describe('addresses', () => {
  it('makes a plain address from a title, without accents or symbols', () => {
    expect(slugify('How do I reset my password?')).toBe('how-do-i-reset-my-password');
    expect(slugify('Café & crème: Nairobi’s best')).toBe('cafe-creme-nairobi-s-best');
    expect(slugify('???')).toBe('article');
    expect(slugify('x'.repeat(200)).length).toBeLessThanOrEqual(80);
  });
  it('finds the first free one', () => {
    expect(freeSlug('a', new Set())).toBe('a');
    expect(freeSlug('a', new Set(['a']))).toBe('a-2');
    expect(freeSlug('a', new Set(['a', 'a-2', 'a-3']))).toBe('a-4');
  });
});

describe('blocksOf', () => {
  it('lays out headings, paragraphs and lists, and nothing else', () => {
    const b = blocksOf('## Before you start\n\nOpen the page.\nThen sign in.\n\n- First\n- Second\n\n<script>alert(1)</script>');
    expect(b).toEqual([{ kind: 'heading', text: 'Before you start' }, { kind: 'paragraph', text: 'Open the page. Then sign in.' }, { kind: 'list', items: ['First', 'Second'] }, { kind: 'paragraph', text: '<script>alert(1)</script>' }]);
    expect(plainText('## A\n\nWords here.\n\n- one\n- two')).toBe('A Words here. one; two');
  });
});

describe('filters and votes', () => {
  it('starts on everything and ignores what it cannot read', () => {
    expect(readArticleFilter({ status: 'x', audience: 'y', categoryId: 'z' })).toEqual({ query: '', status: '', audience: '', categoryId: '', reviewDue: false });
  });
  it('shows the share that said it helped', () => {
    expect(helpfulShare(3, 1)).toBe(75);
    expect(helpfulShare(0, 0)).toBeNull();
  });
});
