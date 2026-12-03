# Manuel de formation des chauffeurs — SmartCabb 2026

> **Fichier source** : `SMARTCABB_Manuel_de_Formation_Chauffeurs_2026.pptx`
> **Version PDF** : `SMARTCABB_Manuel_de_Formation_Chauffeurs_2026.pdf`
> **Édition** : 2026 · **Format** : 16:9 · **40 slides**

## 1. Contenu

Le manuel couvre l’intégralité du parcours chauffeur :

1. **Présentation** : SmartCabb, mission, catégories, rôle et standards.
2. **Démarrage** : installation, connexion, candidature, documents, validation,
   autorisations.
3. **Application** : tableau de bord, mise en ligne, portefeuille, réception de
   course, navigation, code de confirmation, course, paiement, commission,
   historique, réservations, profil et paramètres.
4. **Sécurité & qualité** : SOS, incidents, gestion des conflits, qualité de
   service, conduite professionnelle, dépannage, check-list, support.
5. **Évaluation** : quiz de 8 questions, corrigé, engagement signé.

## 2. Charte graphique utilisée

| Élément | Valeur |
|---|---|
| Bleu nuit | `#0B1F33` |
| Vert | `#1E7A5A` |
| Bleu | `#0B4A8F` |
| Jaune | `#F2B705` |
| Fond clair | `#F2F3F5` |
| Police | Arial (compatible PowerPoint) |
| Logo | Icône CS SmartCabb (fond blanc) |

Le design reprend la structure du modèle
`SMARTCABB_Manuel_de_Formation_Professionnel.pptx` : fond clair, cartes
blanches, accents vert/bleu/jaune, titres bleu nuit et pied de page numéroté.

## 3. Sources utilisées

- Application chauffeur : `pages/DriverApp.tsx`, `components/driver/*`.
- Tarifs et commissions : `lib/pricing.ts`, `lib/pricing-config.ts`.
- Inscription et documents : `DriverRegistrationScreen.tsx`.
- Sécurité : `components/emergency/SOSButton.tsx`, `IncidentModal.tsx`.
- Modèle de formation fourni par la direction.
- Captures d’écran de démonstration (Jean Kabasele / Jean Kabongo, données
  fictives).

## 4. Mise à jour

1. Ouvrir le PPTX dans PowerPoint.
2. Modifier les textes ou remplacer les captures dans `docs/exports/brochure-shots`.
3. Si le script est utilisé : `python scripts/build-driver-training-pptx.py`.
4. Régénérer le PDF : PowerPoint → Fichier → Exporter → PDF.
5. Mettre à jour `docs/CHANGELOG_TECHNIQUE.md`.

> Les captures d’écran de démonstration ne contiennent aucune donnée réelle.
> Les noms et numéros sont fictifs. Ne jamais utiliser les données d’un vrai
> chauffeur sans son accord.

## 5. Diffusion

- Formation initiale des nouveaux chauffeurs.
- Rappel annuel / session de recyclage.
- Support imprimé ou tablette.
- Version PDF pour signature de l’engagement final.

**Contact formation** : `admin@smartcabb.com` · +243 960 624 008
