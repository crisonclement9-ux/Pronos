# ⚽ Pronos du Jour — guide d'installation pour débutant

Ce site se met à jour **tout seul chaque jour**, gratuitement, sans serveur à gérer :

- **GitHub** stocke tes fichiers et héberge le site (GitHub Pages, gratuit).
- **GitHub Actions** (un robot gratuit de GitHub) lance le script `scripts/update.js` :
  - chaque **matin** (8 h en hiver, 9 h en été) : il récupère les matchs du jour, les analyse et garde au maximum 5 pronos ;
  - chaque **soir** (vers 23 h 45) : il vérifie les résultats et met à jour l'historique et le taux de réussite.
- **football-data.org** (gratuit) donne les matchs, les classements, la forme et les face-à-face.
- **The Odds API** (gratuit, optionnel) donne les vraies cotes des bookmakers.

Durée totale de l'installation : environ 20 minutes. Tu n'as rien à installer sur ton PC.

---

## Étape 1 — Créer un compte GitHub
1. Va sur **https://github.com** → **Sign up**.
2. Choisis un pseudo (il apparaîtra dans l'adresse du site : `https://TONPSEUDO.github.io/...`).
3. Confirme ton e-mail.

## Étape 2 — Obtenir ta clé football-data.org (obligatoire)
1. Va sur **https://www.football-data.org/client/register**.
2. Inscris-toi avec ton e-mail (offre **Free**).
3. Tu reçois une **clé API** par e-mail (une longue suite de lettres et de chiffres). Garde-la de côté.

> L'offre gratuite couvre exactement nos 6 compétitions : Ligue 1, Premier League, Liga, Serie A, Bundesliga et Ligue des champions.

## Étape 3 — Obtenir ta clé The Odds API (optionnel mais conseillé)
Sans cette clé, le site affiche des **cotes estimées** (avec le signe ≈). Avec, il affiche les **vraies cotes** et les pronos sont plus fiables.
1. Va sur **https://the-odds-api.com** → **Get API Key** → offre **Starter (gratuite)**.
2. Tu reçois ta clé par e-mail.

> L'offre gratuite donne 500 crédits par mois. Le site en consomme environ 2 par championnat et par jour : ça suffit.

## Étape 4 — Créer ton dépôt et y mettre les fichiers
1. Sur GitHub, clique sur **+** (en haut à droite) → **New repository**.
2. Nom : `pronos` (ou ce que tu veux). Coche **Public** (obligatoire pour l'hébergement gratuit). Clique **Create repository**.
3. Clique sur le lien **uploading an existing file**.
4. Dézippe le fichier que je t'ai donné, puis **glisse-dépose** dans la page : `index.html`, `style.css`, `app.js`, `README.md`, et les dossiers `data` et `scripts`.
5. En bas, clique **Commit changes**.

### ⚠️ Le fichier du robot (important)
Le dossier `.github` commence par un point : Windows et Mac le **cachent** souvent, donc il ne part pas avec le glisser-déposer. Le plus simple est de le créer à la main :
1. Dans ton dépôt, clique **Add file** → **Create new file**.
2. Dans le nom du fichier, tape exactement : `.github/workflows/update.yml`
   (les `/` créent les dossiers automatiquement).
3. Ouvre le fichier `update.yml` du zip avec le Bloc-notes, copie **tout** le contenu et colle-le dans GitHub.
4. Clique **Commit changes**.

## Étape 5 — Donner tes clés au robot (en secret)
Tes clés ne doivent **jamais** être écrites dans les fichiers (tout le monde pourrait les voir). On les met dans les « secrets » :
1. Dans ton dépôt : **Settings** → menu de gauche **Secrets and variables** → **Actions**.
2. **New repository secret** :
   - Name : `FOOTBALL_DATA_KEY`
   - Secret : ta clé football-data.org → **Add secret**.
3. Recommence avec :
   - Name : `ODDS_API_KEY`
   - Secret : ta clé The Odds API (si tu en as une).

Les noms doivent être écrits **exactement** comme ça (majuscules et `_` compris).

## Étape 6 — Activer l'hébergement du site
1. **Settings** → menu de gauche **Pages**.
2. Dans **Source**, choisis **GitHub Actions**.

## Étape 7 — Lancer la première mise à jour
1. Onglet **Actions** de ton dépôt. Si GitHub te demande d'activer les workflows, clique le bouton vert pour accepter.
2. Clique sur **Mise à jour des pronos** (à gauche) → **Run workflow** → **Run workflow**.
3. Attends : ça prend **5 à 10 minutes** les jours de gros matchs (l'API gratuite limite à 10 demandes par minute, le script patiente tout seul).
4. Quand tout est vert ✅, ton site est en ligne à l'adresse :
   **`https://TONPSEUDO.github.io/pronos/`**

Ensuite, tu n'as **plus rien à faire** : tout se fait automatiquement chaque jour.

## Étape 8 — L'avoir sur ton téléphone comme une appli
- **iPhone (Safari)** : ouvre le site → bouton Partager → **Sur l'écran d'accueil**.
- **Android (Chrome)** : ouvre le site → menu ⋮ → **Ajouter à l'écran d'accueil**.

---

## Comment sont choisis les pronos ?
Pour chaque match, le script :
1. calcule la force d'attaque et de défense de chaque équipe **à domicile / à l'extérieur** à partir du classement ;
2. ajuste selon la **forme** (5 derniers matchs), l'**écart au classement** et les **5 derniers face-à-face** ;
3. en déduit le nombre de buts attendus et la probabilité de chaque résultat (loi de Poisson) ;
4. si les cotes sont disponibles, il **mélange 50/50** son calcul avec l'avis des bookmakers (plus prudent) ;
5. teste 8 paris : victoire, double chance, +1,5, +2,5, −3,5 buts, les deux équipes marquent ;
6. garde le pari le plus probable de chaque match, seulement s'il dépasse **62 %** et une cote de **1,25** ;
7. affiche les **5 meilleurs** au maximum. Certains jours, il n'y en aura aucun : c'est voulu.

**Indice de confiance :** 5/5 = 78 % et plus · 4/5 = 73 % · 3/5 = 68 % · 2/5 = 64 % · 1/5 = 62 %.

**Bénéfice :** calculé en « unités » (u) : 1 unité misée par prono. +3 u = tu aurais gagné 3 fois ta mise de base.

## Personnaliser
- **Nom du site** : dans `index.html`, change `Pronos <span>du Jour</span>` et la balise `<title>`.
- **Couleur** : dans `style.css`, change `--accent: #b8ff3b;` (vert fluo) par la couleur de ton choix.
- **Critères** : en haut de `scripts/update.js`, bloc `CONFIG` (nombre de pronos, probabilité minimum, cote minimum).

Pour modifier un fichier sur GitHub : clique dessus → icône crayon ✏️ → modifie → **Commit changes**. Le site se republie tout seul en 1 minute.

## Problèmes fréquents
| Problème | Solution |
|---|---|
| L'action est rouge ❌ avec « Clé FOOTBALL_DATA_KEY manquante » | Revois l'étape 5 (nom du secret exact). |
| Erreur `403` dans l'action | Ta clé football-data est fausse ou pas encore activée : vérifie l'e-mail reçu. |
| Le site affiche une page 404 | Vérifie l'étape 6 (Source = GitHub Actions) et attends que l'action soit verte. |
| Les cotes ont un ≈ | Pas de clé The Odds API, ou le match n'a pas été trouvé chez les bookmakers : la cote est estimée. |
| Plus de mise à jour après quelques semaines | GitHub met en pause les robots des dépôts inactifs depuis 60 jours : onglet **Actions** → réactive le workflow. |
| « Pronos en préparation » toute la journée | Va dans **Actions** pour voir si la dernière exécution a échoué, et relance-la avec **Run workflow**. |

## À garder en tête
Les pronos « les plus sûrs » restent des **probabilités** : un prono à 75 % est perdu en moyenne 1 fois sur 4. Juge le site sur son historique après 50 à 100 pronos, pas sur une semaine.

**Jouer comporte des risques : endettement, isolement, dépendance. Pour être aidé, appelez le 09 74 75 13 13 (appel non surtaxé).**
