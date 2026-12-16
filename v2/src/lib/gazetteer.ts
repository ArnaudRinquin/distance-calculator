// Mini gazetteer for the MOCK provider. Approximate town-centre coords.
// Real build would hit a geocoder (BAN/Géoplateforme, Google, Nominatim…).
export interface Place {
  name: string;
  cp: string;
  lat: number;
  lon: number;
}

export const PLACES: Place[] = [
  { name: 'Tours', cp: '37000', lat: 47.3941, lon: 0.6848 },
  { name: 'Monts', cp: '37260', lat: 47.2779, lon: 0.6244 },
  { name: 'Artannes-sur-Indre', cp: '37260', lat: 47.2747, lon: 0.6025 },
  { name: 'Joué-lès-Tours', cp: '37300', lat: 47.3522, lon: 0.6636 },
  { name: 'Saint-Cyr-sur-Loire', cp: '37540', lat: 47.4, lon: 0.6667 },
  { name: "Saint-Cyr-l'École", cp: '78210', lat: 48.8003, lon: 2.0636 },
  { name: 'Saint-Pierre-des-Corps', cp: '37700', lat: 47.3864, lon: 0.7236 },
  { name: 'Chambray-lès-Tours', cp: '37170', lat: 47.3353, lon: 0.7139 },
  { name: 'Amboise', cp: '37400', lat: 47.4125, lon: 0.9825 },
  { name: 'Chinon', cp: '37500', lat: 47.1672, lon: 0.2422 },
  { name: 'Loches', cp: '37600', lat: 47.1286, lon: 0.9953 },
  { name: 'Montbazon', cp: '37250', lat: 47.2847, lon: 0.7128 },
  { name: 'Veigné', cp: '37250', lat: 47.2869, lon: 0.7414 },
  { name: 'Sorigny', cp: '37250', lat: 47.2433, lon: 0.6942 },
  { name: 'Ballan-Miré', cp: '37510', lat: 47.3392, lon: 0.6136 },
  { name: 'Fondettes', cp: '37230', lat: 47.4036, lon: 0.5986 },
  { name: 'Saint-Avertin', cp: '37550', lat: 47.3633, lon: 0.7392 },
  { name: 'La Riche', cp: '37520', lat: 47.3897, lon: 0.6567 },
  { name: 'Azay-le-Rideau', cp: '37190', lat: 47.2603, lon: 0.4656 },
  { name: 'Bléré', cp: '37150', lat: 47.3272, lon: 0.9908 },
  { name: 'Château-Renault', cp: '37110', lat: 47.5922, lon: 0.9122 },
  { name: 'Langeais', cp: '37130', lat: 47.3247, lon: 0.4064 },
  { name: 'Vouvray', cp: '37210', lat: 47.4111, lon: 0.7989 },
  { name: 'Montlouis-sur-Loire', cp: '37270', lat: 47.3886, lon: 0.8278 },
  { name: 'Blois', cp: '41000', lat: 47.5861, lon: 1.3359 },
  { name: 'Vendôme', cp: '41100', lat: 47.7928, lon: 1.0656 },
  { name: 'Poitiers', cp: '86000', lat: 46.5802, lon: 0.3404 },
  { name: 'Châtellerault', cp: '86100', lat: 46.8178, lon: 0.5461 },
  { name: 'Orléans', cp: '45000', lat: 47.9029, lon: 1.9093 },
  { name: 'Le Mans', cp: '72000', lat: 48.0061, lon: 0.1996 },
  { name: 'Angers', cp: '49000', lat: 47.4784, lon: -0.5632 },
  { name: 'Nantes', cp: '44000', lat: 47.2184, lon: -1.5536 },
  { name: 'Paris', cp: '75001', lat: 48.8602, lon: 2.3477 },
  { name: 'Paris', cp: '75015', lat: 48.8412, lon: 2.3003 },
  { name: 'Saint-Germain-en-Laye', cp: '78100', lat: 48.8989, lon: 2.0938 },
  { name: 'Lyon', cp: '69001', lat: 45.7676, lon: 4.8344 },
  { name: 'Bordeaux', cp: '33000', lat: 44.8378, lon: -0.5792 },
  { name: 'Lille', cp: '59000', lat: 50.6292, lon: 3.0573 },
  { name: 'Marseille', cp: '13001', lat: 43.2965, lon: 5.3698 },
  { name: 'Toulouse', cp: '31000', lat: 43.6047, lon: 1.4442 },
  { name: 'Rennes', cp: '35000', lat: 48.1173, lon: -1.6778 },
];
