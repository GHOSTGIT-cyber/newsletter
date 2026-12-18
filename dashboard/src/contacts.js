/**
 * Les contacts : import, statuts, jetons de désabonnement.
 *
 * Règle absolue du projet : un contact désabonné, en rebond ou en plainte ne
 * reçoit plus jamais rien, même s'il réapparaît dans un import ultérieur.
 * C'est la raison principale d'avoir construit ce dashboard.
 */

import { randomBytes } from "node:crypto";
import { db } from "./db.js";

export const STATUTS = {
  actif: "Actif",
  desabonne: "Désabonné",
  rebond: "Rebond",
  plainte: "Plainte",
};

/** Un contact dans un de ces états ne doit plus jamais être réactivé. */
const DEFINITIFS = new Set(["desabonne", "rebond", "plainte"]);

// Le jeton vit dans les emails envoyés, pour toujours : 256 bits aléatoires,
// stockés en base. Pas de secret à protéger, pas de lien qui meurt si une clé
// est perdue — seule la sauvegarde SQLite compte.
export const nouveauJeton = () => randomBytes(32).toString("base64url");

const EMAIL_RE = /[^\s,;<>"']+@[^\s,;<>"']+\.[a-z]{2,}/i;

export const emailValide = (s) => EMAIL_RE.test(String(s || "").trim());

/**
 * Extrait les adresses et les noms d'un fichier .txt (une par ligne) ou .csv.
 * Reprend la logique de `send.js` à la racine du dépôt, étendue au nom :
 * colonne `nom` / `prenom` déclarée en en-tête, ou forme `"Nom" <adresse>`.
 * Un export WooCommerce ou Mailchimp passe tel quel.
 */
export function lireListe(contenu) {
  const lignes = String(contenu)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lignes.length === 0) return [];

  const entete = lignes[0]
    .split(/[,;\t]/)
    .map((c) => c.trim().toLowerCase().replace(/^"|"$/g, ""));
  const colEmail = entete.findIndex((c) => ["email", "e-mail", "adresse email", "mail"].includes(c));
  const colNom = entete.findIndex((c) => ["nom", "name", "nom complet", "full name"].includes(c));
  const colPrenom = entete.findIndex((c) => ["prenom", "prénom", "first name", "firstname"].includes(c));
  const colListe = entete.findIndex((c) => ["liste", "list", "groupe", "segment", "envoi"].includes(c));
  const corps = colEmail !== -1 ? lignes.slice(1) : lignes;

  const vus = new Set();
  const sortie = [];
  for (const ligne of corps) {
    const cellules = ligne.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const cellule = colEmail !== -1 && cellules[colEmail] !== undefined ? cellules[colEmail] : ligne;
    const trouve = (cellule.match(EMAIL_RE) || ligne.match(EMAIL_RE) || [])[0];
    if (!trouve) continue;
    const email = trouve.toLowerCase();
    if (vus.has(email)) continue;
    vus.add(email);

    let nom = "";
    if (colNom !== -1 || colPrenom !== -1) {
      nom = [colPrenom !== -1 ? cellules[colPrenom] : "", colNom !== -1 ? cellules[colNom] : ""]
        .filter(Boolean)
        .join(" ")
        .trim();
    } else {
      // Forme `"Nom" <adresse>` ou `Nom <adresse>`
      const m = ligne.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/);
      if (m) nom = m[1].trim();
    }
    const listeLigne = colListe !== -1 ? (cellules[colListe] || "").trim() : "";
    sortie.push({ email, nom, liste: listeLigne });
  }
  return sortie;
}

/**
 * Importe une liste. Les contacts déjà désabonnés sont comptés « protégés » et
 * laissés intacts ; les nouveaux arrivent en `actif`.
 */
/**
 * Les listes existantes, avec le nombre de contacts actifs de chacune.
 * Depuis décembre 2026 un contact peut être dans plusieurs listes
 * (table contact_listes), et une liste peut être vide (table listes).
 */
