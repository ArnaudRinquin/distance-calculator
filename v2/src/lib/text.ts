/** Lowercase, strip accents and punctuation: "Joué-lès-Tours" → "joue les tours". */
export const norm = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’'`]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const ARTICLES = new Set(['la', 'le', 'les', 'l', 'du', 'de', 'des', 'd', 'au', 'aux', 'the']);

/** Words that only name a country; dropped before comparing names. */
export const COUNTRY_WORDS = new Set([
  'france', 'canada', 'quebec', 'belgique', 'suisse', 'espagne', 'italie', 'allemagne', 'portugal', 'royaume', 'uni', 'angleterre',
  'pays', 'bas', 'irlande', 'usa', 'etats', 'unis', 'luxembourg', 'maroc', 'tunisie', 'senegal', 'japon',
]);

export const stripArticles = (s: string): string =>
  norm(s)
    .split(' ')
    .filter((w, i) => !(i === 0 && ARTICLES.has(w)))
    .join(' ');

function trigrams(s: string): Set<string> {
  const t = `  ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

/** Dice coefficient on character trigrams, 0..1. Tolerant to typos ("ruan nouranda" ~ "rouyn noranda"). */
export function similarity(a: string, b: string): number {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const ta = trigrams(x);
  const tb = trigrams(y);
  let inter = 0;
  for (const g of ta) if (tb.has(g)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

/** True when every word of `city` starts a word of `candidate` in order ("saint ouen" ⊂ "saint ouen sur seine"). */
export function cityMatches(city: string, candidate: string): boolean {
  const c = norm(city);
  const k = norm(candidate);
  if (!c || !k) return false;
  return (' ' + k + ' ').includes(' ' + c + ' ') || k.startsWith(c + ' ') || k === c || similarity(c, k) > 0.82;
}

const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** Display: "1 234,5". */
export const fmtKm = (n: number | null | undefined): string => (n == null ? '' : nf1.format(n));
/** For Excel paste / CSV: no thousands separator (Excel FR would read "1 234,5" as text). */
export const kmCell = (n: number | null | undefined): string => (n == null ? '' : (Math.round(n * 10) / 10).toFixed(1).replace('.', ','));
