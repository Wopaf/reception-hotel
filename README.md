# Réception Hôtel

Application Windows pour l'équipe de réception : suivi et classement automatique des mails,
cahier de passation, tâches et rappels, modèles de réponses, registres (objets trouvés,
bagagerie, maintenance), répertoire, infos clients, checklists, caisse et petits outils.

Toutes les données restent **sur le PC** (aucun serveur, aucun abonnement).

---

## Lancer l'application

- **Pendant le développement** : `npm start`
- **Créer l'installateur Windows** : `npm run dist` → le fichier `dist/Réception Hôtel Setup 1.0.0.exe`
  s'installe comme n'importe quel logiciel (raccourci sur le bureau et dans le menu Démarrer).
- **Test automatique** : `npm run selftest` ouvre chaque écran avec des données fictives et signale les erreurs.

## Mettre à jour l'application

L'application vérifie toute seule s'il existe une nouvelle version sur GitHub
(au démarrage puis toutes les 4 heures) et la télécharge en arrière-plan. Ensuite :

- un bouton **« Mise à jour »** avec une pastille rouge apparaît en haut de l'écran ;
- un clic dessus affiche les **nouveautés** de la version et le bouton **« Installer et redémarrer »** ;
- au redémarrage, une fenêtre rappelle ce qui a changé.

Si personne ne clique, la mise à jour s'installe à la prochaine fermeture de l'application.
**Paramètres → Mises à jour** permet aussi de vérifier manuellement.

### Publier une nouvelle version (pour le développeur)

1. Faites vos modifications et testez-les (`npm start`, `npm run selftest`).
2. Remplacez le contenu de **`release-notes.md`** par les nouveautés de la version.
   C'est ce texte que l'équipe verra dans l'application : écrivez-le simplement.
3. Lancez l'une de ces commandes :

   | Commande | Quand l'utiliser | Exemple |
   |---|---|---|
   | `npm run release` | Correction, petit ajustement | 1.0.0 → 1.0.1 |
   | `npm run release -- minor` | Nouvelle fonctionnalité | 1.0.1 → 1.1.0 |
   | `npm run release -- major` | Grosse refonte | 1.1.0 → 2.0.0 |

Le script change le numéro de version, enregistre le code sur GitHub, construit
l'installateur et publie la « Release ». Il faut être connecté à GitHub avec `gh auth login`.

Les versions publiées sont visibles sur <https://github.com/Wopaf/reception-hotel/releases>.
L'installateur de la dernière version s'y télécharge aussi (fichier `.exe`).

## Premiers pas

1. **Paramètres → Équipe** : ajoutez les prénoms des réceptionnistes.
2. En haut à droite, **« À la réception : »** : chacun choisit son nom en prenant son service.
   Cela permet de savoir qui a traité un mail, lu une note ou coché une checklist.
3. **Paramètres → Boîtes mail** : connectez la boîte Gmail et/ou Outlook (voir ci-dessous).
4. **Catégories et mots-clés** : adaptez les mots-clés à vos mails réels.

---

## Connecter une boîte mail

Dans l'application : **Paramètres → Ajouter une boîte** (ou le bouton « Connecter une boîte mail »
du tableau de bord). Un assistant guide pas à pas :

1. on saisit l'adresse mail ; l'application trouve seule la messagerie (Gmail, Microsoft 365,
   Orange, OVH…), y compris pour une adresse au nom de l'hôtel ;
2. elle n'affiche que l'étape utile :
   - **Gmail** : lien direct vers la page Google, puis on colle le mot de passe d'application ;
   - **Outlook / Microsoft 365** : bouton « Se connecter avec Microsoft », on se connecte et on accepte ;
   - **autres** : on saisit le mot de passe de la boîte ;
3. la connexion est testée avant d'être enregistrée, avec des conseils clairs en cas d'erreur.

Pour la détection, seul le nom de domaine (ex. `hoteldiane.fr`) est envoyé au DNS et à
l'annuaire de configuration de Thunderbird (Mozilla), jamais l'adresse ni le mot de passe.

### Activer la connexion Microsoft (une seule fois, pour le développeur)

Le bouton « Se connecter avec Microsoft » a besoin d'un **ID d'application** Microsoft, commun
à toutes les installations. Il identifie l'application ; ce n'est pas un secret.

