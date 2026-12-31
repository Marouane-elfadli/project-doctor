# Project Doctor

### Votre projet marchera-t-il sur le PC de votre prof ?

Chez vous, tout fonctionne. Puis vous rendez le projet et, sur une autre machine, un dossier n'existe pas, une bibliothèque n'a jamais été indiquée, ou le notebook affiche encore une erreur. Project Doctor lit votre projet avant le rendu, lui donne une note de santé sur 100 et vous dit quoi corriger en premier.

[English](README.md) | Français

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/report.png">
  <img src="docs/demo.gif" width="100%" alt="Le rapport d'un projet nommé coffee-shop : 8 sur 100, pas prêt à être rendu, avec un battement de cœur faible et les trois problèmes à traiter en premier. Puis la commande qui l'a produit, dans un terminal.">
</picture>

<sub>coffee-shop est un faux projet, cassé exprès. La note et les problèmes affichés sont de vrais résultats.</sub>

## Vérifier votre projet

Ouvrez un terminal dans le dossier du projet et lancez :

```
npx --allow-git=root github:Marouane-elfadli/project-doctor --html --open
```

Le rapport s'ouvre dans votre navigateur. Il faut [Node.js](https://nodejs.org) 18 ou plus récent et [Git](https://git-scm.com) ; il n'y a rien d'autre à installer ni à configurer.

Pour vérifier un autre dossier, ou lire le résultat seulement dans le terminal :

```
npx --allow-git=root github:Marouane-elfadli/project-doctor [folder]
```

`[folder]` est le chemin du dossier. Le rapport et les messages de la commande sont en anglais simple.

<sub>npm 12 refuse les paquets qui viennent de Git si on ne les autorise pas. C'est le rôle de `--allow-git=root`.</sub>

## Ce qu'il trouve

| Dans votre projet | Sur le PC de votre prof |
|---|---|
| Un chemin comme `C:/Users/you/data.csv` | Ce dossier n'existe pas et le programme s'arrête. |
| Un notebook enregistré avec une cellule en erreur | C'est l'erreur qu'il voit en premier. |
| Un fichier de données ou un fichier du projet manquant | Cette partie ne peut pas tourner. |
| Une bibliothèque importée mais jamais indiquée | Il installe tout, et ça plante quand même. |
| Une clé d'API, un mot de passe ou un fichier `.env` | Tous ceux qui reçoivent le projet peuvent s'en servir. |

Il y a 31 vérifications en tout : aussi les JSON cassés, les fusions Git inachevées, l'absence de tests, les liens morts du README et les fichiers qui n'ont rien à faire dans Git. Pour chaque problème, vous avez l'endroit (le fichier et la ligne quand il y en a une), pourquoi c'est gênant et comment le corriger.

Vous envoyez un zip ? Un fichier privé comme `.env` part dedans, même si Git l'ignore. Le rapport vous prévient quand il y en a un.

L'outil fonctionne sur tous les projets. Les vérifications des imports et des bibliothèques concernent Python, les notebooks Jupyter et JavaScript.

Le même projet de démonstration, une fois corrigé et placé dans un nouveau dépôt Git :

<img src="docs/healthy.png" width="100%" alt="Le rapport du projet coffee-shop réparé : 100 sur 100, aucun problème bloquant trouvé par cette vérification, avec six battements hauts et réguliers.">

<details>
<summary>Le résultat dans le terminal</summary>

<img src="docs/terminal.png" width="100%" alt="Le début du résultat en texte pour coffee-shop : la note, les points de chaque partie, puis chaque problème avec son fichier, sa ligne et sa correction.">

</details>

## Avec Claude Code

```
claude plugin install project-doctor --marketplace Marouane-elfadli/project-doctor
```

Ou bien, dans une session :

```
/plugin marketplace add Marouane-elfadli/project-doctor
/plugin install project-doctor@project-doctor
```

Demandez ensuite : « Vérifie mon projet avant que je le rende. » Claude lance la même analyse, ouvre les résultats douteux pour écarter les fausses alertes et vous explique les problèmes en français. Il ne modifie rien sans votre accord.

## Comment la note est calculée

Votre projet part avec 100 points, répartis en six parties :

| Secrets | Marche ailleurs | Dépendances | Tests | Documentation | Rangement |
|:---:|:---:|:---:|:---:|:---:|:---:|
| 25 | 25 | 15 | 15 | 10 | 10 |

