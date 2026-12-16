export type Confidence = 'high' | 'low' | 'none';

export interface Place {
  label: string;
  lat: number;
  lon: number;
  /** Short kind shown to the user: "adresse", "rue", "commune", "lieu", "ville (centre)". */
  kind: string;
  country?: string | undefined;
  source: 'IGN' | 'Photon' | 'manuel';
}

export interface GeoResult extends Place {
  query: string;
  confidence: Confidence;
  note?: string | undefined;
  alternatives: Place[];
}

export interface RouteResult {
  /** Road km one way, null when there is no road route (ocean, island…). */
  km: number | null;
  minutes: number | null;
  note?: string | undefined;
}

export type KmChoice = 'road' | 'air';

/** One line of the user's sheet, columns A..J. F..I are computed. */
export interface Row {
  id: string;
  event: string; // A Evènement
  people: string; // B Nombre de personnes (kept as typed)
  hotel: string; // C Nuité hôtel
  from: string; // D Départ
  to: string; // E Arrivée
  mode: string; // J Mode de transport principal
  /** null = automatic (air if mode is plane, else road) */
  choice: KmChoice | null;
  fromGeo?: GeoResult | undefined;
  toGeo?: GeoResult | undefined;
  roadKm?: number | null | undefined; // F (null = n/a)
  airKm?: number | undefined; // G
  roadNote?: string | undefined;
  /** what F/G were computed for; if from/to changed since, row is stale */
  computedFor?: string | undefined;
  status: 'idle' | 'running' | 'ok' | 'warn' | 'error';
  error?: string | undefined;
}

export interface AppState {
  v: 2;
  rows: Row[];
  /** user-pinned matches, keyed by normalised address text */
  pins: Record<string, GeoResult>;
}
