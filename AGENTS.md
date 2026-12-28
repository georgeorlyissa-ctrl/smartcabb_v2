# AGENTS.md

## Workflow de déploiement
- Après chaque correction ou modification de code dans ce projet, **commiter et pousser automatiquement** sur `origin/main` via : `git push origin fix/running-meter:main` (fast-forward).
- Le déploiement est automatique : Vercel (frontend) et Supabase Edge Functions (backend) se déploient depuis la branche `main`.
- Ne jamais demander confirmation à l'utilisateur pour le commit/push : c'est le comportement attendu.
- Commits en français, message descriptif du changement.

## Documentation technique (obligatoire)
- **Toute modification de l'application doit être documentée** dans `docs/CHANGELOG_TECHNIQUE.md`, idéalement dans le même commit que le changement.
- Ajouter une nouvelle entrée **en haut** du journal (sous le modèle), en respectant le gabarit : date, commit, auteur, type, objectif, fichiers touchés, description technique, impact produit, risques/rollback, tests.
- Le journal est la référence pour la traçabilité et les interventions ultérieures : y noter aussi les flags, secrets et procédures de rollback.
- Un correctif sans entrée de journal est considéré comme incomplet.

## Vérifications
- Toujours lancer `npx tsc --noEmit` avant de commiter (ignorer les erreurs pré-existantes dans `_headers/Code-component-*.tsx`).
- La branche de travail est `fix/running-meter` (toujours en avance de `origin/main`).

## Secrets / env vars Supabase
- Ne jamais commiter de secret dans le repo. Les secrets se configurent dans Supabase Dashboard → Settings → Edge Functions → Secrets.
- Secrets connus : `ADMIN_CREATION_SECRET`, `ADMIN_2FA_EMAIL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` (App Password Gmail), `EJSMS_CLIENT_ID`, `EJSMS_CLIENT_SECRET`, `EJSMS_SENDER` (`SMARTCABB`), `EJSMS_WEBHOOK_SECRET`, `META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_APP_SECRET`, `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Optionnels : `EJSMS_SCOPE`, `EJSMS_TOKEN_URL`, `EJSMS_API_BASE`, `EJSMS_CALLBACK_URL`, `META_WHATSAPP_TEMPLATE_NAME` (`smartcabb_otp`), `META_WHATSAPP_TEMPLATE_LANG` (`fr`), `META_WHATSAPP_TEMPLATE_HAS_BUTTON` (`true`), `META_WHATSAPP_API_VERSION` (`v27.0`), `META_WHATSAPP_API_BASE`, `OTP_WHATSAPP_PROVIDER` (`auto`|`meta`|`ejsms`|`disabled`).
- Les anciens secrets `AFRICAS_TALKING_*` (SMS/WhatsApp) ne sont plus utilisés : EJ SMS (EJSARL) est l'unique fournisseur SMS et le fallback SMS OTP ; Meta WhatsApp Cloud API est prioritaire pour les OTP WhatsApp.
- Détail des intégrations : `docs/EJSMS_INTEGRATION.md` et `docs/META_WHATSAPP_OTP.md`.