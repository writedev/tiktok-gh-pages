# Lucarne

Regarder une vidéo TikTok sans compte ni application. Page statique hébergée sur GitHub Pages.

Collez un lien TikTok : la page lit l'identifiant de la vidéo et affiche le lecteur intégré officiel
(`tiktok.com/player/v1/<id>`), qui ne demande pas de connexion. Elle affiche aussi l'auteur, le titre
(via l'oEmbed public de TikTok, quand il les donne) et la date de publication, décodée depuis l'identifiant.

- Aucun serveur, aucun service tiers : tout se passe dans le navigateur.
- Historique des six dernières vidéos dans le `localStorage`.
- Lien partageable : `?v=<id>`.
- Liens courts `vm.tiktok.com` : tentative via oEmbed, sinon un message explique comment obtenir le lien long.

Limites : pas de vues, likes ni fichier MP4. TikTok ne les expose pas aux pages web sans serveur.

Projet personnel, sans lien avec TikTok ni ByteDance.
