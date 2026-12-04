// Où le modèle hybride garde la copie du classeur et la file des écritures à recopier : Redis (Upstash) en
// production, la mémoire pour les essais et le développement local. Voir docs/espace-parents.md.
//
// Clés Redis (préfixe « ep » par défaut) :
//   ep:meta              JSON { meta, g, onglets } : l'instantané en cours (g = sa génération)
//   ep:g<g>:<onglet>     hash numéro de ligne → ligne (JSON) ; une génération neuve à chaque instantané,
//                        l'ancienne expire quelques minutes plus tard (les lectures en cours la finissent)
//   ep:seq               compteur des opérations
//   ep:file              liste des opérations à recopier dans le classeur (JSON), dans l'ordre
//   ep:refus:<cle>       messages pour une personne (opération refusée par Apps Script), 30 jours
//   ep:verrou:<nom>      verrous (écriture, envoi, connexion)
//   ep:cache:<clé>       cache de la connexion d'Apps Script (codes SMS, nombre d'envois), avec sa durée
import { Redis } from '@upstash/redis';
import type { Changement, Etat, LigneStockee, Meta, Mutation, Onglet, SuiviCache } from './moteur';

export interface Operation {
  seq: number;
  /** Heure de l'action sur le site (ISO). */
  faitLe: string;
  fonction: string;
  /** Qui recevra le message si Apps Script refuse (empreinte du numéro). */
  pour: string;
  /** Pour le message de refus : « votre inscription à … ». */
  libelle: string;
  mutations: Mutation[];
}

export interface Magasin {
  /** L'état en cours et le nombre d'opérations en attente, ou null si aucun instantané n'est encore arrivé. */
  lireEtat(): Promise<{ etat: Etat; enAttente: number } | null>;
  /** Seulement la description de l'instantané en cours (date, seq…). */
  lireMeta(): Promise<Meta | null>;
  /** Remplace l'état (instantané d'Apps Script, avec les opérations en attente déjà rejouées). À faire sous le verrou « ecriture ». */
  installerEtat(etat: Etat): Promise<void>;
  /** Applique des changements à l'état en cours et met l'opération dans la file. À faire sous le verrou « ecriture ». */
  enregistrer(changements: Changement[], op: Omit<Operation, 'seq'>): Promise<number>;
  lireFile(n?: number): Promise<Operation[]>;
  /** Retire de la file les opérations jusqu'au numéro seq inclus (recopiées ou refusées). */
  retirerFile(jusqua: number): Promise<void>;
  /** Verrou partagé entre toutes les fonctions Vercel. Renvoie de quoi le relâcher, ou null au bout de « attenteMs ». */
  prendreVerrou(nom: string, dureeMs: number, attenteMs: number): Promise<(() => Promise<void>) | null>;
  ajouterRefus(pour: string, message: string): Promise<void>;
  /** Messages en attente pour cette personne (ils sont ensuite oubliés). */
  prendreRefus(pour: string): Promise<string[]>;
  /** Cache de la connexion (codes SMS) : les clés présentes et leur valeur. */
  lireCache(cles: string[]): Promise<Record<string, string>>;
  ecrireCache(suivi: SuiviCache): Promise<void>;
}

const DUREE_REFUS_S = 30 * 24 * 3600;
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ---------------------------------------------------------------------------
// Mémoire (essais, développement local sans Redis)
// ---------------------------------------------------------------------------
export class MagasinMemoire implements Magasin {
  etat: Etat | null = null;
  file: Operation[] = [];
  seq = 0;
  refus = new Map<string, string[]>();
  verrous = new Map<string, number>();

