// Alertes Slack de l'Espace parents (src/lib/espace-parents/alertes.ts). Sans réseau : un faux Slack.
import { beforeEach, describe, expect, test } from 'bun:test';
import { alerter, oublierAlertes } from '../src/lib/espace-parents/alertes';
import { MagasinMemoire, type Magasin } from '../src/lib/espace-parents/magasin';

const WEBHOOK = 'https://hooks.slack.com/services/TEST';

const preparer = (magasin: Magasin | null = new MagasinMemoire(), reponse: Response | Error = new Response('ok')) => {
  const envois: { url: string; texte: string }[] = [];
  const deps = {
    webhook: WEBHOOK,
    magasin: () => magasin,
    fetch: async (url: string, init: RequestInit) => {
      envois.push({ url, texte: JSON.parse(String(init.body)).text });
      if (reponse instanceof Error) throw reponse;
      return reponse;
    },
  };
  return { deps, envois };
};

const evenement = (etape: string, statut: number | null = null) => ({ fonction: 'chargerTout', etape, statut });

beforeEach(() => oublierAlertes());

describe('alertes Slack', () => {
  test('un message clair, avec l’étape et ce qu’il faut lire', async () => {
    const { deps, envois } = preparer();
    await alerter(deps, evenement('hybride-incomplet', 3));
    expect(envois).toHaveLength(1);
    expect(envois[0].url).toBe(WEBHOOK);
    expect(envois[0].texte).toContain('la copie du classeur ne peut pas démarrer');
    expect(envois[0].texte).toContain('(statut 3)');
    expect(envois[0].texte).toContain('« hybride-incomplet »');
    expect(envois[0].texte).toContain('Surveiller');
  });

  test('au plus un message par étape et par heure, même d’une autre instance (Redis)', async () => {
    const magasin = new MagasinMemoire();
    const { deps, envois } = preparer(magasin);
    await alerter(deps, evenement('hybride-sans-copie'));
    await alerter(deps, evenement('hybride-sans-copie'));
    expect(envois).toHaveLength(1);
    oublierAlertes(); // une autre instance : sa mémoire est vide, mais Redis se souvient
    await alerter(deps, evenement('hybride-sans-copie'));
    expect(envois).toHaveLength(1);
    await alerter(deps, evenement('hybride-file-bloquee', 42));
    expect(envois).toHaveLength(2);
  });

  test('Redis en panne : le message part quand même, une seule fois par instance', async () => {
    const panne = new MagasinMemoire();
    panne.lireCache = async () => { throw new Error('Redis en panne'); };
    const { deps, envois } = preparer(panne);
    await alerter(deps, evenement('hybride-lecture-impossible'));
    await alerter(deps, evenement('hybride-lecture-impossible'));
    expect(envois).toHaveLength(1);
  });

  test('sans webhook : rien ne part ; Slack injoignable : pas d’erreur', async () => {
    const { deps, envois } = preparer();
    await alerter({ ...deps, webhook: undefined }, evenement('hybride-incomplet'));
    expect(envois).toHaveLength(0);
    const injoignable = preparer(null, new TypeError('fetch failed'));
    await alerter(injoignable.deps, evenement('hybride-incomplet'));
    expect(injoignable.envois).toHaveLength(1);
  });
});
