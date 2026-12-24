import { useLanguage } from '../contexts/LanguageContext';
import { isNewYear2027Active } from '../lib/new-year-2027';

/**
 * Message de vœux 2027 discret, affiché directement dans le hero des pages
 * vitrine (en complément de la modale affichée une fois par navigateur).
 */
export function NewYearInlineBanner2027() {
  const { language } = useLanguage();
  if (!isNewYear2027Active()) return null;

  const fr = language === 'fr';

  return (
    <div
      role="note"
      aria-label={fr ? 'Message de bonne année 2027' : 'Happy New Year 2027 message'}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: 6,
        width: 'fit-content',
        maxWidth: 'min(92vw, 660px)',
        margin: '0 auto 18px',
        padding: '10px 18px',
        borderRadius: 999,
        border: '1px solid rgba(245, 196, 81, 0.55)',
        background: 'linear-gradient(90deg, rgba(245,196,81,0.18) 0%, rgba(255,255,255,0.08) 50%, rgba(245,196,81,0.18) 100%)',
        color: '#fff',
        fontSize: 'clamp(12px, 1.1vw, 13.5px)',
        fontWeight: 600,
        lineHeight: 1.45,
        textAlign: 'center',
        letterSpacing: '0.01em',
        boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
        WebkitBackdropFilter: 'blur(8px)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <span aria-hidden="true" style={{ color: '#F5C451' }}>✦</span>
      <span>
        <strong style={{ color: '#FFE7A3', fontWeight: 800 }}>
          {fr ? 'Bonne année 2027' : 'Happy New Year 2027'}
        </strong>
        {' — '}
        {fr
          ? 'toute l’équipe SmartCabb vous souhaite santé, réussite et trajets sereins.'
          : 'the entire SmartCabb team wishes you health, success, and smooth rides.'}
      </span>
      <span aria-hidden="true" style={{ color: '#F5C451' }}>✦</span>
    </div>
  );
}
