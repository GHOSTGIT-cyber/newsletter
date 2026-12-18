/**
 * Marques : l'en-tête (logo + onglets) et le pied de page des newsletters en
 * mise en page libre. Ajouté en décembre 2026 pour envoyer aux clients de
 * Foil in Paris avec leur propre habillage.
 *
 * Les marques vivent dans les réglages (clé `marques`, JSON). La marque
 * « lift » est l'habillage d'origine, à l'identique : une newsletter sans
 * marque choisie (toutes celles d'avant décembre 2026) s'affiche comme avant.
 *
 * Tout ce qui vient de l'utilisatrice est échappé au rendu (blocs.js).
 */

import { reglage, definirReglage } from "./db.js";

const URL_PUBLIQUE = (process.env.PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");

export const MARQUE_PAR_DEFAUT = "lift";

/** L'habillage d'origine (celui des newsletters Lift Foils France). */
export const LIFT = Object.freeze({
  id: "lift",
  nom: "Lift Foils France",
  logo: `${URL_PUBLIQUE}/static/icones/logo-lift-blanc.png`,
  logoLien: "https://liftfoils.fr/",
  fond: "#000000",
  onglets: [
    { libelle: "eFOILS", url: "https://liftfoils.fr/efoil-lift5/" },
    { libelle: "PLANCHES", url: "https://liftfoils.fr/boutique/planches/" },
    { libelle: "AILES", url: "https://liftfoils.fr/boutique/ailes/" },
    { libelle: "ACCESSOIRES", url: "https://liftfoils.fr/boutique/accessoires/" },
  ],
  site: "https://liftfoils.fr/",
  siteLibelle: "liftfoils.fr",
  email: "info@liftfoils.fr",
  whatsapp: "https://wa.me/33635305067",
  instagram: "https://www.instagram.com/efoil_cotedazur/",
  question: "Une question ? Répondez simplement à cet email, on lit tout.",
  mention: "Vous recevez cet email parce que vous vous êtes inscrit sur liftfoils.fr.",
  coordonnees: "Lift Foils France · SAV et stock à Cannes · 06 35 30 50 67",
  adresse: "",
});

/**
 * Foil in Paris (base nautique Paris 16e, entité Green Water Sport), proposée
 * d'office à la première ouverture. Infos relevées sur foilinparis.fr le
 * 2026-12-18 ; logo orange du site converti en PNG (les emails n'affichent pas
 * le WebP). Modifiable ensuite dans Réglages → Marques.
 */
export const FOIL_IN_PARIS = Object.freeze({
  id: "foil-in-paris",
  nom: "Foil in Paris",
  logo: `${URL_PUBLIQUE}/static/icones/logo-foilinparis.png`,
  logoLien: "https://www.foilinparis.fr/",
  fond: "#ffffff",
  onglets: [
    { libelle: "eFOIL", url: "https://www.foilinparis.fr/efoil" },
    { libelle: "RÉSERVER", url: "https://www.foilinparis.fr/rendez-vous" },
    { libelle: "BON CADEAU", url: "https://www.foilinparis.fr/bon-cadeau" },
    { libelle: "PISCINE", url: "https://www.foilinparis.fr/piscine" },
    { libelle: "RESTAURANT", url: "https://www.foilinparis.fr/restaurant" },
  ],
  site: "https://www.foilinparis.fr/",
  siteLibelle: "foilinparis.fr",
  email: "contact@foilinparis.fr",
  whatsapp: "",
  instagram: "https://www.instagram.com/foilinparis/",
  question: "Une question ? Répondez simplement à cet email, on lit tout.",
  mention: "Vous recevez cet email parce que vous êtes client de Foil in Paris ou inscrit sur foilinparis.fr.",
  coordonnees: "Foil in Paris · Base nautique Paris 16e · 07 67 10 37 93",
  adresse: "Green Water Sport · 1 allée du Bord de l’eau, 75016 Paris",
});

const FONDS = ["#000000", "#ffffff"];
export const MAX_ONGLETS = 5;

const texte = (v, max = 300) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const lien = (v) => {
  const s = texte(v, 2000);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(s)) return "https://" + s;
  return "";
};
const identifiant = (nom) =>
  texte(nom, 40)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "marque";

/** Ce qu'on accepte d'enregistrer pour une marque. */
export function nettoyerMarque(m, id) {
  const o = m && typeof m === "object" ? m : {};
  const onglets = (Array.isArray(o.onglets) ? o.onglets : [])
    .map((x) => ({ libelle: texte(x?.libelle, 40), url: lien(x?.url) }))
    .filter((x) => x.libelle && x.url)
    .slice(0, MAX_ONGLETS);
  return {
    id: id || identifiant(o.nom),
    nom: texte(o.nom, 80) || "Sans nom",
    logo: lien(o.logo),
    logoLien: lien(o.logoLien),
    fond: FONDS.includes(o.fond) ? o.fond : "#000000",
    onglets,
    site: lien(o.site),
    siteLibelle: texte(o.siteLibelle, 60),
    email: /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(texte(o.email, 120)) ? texte(o.email, 120) : "",
    whatsapp: lien(o.whatsapp),
    instagram: lien(o.instagram),
    question: texte(o.question, 300),
    mention: texte(o.mention, 300),
    coordonnees: texte(o.coordonnees, 300),
    adresse: texte(o.adresse, 300),
  };
}

/** Toutes les marques, « lift » toujours en premier. */
export function lireMarques() {
  // Jamais enregistré : Lift Foils France et Foil in Paris d'office.
  const brut = reglage("marques", "");
  if (!brut) return [{ ...LIFT }, { ...FOIL_IN_PARIS }];
  let enregistrees = [];
  try {
    enregistrees = JSON.parse(brut);
  } catch {
    enregistrees = [];
  }
  const liste = Array.isArray(enregistrees) ? enregistrees.filter((m) => m && m.id) : [];
  if (!liste.some((m) => m.id === LIFT.id)) liste.unshift({ ...LIFT });
  liste.sort((a, b) => (a.id === LIFT.id ? -1 : b.id === LIFT.id ? 1 : 0));
  return liste;
}

/** La marque d'une newsletter ; l'habillage d'origine si rien n'est choisi. */
export function marque(id) {
  return lireMarques().find((m) => m.id === id) || lireMarques()[0];
}

/** Enregistre (crée ou remplace) une marque. Renvoie la marque enregistrée. */
export function enregistrerMarque(donnees, idExistant = null) {
  const liste = lireMarques();
  let id = idExistant && liste.some((m) => m.id === idExistant) ? idExistant : null;
  if (!id) {
    const base = identifiant(donnees?.nom);
    id = base;
    for (let i = 2; liste.some((m) => m.id === id); i++) id = `${base}-${i}`;
  }
  const propre = nettoyerMarque(donnees, id);
  const i = liste.findIndex((m) => m.id === id);
  if (i === -1) liste.push(propre);
  else liste[i] = propre;
  definirReglage("marques", JSON.stringify(liste));
  return propre;
}

/** Supprime une marque (jamais « lift »). Les newsletters qui l'utilisaient reprennent « lift ». */
export function supprimerMarque(id) {
  if (id === LIFT.id) return false;
  const liste = lireMarques().filter((m) => m.id !== id);
  definirReglage("marques", JSON.stringify(liste));
  return true;
}
