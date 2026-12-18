import { Router } from "express";
import { db, reglage, definirReglage, cheminBase } from "../db.js";
import { hacher, verifier } from "../auth.js";
import { lireMarques, enregistrerMarque, supprimerMarque, MAX_ONGLETS } from "../marques.js";

const r = Router();

r.get("/reglages", (req, res) => {
  res.render("reglages", {
    adresse_postale: reglage("adresse_postale"),
    email_test: reglage("email_test"),
    message: req.query.ok ? "Réglages enregistrés." : null,
    erreur: null,
  });
});

r.post("/reglages", (req, res) => {
  definirReglage("adresse_postale", String(req.body.adresse_postale || "").trim());
  definirReglage("email_test", String(req.body.email_test || "").trim());
  res.redirect("/reglages?ok=1");
});

r.post("/reglages/mot-de-passe", (req, res) => {
  const u = db.prepare("SELECT * FROM utilisateurs WHERE id = ?").get(req.utilisateur.id);
  if (!u) return res.redirect("/reglages");
  const { actuel = "", nouveau = "", confirmation = "" } = req.body;
  let erreur = null;
  if (!verifier(actuel, u.mdp_hash)) erreur = "Mot de passe actuel incorrect.";
  else if (nouveau.length < 8) erreur = "Le nouveau mot de passe doit faire au moins 8 caractères.";
  else if (nouveau !== confirmation) erreur = "La confirmation ne correspond pas.";
  if (erreur) {
    return res.status(400).render("reglages", {
      adresse_postale: reglage("adresse_postale"),
      email_test: reglage("email_test"),
      message: null,
      erreur,
    });
  }
  db.prepare("UPDATE utilisateurs SET mdp_hash = ? WHERE id = ?").run(hacher(nouveau), u.id);
  res.redirect("/reglages?ok=1");
});

// Sauvegarde : une copie cohérente du fichier SQLite (VACUUM INTO), téléchargée
// dans le navigateur.
r.get("/reglages/sauvegarde", async (req, res) => {
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { unlink } = await import("node:fs/promises");
  const dest = join(tmpdir(), `newsletter-${Date.now()}.sqlite`);
  db.exec(`VACUUM INTO '${dest.replaceAll("\\", "/").replaceAll("'", "''")}'`);
  const nom = `newsletter-${new Date().toISOString().slice(0, 10)}.sqlite`;
  res.download(dest, nom, () => unlink(dest).catch(() => {}));
});

// ── Marques : en-tête et pied de page des newsletters ──────────────────────

function marqueDuFormulaire(b) {
  const onglets = [];
  for (let i = 1; i <= MAX_ONGLETS; i++) onglets.push({ libelle: b[`onglet_libelle_${i}`], url: b[`onglet_url_${i}`] });
  const champs = ["nom", "logo", "logoLien", "fond", "site", "siteLibelle", "email", "whatsapp", "instagram", "question", "mention", "coordonnees", "adresse"];
  const m = { onglets };
  for (const c of champs) m[c] = String(b[c] ?? "");
  return m;
}

r.get("/reglages/marques", (req, res) => {
  res.render("marques", {
    marques: lireMarques(),
    maxOnglets: MAX_ONGLETS,
    ouverte: String(req.query.m || ""),
    message: req.query.ok ? "Marque enregistrée." : req.query.supprimee ? "Marque supprimée." : null,
  });
});

r.post("/reglages/marques", (req, res) => {
  const m = enregistrerMarque(marqueDuFormulaire(req.body || {}), String(req.body?.id || "") || null);
  res.redirect(`/reglages/marques?ok=1&m=${encodeURIComponent(m.id)}#marque-${encodeURIComponent(m.id)}`);
});

r.post("/reglages/marques/:id/supprimer", (req, res) => {
  supprimerMarque(req.params.id);
  res.redirect("/reglages/marques?supprimee=1");
});

export default r;
