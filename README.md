# Peculium — scripts Tampermonkey

Scripts de navigateur qui envoient à Peculium des données affichées sur des sites où l'on s'est **connecté soi-même**.
Ce dépôt est **public** pour permettre la mise à jour automatique par Tampermonkey : il ne contient **aucune clé,
aucun identifiant, aucune donnée** (la clé et l'adresse du Peculium se règlent dans le menu Tampermonkey de chaque PC).

| Script | Rôle |
|---|---|
| [`peculium-boursobank.user.js`](peculium-boursobank.user.js) | Bouton « Envoyer à Peculium » sur l'accueil BoursoBank : soldes des comptes, opérations des livrets, intérêts en cours. |
| [`peculium-placement-direct.user.js`](peculium-placement-direct.user.js) | Relais du contrat Euro+ affiché sur Placement-direct. |

## Installation

Ouvrir le lien « Raw » du script voulu (Tampermonkey propose de l'installer), puis dans le menu Tampermonkey :
**Peculium : adresse** (1 = invest, 2 = popoinvest) et **Peculium : saisir la clé**.

## Mise à jour automatique : ce qu'il faut savoir

- Tampermonkey vérifie chaque jour `@updateURL` et installe une version plus récente (`@version` plus élevée)
  **sans signature ni relecture**.
- La sécurité repose donc sur ce dépôt : seul le compte `gomgom42` (double authentification) peut y publier.
- Toute modification doit augmenter `@version` et être relue avant d'être poussée ici.
