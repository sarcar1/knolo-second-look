// The receiver wrote this check. It tries short titles built from awkward parts.
import { slug } from './slug.mjs';

const PARTS = ['Ann', 'b2', ' ', '-', '!', '...', 'é'];

export default {
  'clean-slug': {
    params: { parts: { min: 1, max: 5 } },
    run({ file, parts }) {
      if (file !== 'slug.mjs') return null;
      let titles = [''];
      let tried = 0;
      for (let length = 1; length <= parts; length += 1) {
        titles = titles.flatMap((title) => PARTS.map((part) => title + part));
        for (const title of titles) {
          tried += 1;
          const actual = slug(title);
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
    },
  },
};
