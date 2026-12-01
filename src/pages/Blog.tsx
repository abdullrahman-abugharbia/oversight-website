import { Link } from 'react-router-dom';
import { useI18n } from '@/i18n/LanguageProvider';
import { HeadingSwoosh, ArrowLeftIcon, ArrowRightIcon } from '@/components/Icons';
import { posts, localize, formatDate } from '@/blog/posts';
import { usePageMeta } from '@/utils/usePageMeta';
import './Blog.css';

export default function Blog() {
  const { lang, dir, c } = useI18n();
  const { blogHero, blogMeta, blogUi } = c.blog;
  const ForwardIcon = dir === 'rtl' ? ArrowLeftIcon : ArrowRightIcon;

  usePageMeta(blogMeta.title, blogMeta.description, '/blog/');

  const items = posts.map((p) => localize(p, lang));

  return (
    <>
      <section className="page-hero page-hero--compact">
        <span className="page-hero__glow page-hero__glow--a" aria-hidden />
        <span className="page-hero__glow page-hero__glow--b" aria-hidden />
        <div className="container page-hero__inner">
          <h1 className="page-hero__title">
            <span>{blogHero.title}</span>
            <HeadingSwoosh className="page-hero__swoosh" />
          </h1>
          <p className="page-hero__body">{blogHero.body}</p>
        </div>
      </section>

      <section className="section blog-list-section">
        <div className="container container--narrow">
          {items.length === 0 ? (
            <p className="blog-empty">{blogUi.empty}</p>
          ) : (
            <ul className="blog-grid">
              {items.map((post) => (
                <li key={post.slug} className="blog-card">
                  <Link to={`/blog/${post.slug}`} className="blog-card__link">
                    <div className="blog-card__media">
                      {post.cover ? (
                        <img src={post.cover} alt={post.coverAlt} loading="lazy" />
                      ) : (
                        <span className="blog-card__placeholder" aria-hidden>
                          <HeadingSwoosh />
                        </span>
                      )}
                      {post.draft && <span className="blog-badge">{blogUi.draft}</span>}
                    </div>
                    <div className="blog-card__body">
                      <time className="blog-card__date" dateTime={post.date.toISOString()}>
                        {formatDate(post.date, lang)}
                      </time>
                      <h2 className="blog-card__title" lang={post.lang}>
                        {post.title}
                      </h2>
                      {post.description && (
                        <p className="blog-card__desc" lang={post.lang}>
                          {post.description}
                        </p>
                      )}
                      <span className="blog-card__more">
                        {blogUi.readMore}
                        <ForwardIcon size={18} />
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
