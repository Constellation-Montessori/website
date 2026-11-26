/**
 * Espace parents — Les Petons dans l'Herbe
 * Web App Google Apps Script rattachée au Google Sheets de l'association.
 *
 * Onglets attendus dans le Sheets (ligne 1 = en-têtes) :
 *  - app_familles     : nom | actif
 *  - app_creneaux     : id | type | date | debut | fin | capacite | libelle | ouvert
 *  - app_inscriptions : horodatage | creneau_id | famille | statut | maj
 *
 * Ces onglets sont la source de vérité de l'appli. Protégez-les
 * (Données > Protéger les feuilles) et construisez vos vues "humaines"
 * dans d'autres onglets, avec des formules (QUERY, FILTER…).
 */

const TZ = 'Europe/Paris';

const ONGLETS = {
  familles: 'app_familles',
  creneaux: 'app_creneaux',
  inscriptions: 'app_inscriptions',
} as const;

/** Types de créneaux affichés dans l'appli. La clé = valeur de la colonne "type". */
const TYPES: Record<string, string> = {
  periscolaire: 'Permanences périscolaires',
  menage: 'Ménage',
};

const STATUT_ACTIVE = 'active';
const STATUT_ANNULEE = 'annulee';

interface CreneauVue {
  id: string;
  type: string;
  date: string; // yyyy-MM-dd
  debut: string; // HH:mm
  fin: string; // HH:mm
  capacite: number;
  libelle: string;
  inscrits: string[];
  modifiable: boolean; // false si le créneau a commencé ou est fermé
}

// ---------------------------------------------------------------------------
// Point d'entrée web
// ---------------------------------------------------------------------------

function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('Espace parents · Les Petons')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur (google.script.run)
// ---------------------------------------------------------------------------

function getConfig(): { types: Record<string, string>; familles: string[] } {
  const familles = lignes_(ONGLETS.familles)
    .filter((l) => estVrai_(l[1]))
    .map((l) => String(l[0]).trim())
    .filter((nom) => nom !== '')
    .sort((a, b) => a.localeCompare(b, 'fr'));
  return { types: TYPES, familles };
}

function getCreneaux(type: string): CreneauVue[] {
  if (!TYPES[type]) throw new Error('Type de créneau inconnu.');
  const aujourdhui = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const inscrits = inscritsParCreneau_();

  return lignesCreneaux_()
    .map((l) => versCreneau_(l, inscrits))
    .filter((c): c is CreneauVue => c !== null)
    .filter((c) => c.type === type && c.date >= aujourdhui)
    .sort((a, b) => (a.date + a.debut).localeCompare(b.date + b.debut));
}

function inscrire(creneauId: string, famille: string): CreneauVue {
  return avecVerrou_(() => {
    verifierFamille_(famille);
    const creneau = trouverCreneau_(creneauId);
    if (!creneau.modifiable) throw new Error('Ce créneau n’est plus modifiable.');
    if (creneau.inscrits.indexOf(famille) !== -1) throw new Error('Vous êtes déjà inscrit·e sur ce créneau.');
    if (creneau.inscrits.length >= creneau.capacite) throw new Error('Désolé, ce créneau vient d’être complété.');

    feuille_(ONGLETS.inscriptions).appendRow([new Date(), creneauId, famille, STATUT_ACTIVE, '']);
    SpreadsheetApp.flush();
    return trouverCreneau_(creneauId);
  });
}

function desinscrire(creneauId: string, famille: string): CreneauVue {
  return avecVerrou_(() => {
    verifierFamille_(famille);
    const creneau = trouverCreneau_(creneauId);
    if (!creneau.modifiable) throw new Error('Ce créneau n’est plus modifiable.');

    const sh = feuille_(ONGLETS.inscriptions);
    const valeurs = sh.getDataRange().getValues();
    for (let i = 1; i < valeurs.length; i++) {
      const [, id, fam, statut] = valeurs[i];
      if (String(id) === creneauId && String(fam) === famille && statut === STATUT_ACTIVE) {
        sh.getRange(i + 1, 4, 1, 2).setValues([[STATUT_ANNULEE, new Date()]]);
        SpreadsheetApp.flush();
        return trouverCreneau_(creneauId);
      }
    }
    throw new Error('Aucune inscription trouvée pour cette famille sur ce créneau.');
  });
}

