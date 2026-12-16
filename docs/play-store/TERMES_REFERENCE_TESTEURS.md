# Termes de référence — Programme de test fermé Google Play

**Produit** : application Android SmartCabb (`com.smartcabb.app`)  
**Version du document** : 1.0 — projet à valider  
**Date** : 16 décembre 2026  
**Statut** : **PROJET — À VALIDER par SmartCabb avant diffusion aux testeurs**

---

## 1. Contexte et objectif

SmartCabb prépare la publication de son application Android sur Google Play.
Google Play impose, pour les nouveaux comptes développeur, un **test fermé**
avec au moins **12 testeurs réels opt-in pendant 14 jours consécutifs** avant
de pouvoir demander l'accès à la production.

Le présent programme vise à :

1. satisfaire cette exigence Google Play ;
2. valider le parcours réel d'inscription/connexion par OTP **WhatsApp ou SMS**
   avec de vrais numéros ;
3. recueillir des retours terrain sur la stabilité, la fluidité et la clarté de
   l'application ;
4. détecter et corriger les anomalies avant l'ouverture au public.

---

## 2. Parties et rôles

| Partie | Rôle |
|---|---|
| **SmartCabb** | Organisateur du programme, fournit l'application, le lien de test, le support et traite les retours |
| **Responsable du programme** | Point de contact unique, gère la liste des testeurs et le suivi des 14 jours |
| **Testeur** | Utilisateur réel invité, installe l'application depuis Google Play et exécute les scénarios de test |
| **Administrateur SmartCabb** | Suit l'activité dans le tableau de bord admin, sans communiquer les données personnelles des autres utilisateurs |

---

## 3. Périmètre du test

### 3.1 Ce qui est testé

- Installation depuis Google Play (piste de test fermé).
- Inscription avec un numéro `+243` réel et un mot de passe.
- Réception du code OTP par **WhatsApp** (prioritaire) ou **SMS** (secours).
- Vérification OTP, connexion, déconnexion.
- Réinitialisation du mot de passe par téléphone.
- Modification du profil.
- Affichage de la carte et de la position.
- Réservations à l'avance (sans paiement réel).
- Notifications et demandes de permissions Android.
- Performance, stabilité, messages d'erreur et ergonomie.

### 3.2 Ce qui n'est pas testé / interdictions pendant le test

- **Aucun paiement réel** : ne pas valider de paiement Mobile Money, de carte
  ou de dépôt de réservation avec de l'argent réel.
- **Aucune course immédiate** : la commande immédiate est temporairement
  suspendue ; ne pas la considérer comme un bug.
- Ne pas utiliser une autre personne que soi-même pour l'inscription.
- Ne pas partager son compte, son mot de passe ou son code OTP.
- Ne pas publier de captures d'écran, de vidéos ou d'informations internes
  hors du groupe de test.
- Ne pas tenter d'exploiter une faille, de scanner ou de surcharger l'API.

> Le test vise l'authentification OTP et les parcours disponibles. Les
> réservations payantes seront testées uniquement si SmartCabb l'autorise
> explicitement et sans paiement réel.

---

## 4. Critères d'éligibilité des testeurs

Chaque testeur doit :

- être âgé de **18 ans ou plus** ;
- disposer d'un smartphone **Android** compatible avec Google Play ;
- utiliser un **compte Gmail** qu'il contrôle (pour l'opt-in Play Store) ;
- utiliser un **numéro de téléphone réel `+243`** qu'il contrôle, capable de
  recevoir des SMS et/ou WhatsApp ;
- avoir WhatsApp installé (recommandé) ;
- disposer d'une connexion Internet stable ;
- accepter les présents termes et le traitement de ses données décrit à la
  section 7 ;
- ne pas être administrateur, chauffeur ou membre de l'équipe SmartCabb.

**Nombre cible** : **12 testeurs actifs minimum**. Il est recommandé d'en
recruter **15** afin de disposer de remplaçants en cas de désistement, sans
interrompre la période de 14 jours.

---

## 5. Obligations du testeur

1. **Opt-in** : accepter l'invitation Google Play envoyée à son adresse Gmail.
2. **Installation** : installer l'application **depuis le Play Store** (la
   version de test fermé). Une installation par APK ne compte pas pour Google.
3. **Durée** : rester **opt-in** et garder l'application installée pendant
   **14 jours consécutifs** à compter de J0 (date de lancement du test).
4. **Utilisation réelle** : se connecter avec son numéro réel, recevoir l'OTP
   par WhatsApp ou SMS, et exécuter les scénarios de l'annexe A.