export function listes() {
  // L'état se rapporte à la campagne la plus récente, toutes listes
  // confondues : une vieille newsletter de test reçue par une seule adresse
  // ne doit pas faire croire qu'une liste a été entamée.
  const recente = db
    .prepare(
      `SELECT e.newsletter_id AS id, n.nom FROM envois e JOIN newsletters n ON n.id = e.newsletter_id
       WHERE e.statut IN ('envoye','livre','attente','echec')
       ORDER BY COALESCE(e.envoye_le, e.cree_le) DESC LIMIT 1`
    )
    .get();
  if (!recente) {
    return db
      .prepare(
        `SELECT l.nom AS liste, COUNT(c.id) AS total, COALESCE(SUM(c.statut = 'actif'), 0) AS actifs
         FROM listes l
         LEFT JOIN contact_listes cl ON cl.liste = l.nom
         LEFT JOIN contacts c ON c.id = cl.contact_id
         GROUP BY l.nom ORDER BY l.nom COLLATE NOCASE`
      )
      .all()
      .map((l) => ({ ...l, derniere_newsletter: null, dernier_envoi: null, recus: 0, echecs: 0, complete: false }));
  }
  // Même règle que la page d'envoi (envoi.js, etatListes) : une liste est
  // « envoyée » quand tous ses contacts actifs ont été traités.
  const etats = db
    .prepare(
      `SELECT l.nom AS liste, COUNT(c.id) AS total,
        COALESCE(SUM(c.statut = 'actif'), 0) AS actifs,
        COALESCE(SUM(c.statut = 'actif' AND NOT EXISTS (SELECT 1 FROM envois e WHERE e.newsletter_id = $n AND e.contact_id = c.id)), 0) AS jamais,
        COALESCE(SUM(EXISTS (SELECT 1 FROM envois e WHERE e.newsletter_id = $n AND e.contact_id = c.id AND e.statut IN ('envoye','livre'))), 0) AS recus,
        COALESCE(SUM(EXISTS (SELECT 1 FROM envois e WHERE e.newsletter_id = $n AND e.contact_id = c.id AND e.statut = 'attente')), 0) AS attente,
        COALESCE(SUM(EXISTS (SELECT 1 FROM envois e WHERE e.newsletter_id = $n AND e.contact_id = c.id AND e.statut = 'echec')
            AND NOT EXISTS (SELECT 1 FROM envois e WHERE e.newsletter_id = $n AND e.contact_id = c.id AND e.statut IN ('envoye','livre','attente'))), 0) AS echecs,
        (SELECT MAX(e.envoye_le) FROM envois e JOIN contact_listes x ON x.contact_id = e.contact_id
          WHERE e.newsletter_id = $n AND x.liste = l.nom AND e.statut IN ('envoye','livre')) AS dernier
       FROM listes l
       LEFT JOIN contact_listes cl ON cl.liste = l.nom
       LEFT JOIN contacts c ON c.id = cl.contact_id
       GROUP BY l.nom ORDER BY l.nom COLLATE NOCASE`
    )
    .all({ n: recente.id });
  return etats.map((l) => {
    const traites = l.recus + l.echecs;
    return {
      ...l,
      derniere_newsletter: traites > 0 ? recente.nom : null,
      dernier_envoi: traites > 0 ? l.dernier : null,
      complete: traites > 0 && l.jamais === 0 && l.attente === 0,
    };
  });
}

/** Nettoie un nom de liste ; "" si inutilisable. */
export const nomDeListe = (nom) => String(nom || "").replace(/\s+/g, " ").trim().slice(0, 60);

/** Crée une liste vide (sans effet si elle existe déjà). Renvoie son nom ou "". */
export function creerListe(nom) {
  const n = nomDeListe(nom);
  if (n) db.prepare("INSERT OR IGNORE INTO listes (nom) VALUES (?)").run(n);
  return n;
}

/** Supprime une liste : les contacts restent, seul le rangement disparaît. */
export function supprimerListe(nom) {
  const n = nomDeListe(nom);
  const retires = db.prepare("SELECT COUNT(*) AS n FROM contact_listes WHERE liste = ?").get(n).n;
  db.prepare("DELETE FROM listes WHERE nom = ?").run(n);
  return retires;
}

/** Ajoute un contact à une liste (créée au besoin). */
export function ajouterALaListe(contactId, nom) {
  const n = creerListe(nom);
  if (!n) return false;
  return db.prepare("INSERT OR IGNORE INTO contact_listes (contact_id, liste) VALUES (?, ?)").run(contactId, n).changes > 0;
}

/** Retire un contact d'une liste. Le contact lui-même n'est jamais supprimé ici. */
export function retirerDeLaListe(contactId, nom) {
  return db.prepare("DELETE FROM contact_listes WHERE contact_id = ? AND liste = ?").run(contactId, nomDeListe(nom)).changes > 0;
}

/** Les listes de chaque contact : Map id → [noms]. */
export function listesParContact() {
  const m = new Map();
  for (const r of db.prepare("SELECT contact_id, liste FROM contact_listes ORDER BY liste COLLATE NOCASE").all()) {
    if (!m.has(r.contact_id)) m.set(r.contact_id, []);
    m.get(r.contact_id).push(r.liste);
  }
  return m;
}

