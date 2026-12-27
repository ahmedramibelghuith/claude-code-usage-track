# Claude Code Usage Track

[English](README.md) | **Français**

Affiche votre utilisation de Claude Code dans la barre d'état de VS Code :

`5h 26%  7d 12%  2h 53m  ~$17.60`

Dans l'ordre : part utilisée de la session de 5 heures, part utilisée de la limite hebdomadaire, temps restant avant la réinitialisation de la session et coût API estimé du jour. Survolez l'élément pour un résumé, cliquez dessus pour ouvrir le tableau de bord :

- Toutes les limites du forfait indiquées par Claude Code, avec un compte à rebours en direct
- Tokens d'entrée, de sortie, de lecture du cache et d'écriture dans le cache
- Utilisation par modèle et par projet : session en cours, aujourd'hui, semaine en cours ou 30 derniers jours
- Coût API estimé par jour

L'élément passe au jaune à 75 % et au rouge à 90 %. L'interface de l'extension est en anglais.

## À propos

Claude Code applique une limite par session de 5 heures et une limite hebdomadaire, mais il faut ouvrir un écran à part pour savoir où l'on en est. Cette extension garde ces chiffres sous les yeux pendant que vous codez et montre quels modèles et quels projets consomment vos tokens.

## Installation

Il vous faut [Node.js](https://nodejs.org) 22 ou plus récent, VS Code 1.90 ou plus récent, et Claude Code avec une session connectée : soit l'extension VS Code officielle, soit la ligne de commande.

```
git clone https://github.com/ahmedramibelghuith/claude-code-usage-track.git
cd claude-code-usage-track
npx @vscode/vsce package
code --install-extension claude-code-usage-track-0.1.0.vsix
```

Lancez ensuite **Developer: Reload Window** depuis la palette de commandes. L'extension n'a été testée que sous Windows pour l'instant.

## D'où viennent les chiffres

| Donnée | Source |
|:--|:--|
| Limites et heures de réinitialisation | La commande `/usage` de Claude Code, toutes les 5 minutes quand VS Code est au premier plan. Elle ne consomme aucun token. |
| Tokens et coût | Les transcriptions dans `~/.claude/projects` (ou `CLAUDE_CONFIG_DIR`) |

La vérification des limites ne peut pas être facturée : elle utilise un nom de modèle qui n'existe pas. Si Claude Code traitait un jour `/usage` comme un prompt, l'API le refuserait. Les vérifications seraient alors suspendues et la barre d'état afficherait un avertissement.

L'extension n'effectue elle-même aucune requête réseau et ne lit jamais vos identifiants de connexion. Des transcriptions, elle ne conserve que le nombre de tokens, le modèle, l'heure, les identifiants de message et de session, et le chemin du projet.

## Bon à savoir

- Les limites portent sur tout votre compte. Les tokens et le coût ne concernent que Claude Code sur cette machine, pas claude.ai ni vos autres ordinateurs.
- Le coût correspond au prix des mêmes tokens au tarif public de l'API. Ce n'est pas ce que facture un abonnement Pro ou Max.
- Claude Code supprime les anciennes transcriptions, au bout de 30 jours par défaut. L'historique s'arrête donc là.
- Les limites sont lues dans le texte affiché par `/usage`. Si une mise à jour de Claude Code change ce texte, les limites affichent une erreur tant que `src/limits.js` n'est pas adapté. Les tokens et le coût continuent de fonctionner.

## Paramètres

| Paramètre | Valeur par défaut | |
|:--|:--|:--|
| `claudeUsage.statusBarItems` | les quatre | Éléments à afficher, dans l'ordre voulu : `session`, `weekly`, `reset`, `costToday` |
| `claudeUsage.limitsRefreshMinutes` | 5 | Fréquence de vérification des limites, en minutes (2 au minimum) |
| `claudeUsage.warningPercent` / `criticalPercent` | 75 / 90 | Seuils de changement de couleur |
| `claudeUsage.claudePath` | vide | Chemin de l'exécutable Claude Code, s'il n'est pas trouvé automatiquement |
| `claudeUsage.pricing` | vide | Prix des modèles sortis après cette version |

Les tarifs publics se trouvent dans `src/pricing.js` et ont été vérifiés le 27 décembre 2026.

## Développement

Appuyez sur F5 pour lancer l'extension dans une fenêtre de développement. `npm test` lance les tests. Il n'y a ni dépendance ni étape de compilation.

## Compétences mises en œuvre

- **API d'extension VS Code** : barre d'état, webview, commandes, paramètres
- **JavaScript et Node.js** : lecture de fichiers en flux, processus enfants, cache incrémental
- **Interface web** : HTML et CSS adaptés aux thèmes de VS Code, graphique accessible au clavier
- **Traitement de données** : analyse de fichiers JSONL, dédoublonnage, agrégation, calcul des coûts
- **Sécurité** : politique de sécurité du contenu (CSP), aucun accès aux identifiants
- **Tests** : tests automatisés avec le lanceur intégré à Node.js

## Auteur

Ahmed Rami Belghuith ([@ahmedramibelghuith](https://github.com/ahmedramibelghuith))

Projet indépendant, non affilié à Anthropic.

## Licence

[MIT](LICENSE)