- Un problème critique coûte 20 points, un problème important 8, un problème mineur 3.
- Chaque type de problème ne compte qu'une fois, même s'il est présent dans vingt fichiers, et une partie ne peut pas perdre plus que ses propres points.
- Avec un secret critique, la note ne dépasse pas 40. Avec un autre problème critique, elle ne dépasse pas 60.
- Une partie qui n'a pas de sens pour votre projet ne coûte rien.

| Note | Mention |
|---|---|
| 90 à 100 | A, en bonne santé |
| 75 à 89 | B, bon état, quelques soins à prévoir |
| 60 à 74 | C, à soigner |
| 40 à 59 | D, fragile |
| 0 à 39 | E, urgence |

## Ce qu'il ne fait pas

- Il n'exécute jamais votre projet. 100 sur 100 veut dire que ces vérifications n'ont rien trouvé : essayez quand même le projet à partir d'une copie neuve avant de le rendre.
- La commande ne vérifie pas la syntaxe Python. Dans Claude Code, le skill demande à Claude de le faire.
- La syntaxe des fichiers JavaScript qui utilisent `import` n'est pas entièrement vérifiée.
- Il ne voit un fichier manquant que si son nom est écrit en entier dans le code, comme `open("data.csv")` ou `<img src="logo.png">`. Un nom rangé dans une variable, construit avec `os.path.join`, ou écrit dans du CSS (`url()`), du JSX ou un template lui échappe.
- Il reconnaît les clés d'AWS, GitHub, Google, OpenAI, Anthropic, Slack, Stripe, Hugging Face, npm et Telegram. Celles des autres services ne sont trouvées que grâce au nom de leur variable.
- Un mot de passe n'a pas de forme fixe, donc certains passent à travers : les plus courts, ceux qui n'ont que des lettres, ceux donnés directement à une fonction (sauf les connexions habituelles aux bases de données) et, en dehors des fichiers de configuration, ceux écrits sans guillemets.
- Les fichiers texte de plus de 1 Mo ne sont pas lus, et seuls les 20 000 premiers fichiers sont vérifiés. Le rapport le signale quand cela arrive.
- Il peut se tromper. Quand il n'est pas sûr, il écrit « please check » (à vérifier).

Pour masquer un résultat, ajoutez une ligne dans un fichier nommé `.projectdoctorignore` : une règle (`no-license`), un chemin (`old/`), ou les deux (`personal-path scripts/`). Les noms des règles sont dans le résultat de `--json`. Le rapport indique toujours combien de résultats sont masqués.

## Vie privée

Tout se passe sur votre ordinateur : pas de compte, pas d'envoi, pas d'IA dans la commande. Elle ne modifie pas vos fichiers et n'écrit que le rapport ou le badge que vous demandez. Les clés et les mots de passe trouvés sont masqués partout, vous pouvez donc envoyer le rapport à quelqu'un.

## Badge et vérification automatique

```
npx --allow-git=root github:Marouane-elfadli/project-doctor --badge health.svg
```

Cette commande enregistre l'image. Pour l'afficher dans votre README :

```markdown
[![project health](health.svg)](https://github.com/Marouane-elfadli/project-doctor)
```

Elle ressemble à celle-ci, obtenue en lançant Project Doctor sur son propre code : ![project health](docs/health.svg)

Dans un workflow, `--fail-under 75` s'arrête avec une erreur si la note est inférieure à 75, et `--json` transmet le résultat complet à un autre programme. `--help` affiche toutes les options.

## Contribuer

Il a raté quelque chose, ou il vous reproche une erreur que vous n'avez pas faite ? [Ouvrez une issue](https://github.com/Marouane-elfadli/project-doctor/issues), en français ou en anglais, avec le nom de la règle et un petit exemple, sans vraie clé dedans.

Le code est en Node.js, sans aucune dépendance :

```
git clone https://github.com/Marouane-elfadli/project-doctor
cd project-doctor
node --test
node tests/make-sick-project.cjs ../coffee-shop
node skills/project-doctor/scripts/project-doctor.cjs ../coffee-shop
```

Les règles sont décrites dans [rules.cjs](skills/project-doctor/scripts/lib/rules.cjs). Une nouvelle règle demande un test qui trouve le problème et un test où elle reste silencieuse.

S'il vous a évité une mauvaise surprise, une étoile aide d'autres étudiants à le trouver.

## Licence

[MIT](LICENSE)
