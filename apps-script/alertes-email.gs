/**
 * Chasseur Immo — transfert des alertes e-mail immobilières vers votre agent.
 *
 * Leboncoin, SeLoger, Logic-Immo et PAP interdisent la collecte automatique de leurs sites.
 * Leur moyen officiel d'être prévenu est l'alerte e-mail. Ce script (gratuit, dans votre
 * propre compte Google) lit ces alertes dans Gmail toutes les 10 minutes et les transmet à
 * votre application, qui les analyse et les note comme les autres annonces.
 *
 * Installation : voir docs/README.md, section « Alertes e-mail ».
 *   1. Remplacez APP_URL et INGEST_TOKEN ci-dessous.
 *   2. Exécutez une fois la fonction « installer » et acceptez les autorisations.
 */
const APP_URL = "https://VOTRE-APPLICATION.workers.dev";
const INGEST_TOKEN = "COLLEZ_ICI_LE_JETON_INGEST_TOKEN";

// Expéditeurs des alertes officielles (ajoutez-en si besoin)
const QUERY = 'newer_than:3d -label:chasseur-immo-traite (from:leboncoin.fr OR from:seloger.com OR from:logic-immo.com OR from:pap.fr OR from:bienici.com OR from:lefigaro.fr OR from:notaires.fr OR from:paruvendu.fr)';
const LABEL = "chasseur-immo-traite";

function installer() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("transmettreAlertes").timeBased().everyMinutes(10).create();
  GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  transmettreAlertes();
}

function transmettreAlertes() {
  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const threads = GmailApp.search(QUERY, 0, 30);
  if (!threads.length) return;
  const emails = [];
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      emails.push({ from: m.getFrom(), subject: m.getSubject(), html: m.getBody().slice(0, 300000), text: m.getPlainBody().slice(0, 20000), receivedAt: m.getDate().toISOString() });
    });
  });
  // par paquets de 4 e-mails (le serveur gratuit accepte des envois de moins de 1,8 Mo)
  for (let i = 0; i < emails.length; i += 4) {
    const res = UrlFetchApp.fetch(APP_URL + "/api/ingest/email", {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + INGEST_TOKEN },
      payload: JSON.stringify({ emails: emails.slice(i, i + 4) }),
    });
    if (res.getResponseCode() !== 200) throw new Error("Envoi refusé (HTTP " + res.getResponseCode() + ") : " + res.getContentText().slice(0, 300));
    console.log(res.getContentText());
  }
  // marqués comme traités seulement après un envoi réussi (sinon nouvel essai dans 10 min)
  threads.forEach(function (th) { th.addLabel(label); });
}