/** Range des adresses dans une liste (en plus de leurs autres listes). Les adresses inconnues sont ignorées. */
export function affecterListe(emails, nomListe) {
  const nom = creerListe(nomListe);
  if (!nom) return 0;
  const lire = db.prepare("SELECT id FROM contacts WHERE email = ?");
  const ranger = db.prepare("INSERT OR IGNORE INTO contact_listes (contact_id, liste) VALUES (?, ?)");
  let touches = 0;
  db.exec("BEGIN");
  try {
    for (const e of emails) {
      const c = lire.get(String(e).toLowerCase().trim());
      if (c) touches += ranger.run(c.id, nom).changes;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return touches;
}

export function importer(liste, { source = "import", date = null, nomListe = null } = {}) {
  const consentementDate = date || new Date().toISOString().slice(0, 10);
  const rapport = { ajoutes: 0, existants: 0, proteges: 0, invalides: 0, details: [] };

  const lire = db.prepare("SELECT id, statut FROM contacts WHERE email = ?");
  const inserer = db.prepare(
    `INSERT INTO contacts (email, nom, statut, statut_origine, consentement_date, consentement_source, jeton)
     VALUES (?, ?, 'actif', 'import', ?, ?, ?)`
  );
  const completerNom = db.prepare("UPDATE contacts SET nom = ? WHERE id = ? AND (nom IS NULL OR nom = '')");
  // Ranger dans une liste AJOUTE cette liste au contact : depuis décembre 2026
  // un contact peut appartenir à plusieurs listes, il ne « change » plus de liste.
  const creer = db.prepare("INSERT OR IGNORE INTO listes (nom) VALUES (?)");
  const lier = db.prepare("INSERT OR IGNORE INTO contact_listes (contact_id, liste) VALUES (?, ?)");
  const rangerListe = { run: (nom, id) => { creer.run(nom); lier.run(id, nom); } };
  const nom_liste = nomListe ? nomDeListe(nomListe) || null : null;

  db.exec("BEGIN");
  try {
    for (const { email, nom, liste: listeLigne } of liste) {
      // Une colonne « liste » dans le fichier prime sur le choix global.
      const cible = (listeLigne && nomDeListe(listeLigne)) || nom_liste;
      if (!emailValide(email)) {
        rapport.invalides++;
        rapport.details.push({ email, resultat: "adresse invalide" });
        continue;
      }
      const existant = lire.get(email);
      if (existant) {
        if (DEFINITIFS.has(existant.statut)) {
          rapport.proteges++;
          rapport.details.push({ email, resultat: `ignoré — ${STATUTS[existant.statut].toLowerCase()}` });
        } else {
          rapport.existants++;
          if (nom) completerNom.run(nom, existant.id);
          // Un contact déjà connu est quand même ajouté à la liste choisie.
          if (cible) rangerListe.run(cible, existant.id);
        }
        continue;
      }
      const info = inserer.run(email, nom || null, consentementDate, source, nouveauJeton());
      if (cible) rangerListe.run(cible, info.lastInsertRowid);
      rapport.ajoutes++;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return rapport;
}

/** Change le statut d'un contact et note d'où vient le changement. */
export function changerStatut(id, statut, origine) {
  db.prepare(
    "UPDATE contacts SET statut = ?, statut_date = datetime('now'), statut_origine = ? WHERE id = ?"
  ).run(statut, origine, id);
}

export function parJeton(jeton) {
  return db.prepare("SELECT * FROM contacts WHERE jeton = ?").get(String(jeton || ""));
}

export function parEmail(email) {
  return db.prepare("SELECT * FROM contacts WHERE email = ?").get(String(email || "").trim().toLowerCase());
}

export function actifs() {
  return db.prepare("SELECT * FROM contacts WHERE statut = 'actif' ORDER BY id").all();
}

export function compteParStatut() {
  const lignes = db.prepare("SELECT statut, COUNT(*) AS n FROM contacts GROUP BY statut").all();
  const c = { actif: 0, desabonne: 0, rebond: 0, plainte: 0, total: 0 };
  for (const l of lignes) {
    c[l.statut] = l.n;
    c.total += l.n;
  }
  return c;
}

/** Ajout manuel d'un contact. Renvoie { ok, message }. */
export function ajouter(email, nom, source) {
  const propre = String(email || "").trim().toLowerCase();
  if (!emailValide(propre)) return { ok: false, message: "Adresse invalide." };
  const existant = parEmail(propre);
  if (existant) {
    if (DEFINITIFS.has(existant.statut)) {
      return { ok: false, message: `${propre} est ${STATUTS[existant.statut].toLowerCase()} : il ne peut pas être réinscrit ici.` };
    }
    return { ok: false, message: `${propre} est déjà dans la liste.` };
  }
  db.prepare(
    `INSERT INTO contacts (email, nom, statut, statut_origine, consentement_date, consentement_source, jeton)
     VALUES (?, ?, 'actif', 'manuel', date('now'), ?, ?)`
  ).run(propre, String(nom || "").trim() || null, String(source || "ajout manuel").trim(), nouveauJeton());
  return { ok: true, message: `${propre} ajouté.` };
}
