import { uid, type Pair } from './core';

// Synthetic commute dataset: 2 work sites, deliberately awkward inputs.
const SIEGE = '12 rue Nationale, 37000 Tours';
const ENTREPOT = 'ZA du Bois Ribert, 37260 Monts';

const rows: [string, string, string][] = [
  ['Camille R.', '8 rue des Tanneurs, 37000 Tours', SIEGE],
  ['Léo M.', '37540', SIEGE],
  ['Inès B.', 'Amboise', ENTREPOT],
  ['Hugo D.', '14 avenue de Grammont, 37300 Joué-lès-Tours', ENTREPOT],
  ['Sarah K.', 'BP 4021, 37032 Tours CEDEX 1', SIEGE],
  ['Nathan P.', 'Saint-Cyr', SIEGE],
  ['Chloé V.', '37250', ENTREPOT],
  ['Mehdi A.', '3 place du Marché, 37500 Chinon', ENTREPOT],
  ['Julie T.', 'Lieu-dit Les Fourneaux, Bourg-Inconnu', SIEGE],
  ['Thomas G.', '22 boulevard Béranger, 37000 Tours', SIEGE],
  ['Emma L.', '5 rue de la Paix, 75001 Paris', SIEGE],
  ['Thomas G.', '22 boulevard Béranger, 37000 Tours', SIEGE],
  ['Lucas F.', 'Montlouis-sur-Loire', ENTREPOT],
  ['Manon C.', '9 rue du Château, 37600 Loches', ENTREPOT],
];

export const seedPairs = (): Pair[] =>
  rows.map(([name, from, to], i) => ({ id: uid(), name, from, to, status: 'idle', createdAt: Date.now() - (rows.length - i) * 3600_000 }));

export const SEED_TSV = rows.map((r) => r.join('\t')).join('\n');
