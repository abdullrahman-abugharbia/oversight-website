import { useContent } from '@/i18n/LanguageProvider';
import { HeadingSwoosh } from '@/components/Icons';
import { usePageMeta } from '@/utils/usePageMeta';
import './Privacy.css';

export default function Privacy() {
  const c = useContent();
  const { privacyMeta, privacyHero, privacySections, privacyContact } = c.privacy;
  const { contact } = c.site;

  usePageMeta(privacyMeta.title, privacyMeta.description, '/privacy-policy');

  return (
    <>
      <section className="page-hero privacy-hero">
        <span className="page-hero__glow page-hero__glow--a" aria-hidden />
        <span className="page-hero__glow page-hero__glow--b" aria-hidden />
        <div className="container page-hero__inner">
          <h1 className="page-hero__title">
            <span>{privacyHero.title}</span>
            <HeadingSwoosh className="page-hero__swoosh" />
          </h1>
          <p className="page-hero__body privacy-hero__body">{privacyHero.body}</p>
          <p className="privacy-hero__updated">
            {privacyHero.updatedLabel} <time>{privacyHero.updated}</time>
          </p>
        </div>
      </section>

      <section className="section privacy">
        <div className="container privacy__inner">
          {privacySections.map((s, i) => (
            <article key={s.title} className="privacy__section">
              <h2 className="privacy__title">
                <span className="privacy__num" aria-hidden>
                  {String(i + 1).padStart(2, '0')}
                </span>
                {s.title}
              </h2>
              {s.body.map((p) => (
                <p key={p} className="privacy__text">
                  {p}
                </p>
              ))}
              {s.items.length > 0 && (
                <ul className="privacy__list">
                  {s.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}

          <aside className="privacy__contact">
            <h2 className="privacy__contact-title">{privacyContact.title}</h2>
            <p className="privacy__text">{privacyContact.body}</p>
            <ul className="privacy__contact-list">
              <li>
                <span>{privacyContact.emailLabel}</span>{' '}
                <a href={`mailto:${contact.email}`}>{contact.email}</a>
              </li>
              <li>
                <span>{privacyContact.phoneLabel}</span>{' '}
                <a href={contact.phoneHref} dir="ltr">
                  {contact.phone}
                </a>
              </li>
              <li>
                <span>{privacyContact.addressLabel}</span> {contact.address}
              </li>
            </ul>
          </aside>
        </div>
      </section>
    </>
  );
}