  async lireEtat() {
    return this.etat ? { etat: structuredClone(this.etat), enAttente: this.file.length } : null;
  }
  async lireMeta() { return this.etat ? structuredClone(this.etat.meta) : null; }
  async installerEtat(etat: Etat) {
    this.etat = structuredClone(etat);
    this.seq = Math.max(this.seq, etat.meta.seq);
  }
  async enregistrer(changements: Changement[], op: Omit<Operation, 'seq'>) {
    if (!this.etat) throw new Error('Aucun état.');
    for (const c of changements) (this.etat.onglets[c.onglet] ||= {})[c.ligne] = structuredClone(c.valeur);
    const seq = ++this.seq;
    this.file.push({ ...structuredClone(op), seq });
    return seq;
  }
  async lireFile(n = 1000) { return structuredClone(this.file.slice(0, n)); }
  async retirerFile(jusqua: number) { this.file = this.file.filter((o) => o.seq > jusqua); }
  async prendreVerrou(nom: string, dureeMs: number, attenteMs: number) {
    const fin = Date.now() + attenteMs;
    for (;;) {
      const jusqua = this.verrous.get(nom) ?? 0;
      if (jusqua <= Date.now()) {
        const moi = Date.now() + dureeMs;
        this.verrous.set(nom, moi);
        return async () => { if (this.verrous.get(nom) === moi) this.verrous.delete(nom); };
      }
      if (Date.now() >= fin) return null;
      await pause(10);
    }
  }
  async ajouterRefus(pour: string, message: string) { this.refus.set(pour, [...(this.refus.get(pour) ?? []), message]); }
  async prendreRefus(pour: string) { const m = this.refus.get(pour) ?? []; this.refus.delete(pour); return m; }
  cache = new Map<string, { valeur: string; fin: number }>();
  async lireCache(cles: string[]) {
    const res: Record<string, string> = {};
    for (const k of cles) { const c = this.cache.get(k); if (c && c.fin > Date.now()) res[k] = c.valeur; }
    return res;
  }
  async ecrireCache({ poses, retirees }: SuiviCache) {
    for (const [k, { valeur, secondes }] of Object.entries(poses)) this.cache.set(k, { valeur, fin: Date.now() + secondes * 1000 });
    for (const k of retirees) this.cache.delete(k);
  }
}

// ---------------------------------------------------------------------------
// Redis (Upstash, API REST)
// ---------------------------------------------------------------------------
interface MetaRedis { meta: Meta; g: number; onglets: string[] }

/** HGETALL sans désérialisation : un tableau plat [champ, valeur, champ, valeur…] (ou un objet selon la version). */
export const pairesHash = (brut: unknown): [string, string][] => {
  if (Array.isArray(brut)) {
    const paires: [string, string][] = [];
    for (let i = 0; i + 1 < brut.length; i += 2) paires.push([String(brut[i]), String(brut[i + 1])]);
    return paires;
  }
  return brut && typeof brut === 'object' ? Object.entries(brut as Record<string, string>).map(([k, v]) => [k, String(v)]) : [];
};

const LIBERER = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;
/** Lignes par commande HSET : les requêtes Upstash restent petites. */
const PAQUET = 400;

export class MagasinRedis implements Magasin {
  private readonly redis: Redis;
  constructor(url: string, token: string, private readonly prefixe = 'ep') {
    this.redis = new Redis({ url, token, automaticDeserialization: false });
  }
  private cle = (...morceaux: (string | number)[]) => [this.prefixe, ...morceaux].join(':');
  private cleOnglet = (g: number, onglet: string) => this.cle(`g${g}`, onglet);

  async lireMeta() { return (await this.lireMetaRedis())?.meta ?? null; }

  private async lireMetaRedis(): Promise<MetaRedis | null> {
    const t = await this.redis.get<string>(this.cle('meta'));
    return t ? (JSON.parse(t) as MetaRedis) : null;
  }

  async lireEtat() {
    const m = await this.lireMetaRedis();
    if (!m) return null;
    const p = this.redis.pipeline();
    for (const o of m.onglets) p.hgetall(this.cleOnglet(m.g, o));
    p.llen(this.cle('file'));
    const res = (await p.exec()) as unknown[];
    const onglets: Record<string, Onglet> = {};
    m.onglets.forEach((o, i) => {
      const onglet: Onglet = {};
      for (const [n, v] of pairesHash(res[i])) onglet[Number(n)] = JSON.parse(v) as LigneStockee;
      onglets[o] = onglet;
    });
    return { etat: { meta: m.meta, onglets }, enAttente: Number(res[m.onglets.length] ?? 0) };
  }

