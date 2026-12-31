// The receiver wrote this check. It tries short titles built from awkward parts.

const PARTS = ['Ann', 'b2', ' ', '-', '!', '...', 'é'];

function hasCleanEnds(makeSlug, parts) {
  let titles = [''];
  let tried = 0;
  for (let length = 1; length <= parts; length += 1) {
    titles = titles.flatMap((title) => PARTS.map((part) => title + part));
    for (const title of titles) {
      tried += 1;
      const actual = makeSlug(title);
      if (/^-|-$/.test(actual)) {
        return {
          held: false,
          detail: `failed on title ${tried}`,
          counterexample: { query: title, expected: 'no dash at either end', actual },
        };
      }
    }
  }
  return { held: true, detail: `${tried} titles tried` };
}

export default {
  'clean-slug': {
    tests: 'looks for a dash at either end of the slugs of short, awkward titles',
    params: { parts: { min: 1, max: 5 } },
    // A version that is certainly wrong. The check must catch it first.
    knownBad: ({ parts }) => hasCleanEnds((title) => title, parts),
    // "url" is the exact file whose SHA-256 was compared, not some other copy.
    run: async ({ file, url, parts }) =>
      file === 'slug.mjs' ? hasCleanEnds((await import(url)).slug, parts) : null,
  },
};