5. **Retours** : signaler les bugs rencontrés via le canal de feedback défini
   à la section 9 :
   - description du problème ;
   - étapes pour le reproduire ;
   - capture d'écran si possible ;
   - modèle de téléphone, version Android, date et heure ;
   - gravité estimée (bloquant / gênant / mineur).
6. **Sondages** : répondre à un court sondage à J+7 et à J+14.
7. **Confidentialité** : ne pas divulguer l'application, les captures, les
   échanges internes ni les données d'autres utilisateurs.
8. **Sécurité** : ne jamais partager son OTP, son mot de passe ou son accès ;
   choisir un mot de passe unique qu'il n'utilise pas pour un service bancaire
   ou sensible.
9. **Continuité** : prévenir le responsable du programme au moins 48 h à
   l'avance en cas d'empêchement prolongé.

---

## 6. Engagements de SmartCabb

SmartCabb s'engage à :

- envoyer les invitations Play Store et fournir les instructions ;
- assurer un canal de support et un accusé de réception des bugs ;
- corriger les anomalies bloquantes dans les meilleurs délais ;
- ne pas utiliser les données des testeurs à des fins commerciales ou de
  prospection ;
- informer les testeurs de toute interruption planifiée ou changements
  importants ;
- limiter l'accès aux données aux seules personnes qui en ont besoin ;
- supprimer les comptes de test et les données associées sur demande, selon
  les modalités de la section 7 ;
- préciser que le test ne constitue ni un emploi, ni une promesse de
  rémunération autre que l'éventuelle compensation prévue à la section 10.

---

## 7. Données personnelles et confidentialité

### 7.1 Données collectées

- nom/profil renseigné dans l'application ;
- numéro de téléphone (`+243`) ;
- adresse email générée pour le compte (`u<numéro>@smartcabb.app`) ;
- données de connexion et journaux techniques ;
- retours, captures d'écran et messages envoyés au support ;
- données d'usage (écrans visités, horaires, erreurs, appareil).

### 7.2 Finalités

- fournir et tester l'application ;
- vérifier le bon fonctionnement de l'OTP WhatsApp/SMS ;
- corriger les bugs et améliorer la sécurité ;
- établir le rapport de test pour Google Play.

### 7.3 Accès et conservation

- Les données sont hébergées dans l'infrastructure Supabase de SmartCabb.
- Seuls l'administrateur SmartCabb et le responsable du programme y accèdent.
- Les comptes et données des testeurs sont supprimés à la fin du programme
  ou sur demande écrite, sous réserve des obligations légales de conservation.
- Les testeurs peuvent demander la consultation ou la suppression de leurs
  données via le canal de support.

### 7.4 Consentement

La participation implique l'acceptation expresse du présent traitement de
données. Le testeur peut retirer son consentement à tout moment ; dans ce cas,
il est retiré du programme et son compte peut être supprimé.

---

## 8. Sécurité et éthique

- Le testeur ne doit pas utiliser les identifiants ou OTP d'une autre personne.
- Toute faille de sécurité doit être signalée **en privé** au responsable du
  programme, sans exploitation ni divulgation publique.
- Les testeurs ne doivent pas enregistrer ni diffuser des données personnelles
  visibles dans l'application.
- SmartCabb se réserve le droit de retirer un testeur en cas de comportement
  abusif, de partage de compte ou de non-respect des présents termes.

---

## 9. Modalités pratiques et calendrier

| Étape | Date / délai | Responsable |
|---|---|---|
| Validation des présents termes | 16–17 décembre 2026 | SmartCabb |
| Recrutement des 15 testeurs | Avant J0 | Responsable du programme |
| Envoi des invitations Play Store | J0 – 1 | Responsable du programme |
| Opt-in et installation des 12 testeurs | J0 | Testeurs |
| Période de test | **J0 à J0 + 14 jours** | Testeurs / SmartCabb |
| Sondage intermédiaire | J+7 | Testeurs |
| Sondage final | J+14 | Testeurs |
| Rapport de test | J+15 | Responsable du programme |
| Demande de production Play Store | Après J+14 | SmartCabb |

**Canal de support** : admin@smartcabb.com / 0990666661  
**Lien de test Play Store (opt-in test fermé)** : https://play.google.com/apps/testing/com.smartcabb.app  
**Responsable du programme** : Orly ISSA MAZOKO, 0990666661

> Le compteur Google Play exige 12 testeurs **opt-in sans interruption** pendant
> 14 jours. Tout retrait ou désinstallation peut remettre en cause la période ;
> garder une marge de 3 testeurs est fortement recommandé.

---

## 10. Compensation

[À VALIDER PAR SMARTCABB]

Options possibles :