// ---------------------------------------------------------------------------
// Utilitaires internes (le suffixe _ les rend invisibles depuis le navigateur)
// ---------------------------------------------------------------------------

/** Un seul utilisateur à la fois peut écrire : évite les doubles réservations. */
function avecVerrou_<T>(action: () => T): T {
  const verrou = LockService.getScriptLock();
  if (!verrou.tryLock(10000)) throw new Error('Beaucoup de monde en même temps, réessayez dans un instant.');
  try {
    return action();
  } finally {
    verrou.releaseLock();
  }
}

function feuille_(nom: string): GoogleAppsScript.Spreadsheet.Sheet {
  const sh = SpreadsheetApp.getActive().getSheetByName(nom);
  if (!sh) throw new Error(`Onglet manquant dans le Sheets : ${nom}`);
  return sh;
}

function lignes_(nom: string): unknown[][] {
  return feuille_(nom).getDataRange().getValues().slice(1);
}

/**
 * Pour les heures, on lit le texte affiché ("16:15") plutôt que la valeur brute :
 * Sheets stocke une heure comme une date du 30/12/1899, et le fuseau de Paris
 * de 1899 décale alors l'heure de quelques minutes.
 */
function lignesCreneaux_(): unknown[][] {
  const plage = feuille_(ONGLETS.creneaux).getDataRange();
  const valeurs = plage.getValues();
  const affichees = plage.getDisplayValues();
  return valeurs.slice(1).map((l, i) => {
    const copie = l.slice();
    copie[3] = affichees[i + 1][3];
    copie[4] = affichees[i + 1][4];
    return copie;
  });
}

function inscritsParCreneau_(): Record<string, string[]> {
  const res: Record<string, string[]> = {};
  for (const [, id, famille, statut] of lignes_(ONGLETS.inscriptions)) {
    if (statut !== STATUT_ACTIVE) continue;
    const cle = String(id);
    (res[cle] = res[cle] || []).push(String(famille));
  }
  return res;
}

function versCreneau_(l: unknown[], inscrits: Record<string, string[]>): CreneauVue | null {
  const id = String(l[0] ?? '').trim();
  if (!id) return null;
  const date = formatDate_(l[2], 'yyyy-MM-dd');
  const debut = formatDate_(l[3], 'HH:mm');
  const maintenant = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  const ouvert = l[7] === '' || l[7] === undefined ? true : estVrai_(l[7]);
  return {
    id,
    type: String(l[1]).trim(),
    date,
    debut,
    fin: formatDate_(l[4], 'HH:mm'),
    capacite: Number(l[5]) || 1,
    libelle: String(l[6] ?? ''),
    inscrits: inscrits[id] || [],
    // Modifiable strictement avant l'heure de début (heure de Paris).
    modifiable: ouvert && maintenant < `${date} ${debut}`,
  };
}

function trouverCreneau_(id: string): CreneauVue {
  const inscrits = inscritsParCreneau_();
  for (const l of lignesCreneaux_()) {
    if (String(l[0]).trim() === id) {
      const c = versCreneau_(l, inscrits);
      if (c) return c;
    }
  }
  throw new Error('Créneau introuvable.');
}

function verifierFamille_(famille: string): void {
  if (getConfig().familles.indexOf(famille) === -1) throw new Error('Famille inconnue, choisissez votre nom dans la liste.');
}

/** Les cellules date/heure arrivent en objets Date ; le texte est accepté tel quel. */
function formatDate_(valeur: unknown, motif: string): string {
  if (Object.prototype.toString.call(valeur) === '[object Date]') return Utilities.formatDate(valeur as Date, TZ, motif);
  const texte = String(valeur ?? '').trim();
  const fr = texte.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // 05/01/2027
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
  const h = texte.match(/^(\d{1,2})[:h](\d{2})/); // 16:15 ou 16h15
  if (h) return `${h[1].padStart(2, '0')}:${h[2]}`;
  return texte;
}

function estVrai_(v: unknown): boolean {
  return v === true || String(v).trim().toLowerCase() === 'true' || String(v).trim().toLowerCase() === 'oui';
}