1. Connectez-vous à <https://entra.microsoft.com> avec un **compte administrateur Microsoft 365 de l'hôtel**.
2. **Applications → Inscriptions d'applications → Nouvelle inscription** :
   - Nom : `Réception Hôtel`
   - Types de comptes : **« Comptes dans un annuaire d'organisation et comptes Microsoft personnels »**
   - URI de redirection : plateforme **« Client public/natif (mobile et bureau) »**, valeur **`http://localhost`**
   - **Inscrire**
3. **Authentification** → « Autoriser les flux de clients publics » : **Oui** → Enregistrer.
4. **Autorisations d'API → Ajouter une autorisation → API utilisées par mon organisation →
   « Office 365 Exchange Online » → Autorisations déléguées → `IMAP.AccessAsUser.All`**,
   et **`SMTP.Send`** (pour répondre depuis l'application), puis cliquez sur
   **« Accorder un consentement d'administrateur pour … »**.
5. Pour pouvoir **répondre** depuis l'application : centre d'administration Exchange →
   Boîtes aux lettres → la boîte de la réception → Gérer les applications de messagerie →
   cochez **« SMTP authentifié »**.
6. Copiez l'**ID d'application (client)** (page Vue d'ensemble) dans `src/config.js`
   (`MS_CLIENT_ID`), puis publiez une mise à jour (`npm run release`).

## Classement des mails par mots-clés

- Chaque catégorie a ses **mots-clés** et peut avoir des **mots d'exclusion**.
- Les catégories sont testées **dans l'ordre affiché** : la première qui correspond l'emporte.
  Placez en haut les plus précises (ex. *Annulation* avant *Réservation*).
- Pour chaque catégorie, on choisit où chercher : **objet**, **expéditeur** (ex. `booking.com`), **contenu**.
- Majuscules et accents sont ignorés. Seuls les 4 000 premiers caractères du contenu sont lus,
  pour ne pas tenir compte des pieds de mail (« conditions d'annulation… »).
- La zone **Tester** permet d'essayer un objet ou un texte avant de modifier les mots-clés.
- **« Reclasser les mails »** (page Catégories et mots-clés) réapplique les mots-clés aux mails déjà reçus (sauf ceux classés à la main).
- Une catégorie avec 🔔 déclenche une notification Windows à l'arrivée d'un mail.

Depuis un mail ouvert, on peut :

- **Répondre** : la réponse part de l'adresse de l'hôtel, avec la signature et éventuellement
  un modèle ; elle est rangée dans les « Envoyés » de la boîte ;
- **Archiver** : le mail quitte la boîte de réception (Gmail : « Tous les messages » ;
  ailleurs : dossier « Archive » ou « Archives ») ;
- **Supprimer** : le mail est mis dans la **Corbeille** de la boîte (récupérable), après confirmation.

L'application ne supprime jamais définitivement un mail.

## Données et sauvegardes

- Les données sont dans `%APPDATA%\Réception Hôtel\data.json`
  (bouton **Paramètres → Ouvrir le dossier des données**).
- Une copie est faite automatiquement chaque jour dans le sous-dossier `sauvegardes` (30 jours conservés).
- **Paramètres → Exporter une sauvegarde** crée une copie où vous voulez (clé USB…).
- Les mots de passe sont chiffrés avec la protection de la session Windows : ils ne sont lisibles
  que sur ce PC et cette session.

## Organisation du code

```
main.js              processus principal Electron (fenêtre, relève automatique, rappels)
preload.js           pont sécurisé entre l'interface et le processus principal
src/store.js         stockage JSON + sauvegardes quotidiennes
src/mail.js          relève IMAP (Gmail, Outlook, autres)
src/oauth-ms.js      connexion Microsoft (OAuth « code d'appareil »)
src/classifier.js    classement par mots-clés
src/defaults.js      catégories, modèles et checklists de départ
src/demo.js          données fictives pour le test automatique
src/updater.js       mises à jour automatiques depuis GitHub
scripts/release.js   publication d'une nouvelle version (npm run release)
scripts/build-icons.js  génère renderer/js/icons.js (pictogrammes Lucide)
renderer/            interface (HTML/CSS/JS, un fichier par écran dans js/views)
```
