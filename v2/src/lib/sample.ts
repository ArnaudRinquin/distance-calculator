/**
 * Shape of Anaël's real sheet "Evènements pro.xlsx" (columns A..J, F..I empty),
 * as copied from Excel (TSV). Destinations are the real ones; event names are illustrative.
 */
export const SAMPLE_TSV = [
  ['Evènement', 'Nombre de personnes', 'Nuité hotel', 'Départ', 'Arrivée', 'Distance routière aller par personne', 'Distance aérienne aller par personne', 'Distance aller/retour par personne', 'Distance aller/retour total', 'Mode de transport principal'],
  ['Rencontres professionnelles', '2', '1', '49 boulevard preuilly 37000 Tours', 'Lyon', '', '', '', '', 'Train'],
  ['Réunion réseau régional', '1', '0', '49 boulevard preuilly 37000 Tours', 'Joué les Tours', '', '', '', '', 'Voiture thermique'],
  ['Salon professionnel', '3', '2', '49 boulevard preuilly 37000 Tours', 'Palais des Congrès, Nantes', '', '', '', '', 'Train'],
  ['Formation transition écologique', '1', '0', '49 boulevard preuilly 37000 Tours', 'Academie du Climat, Paris', '', '', '', '', 'Train'],
  ['Assemblée du réseau', '2', '1', '49 boulevard preuilly 37000 Tours', 'La Communale, Saint-Ouen', '', '', '', '', 'Train'],
  ['Vernissage', '2', '0', '49 boulevard preuilly 37000 Tours', 'FRAC, Orléans', '', '', '', '', 'Voiture thermique'],
  ['Festival à l’international', '2', '4', '49 boulevard preuilly 37000 Tours', 'Ruan nouranda canada', '', '', '', '', 'Avion'],
]
  .map((r) => r.join('\t'))
  .join('\n');