  async installerEtat(etat: Etat) {
    const avant = await this.lireMetaRedis();
    const g = Number(await this.redis.incr(this.cle('generation')));
    const noms = Object.keys(etat.onglets);
    for (const o of noms) {
      const lignes = Object.entries(etat.onglets[o]);
      for (let i = 0; i < lignes.length; i += PAQUET) {
        const champs = Object.fromEntries(lignes.slice(i, i + PAQUET).map(([n, l]) => [n, JSON.stringify(l)]));
        await this.redis.hset(this.cleOnglet(g, o), champs);
      }
    }
    const p = this.redis.multi();
    p.set(this.cle('meta'), JSON.stringify({ meta: etat.meta, g, onglets: noms } satisfies MetaRedis));
    // Le compteur ne recule jamais sous ce qu'Apps Script a déjà recopié (sinon ses nouvelles opérations seraient ignorées).
    p.eval(`local s = tonumber(redis.call('get', KEYS[1]) or '0') if s < tonumber(ARGV[1]) then redis.call('set', KEYS[1], ARGV[1]) end return 1`,
      [this.cle('seq')], [String(etat.meta.seq)]);
    await p.exec();
    if (avant) {
      const q = this.redis.pipeline();
      for (const o of avant.onglets) q.expire(this.cleOnglet(avant.g, o), 300);
      await q.exec();
    }
  }

  async enregistrer(changements: Changement[], op: Omit<Operation, 'seq'>) {
    const m = await this.lireMetaRedis();
    if (!m) throw new Error('Aucun état.');
    const seq = Number(await this.redis.incr(this.cle('seq')));
    const p = this.redis.multi();
    const parOnglet = new Map<string, Record<string, string>>();
    for (const c of changements) {
      if (!parOnglet.has(c.onglet)) parOnglet.set(c.onglet, {});
      parOnglet.get(c.onglet)![String(c.ligne)] = JSON.stringify(c.valeur);
    }
    for (const [o, champs] of parOnglet) p.hset(this.cleOnglet(m.g, o), champs);
    const nouveaux = [...parOnglet.keys()].filter((o) => !m.onglets.includes(o));
    if (nouveaux.length) p.set(this.cle('meta'), JSON.stringify({ ...m, onglets: [...m.onglets, ...nouveaux] }));
    p.rpush(this.cle('file'), JSON.stringify({ ...op, seq }));
    await p.exec();
    return seq;
  }

  async lireFile(n = 1000) {
    const l = await this.redis.lrange<string>(this.cle('file'), 0, n - 1);
    return l.map((x) => JSON.parse(x) as Operation);
  }

  async retirerFile(jusqua: number) {
    const ops = await this.lireFile();
    let k = 0;
    while (k < ops.length && ops[k].seq <= jusqua) k++;
    if (k) await this.redis.ltrim(this.cle('file'), k, -1);
  }

  async prendreVerrou(nom: string, dureeMs: number, attenteMs: number) {
    const cle = this.cle('verrou', nom);
    const jeton = crypto.randomUUID();
    const fin = Date.now() + attenteMs;
    for (;;) {
      if (await this.redis.set(cle, jeton, { nx: true, px: dureeMs })) {
        return async () => { await this.redis.eval(LIBERER, [cle], [jeton]); };
      }
      if (Date.now() >= fin) return null;
      await pause(40);
    }
  }

  async ajouterRefus(pour: string, message: string) {
    const p = this.redis.pipeline();
    p.rpush(this.cle('refus', pour), message);
    p.expire(this.cle('refus', pour), DUREE_REFUS_S);
    await p.exec();
  }

  async prendreRefus(pour: string) {
    const p = this.redis.multi();
    p.lrange(this.cle('refus', pour), 0, -1);
    p.del(this.cle('refus', pour));
    const [messages] = (await p.exec()) as [string[], number];
    return messages ?? [];
  }

  async lireCache(cles: string[]) {
    if (!cles.length) return {};
    const valeurs = await this.redis.mget<(string | null)[]>(...cles.map((k) => this.cle('cache', k)));
    const res: Record<string, string> = {};
    cles.forEach((k, i) => { if (valeurs[i] != null) res[k] = String(valeurs[i]); });
    return res;
  }

  async ecrireCache({ poses, retirees }: SuiviCache) {
    const entrees = Object.entries(poses);
    if (!entrees.length && !retirees.length) return;
    const p = this.redis.multi();
    for (const [k, { valeur, secondes }] of entrees) p.set(this.cle('cache', k), valeur, { ex: Math.max(1, Math.round(secondes)) });
    if (retirees.length) p.del(...retirees.map((k) => this.cle('cache', k)));
    await p.exec();
  }
}
