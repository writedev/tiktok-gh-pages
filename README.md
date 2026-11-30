# Lucarne

Regarder une vidéo TikTok sans compte ni application, et obtenir l'adresse directe de son fichier MP4.
Page statique hébergée sur GitHub Pages.

La logique suit `METHODE.md` (projet `tiktok-extrator`), § 3 :

1. **Extraction.** Une page statique ne peut ni lire le HTML de tiktok.com (pas de CORS) ni porter le
   cookie `tt_chain_token` qu'exigent les adresses du CDN web. Lucarne interroge donc l'API publique
   `tikwm.com/api/?url=…&hd=1` (CORS ouvert), qui renvoie des adresses du CDN mobile
   (`*.tiktokcdn-us.com`), signées dans le chemin et lisibles sans cookie pendant quelques heures.
2. **Choix du flux.** `hdplay` est en H.265, `play` / `wmplay` en H.264. Lucarne prend `hdplay` seulement
   si `canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')` l'annonce, sinon `play`.
3. **Garde-fou.** À `loadedmetadata`, `videoWidth === 0` signifie « son décodé, image non » : on passe au
   flux suivant. Une erreur de lecture (lien expiré) fait de même.
4. **Dernier recours.** Si l'API échoue ou qu'aucun flux ne se lit, le lecteur intégré officiel
   `tiktok.com/player/v1/<id>`.

La page affiche aussi auteur, titre, date, vues et j'aime, et les adresses directes de chaque flux
(codec, taille, expiration estimée d'après le segment hexadécimal de 8 caractères du chemin).

- Historique des six dernières vidéos dans le `localStorage` (identifiants seulement : les adresses expirent).
- Lien partageable : `?v=<id>` (`?url=<lien>` accepté aussi).
- Liens courts `vm.tiktok.com` résolus par l'API.

Limites : dépend entièrement de tikwm.com, qui reçoit chaque lien collé. Les noms de champs de TikTok et de
tikwm ne sont pas documentés et peuvent changer.

Projet personnel, sans lien avec TikTok ni ByteDance.