- aucune compensation (participation volontaire) ;
- crédit de communication / forfait data ;
- petite indemnité après validation des 14 jours et du sondage final.

Si une compensation est prévue :

- montant : [à compléter] ;
- forme : [en espèce / Mobile Money / autre] ;
- conditions : avoir été opt-in et avoir répondu aux sondages ;
- versement après J+14.

---

## 11. Critères de succès du programme

- **12 testeurs minimum** opt-in et application installée pendant
  **14 jours consécutifs** ;
- au moins **80 % des scénarios** de l'annexe A exécutés par au moins
  8 testeurs ;
- retours des sondages J+7 et J+14 ;
- aucun bug bloquant non identifié à la fin ;
- rapport final validé par SmartCabb ;
- exigence Google Play satisfaite pour la demande de production.

---

## 12. Exclusion et remplacement

Un testeur peut être remplacé par un testeur de secours si :

- il ne s'est pas connecté pendant plus de 48 h sans justification ;
- il désinstalle l'application ou se retire du programme ;
- il partage son compte, diffuse des captures ou enfreint les règles ;
- son numéro ne reçoit pas les OTP et qu'il ne coopère pas au diagnostic.

Tout remplacement doit être enregistré par le responsable du programme.
Un retrait peut retarder la date de fin de la période de 14 jours.

---

## 13. Fin du programme

À la fin du test :

1. SmartCabb informe les testeurs de la fin du programme ;
2. les comptes de test et données associées sont supprimés sur demande ou
   après la période de conservation validée ;
3. les testeurs sont invités à désinstaller l'application de test ou à
   attendre la version publique ;
4. SmartCabb clôture le rapport de test et conserve les preuves nécessaires
   pour Google Play.

---

## 14. Validation

| Rôle | Nom | Date | Signature / validation |
|---|---|---|---|
| Direction SmartCabb | [à compléter] | [à compléter] | [à compléter] |
| Responsable du programme | [à compléter] | [à compléter] | [à compléter] |
| Référent sécurité / technique | [à compléter] | [à compléter] | [à compléter] |

---

## Annexe A — Scénarios de test

| # | Scénario | Résultat attendu | À cocher |
|---|---|---|---|
| 1 | Installer l'application depuis Play Store | Installation sans erreur | [ ] |
| 2 | S'inscrire avec un numéro `+243` réel et un mot de passe | Code OTP reçu (WhatsApp ou SMS) | [ ] |
| 3 | Saisir le code OTP | Compte créé et connexion réussie | [ ] |
| 4 | Se déconnecter puis se reconnecter | Connexion réussie | [ ] |
| 5 | Mot de passe oublié par téléphone | OTP reçu et mot de passe modifié | [ ] |
| 6 | Modifier son profil (nom, photo) | Modification enregistrée | [ ] |
| 7 | Ouvrir la carte et autoriser la localisation | Carte affichée, position correcte | [ ] |
| 8 | Rechercher une adresse | Suggestions affichées | [ ] |
| 9 | Ouvrir une réservation à l'avance sans paiement | Écran affiché, aucune erreur bloquante | [ ] |
| 10 | Vérifier les notifications / permissions | Comportement clair | [ ] |
| 11 | Fermer et rouvrir l'application | Session conservée | [ ] |
| 12 | Signaler un bug via le canal prévu | Accusé de réception | [ ] |

## Annexe B — Fiche de signalement de bug

À envoyer au responsable du programme :

```
Nom du testeur :
Date et heure :
Modèle de téléphone / version Android :
Version de l'application :
Écran concerné :
Description du problème :
Étapes pour reproduire :
1.
2.
3.
Résultat attendu :
Résultat obtenu :
Gravité : [ ] Bloquant  [ ] Gênant  [ ] Mineur
Capture d'écran : oui / non
```

## Annexe C — Modèle de message d'invitation au testeur

> Bonjour [Prénom],
>
> SmartCabb vous invite à participer au test fermé de son application Android
> sur Google Play, du [date J0] au [date J+14] inclus.
>
> Pour participer :
> 1. acceptez l'invitation Google Play envoyée à votre adresse Gmail ;
> 2. installez l'application depuis le Play Store ;
> 3. connectez-vous avec votre numéro de téléphone réel (`+243...`) et le code
>    reçu par WhatsApp ou SMS ;
> 4. utilisez l'application selon les scénarios fournis et signalez les bugs.
>
> Important : n'effectuez **aucun paiement réel** et gardez l'application
> installée pendant les 14 jours. Votre participation est volontaire et vos
> données sont traitées conformément aux termes de référence joints.
>
> Merci pour votre aide !
> [Responsable du programme]
