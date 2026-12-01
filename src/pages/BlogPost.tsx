import { Link, useParams } from 'react-router-dom';
import { useI18n } from '@/i18n/LanguageProvider';
import Button from '@/components/Button';
import { ArrowLeftIcon, ArrowRightIcon, WhatsAppIcon } from '@/components/Icons';
import { findPost, localize, formatDate } from '@/blog/posts';
import { usePageMeta } from '@/utils/usePageMeta';
import NotFound from './NotFound';
import './Blog.css';

export default function BlogPost() {
  const { slug = '' } = useParams();
  const post = findPost(slug);
  if (!post) return <NotFound />;
  return <Article slug={slug} />;
}

function Article({ slug }: { slug: string }) {
  const { lang, dir, c } = useI18n();
  const { blogMeta, blogUi } = c.blog;
  const { ctaLabels, contact } = c.site;
  const post = localize(findPost(slug)!, lang);
  const BackIcon = dir === 'rtl' ? ArrowRightIcon : ArrowLeftIcon;

  usePageMeta(post.title + blogMeta.titleSuffix, post.description, `/blog/${post.slug}`);

  return (
    <article className="post">
      <div className="container post__inner">
        <Link to="/blog/" className="post__back">
          <BackIcon size={18} />
          {blogUi.back}
        </Link>

        <header className="post__head" lang={post.lang} dir={post.lang === 'ar' ? 'rtl' : 'ltr'}>
          {post.draft && <span className="blog-badge blog-badge--inline">{blogUi.draft}</span>}
          <time className="post__date" dateTime={post.date.toISOString()}>
            {formatDate(post.date, lang)}
          </time>
          <h1 className="post__title">{post.title}</h1>
          {post.description && <p className="post__lead">{post.description}</p>}
        </header>

        {lang !== post.lang && <p className="post__note">{blogUi.onlyArabic}</p>}

        {post.cover && (
          <figure className="post__cover">
            <img src={post.cover} alt={post.coverAlt} />
          </figure>
        )}

        <div
          className="post__body prose"
          lang={post.lang}
          dir={post.lang === 'ar' ? 'rtl' : 'ltr'}
          dangerouslySetInnerHTML={{ __html: post.html }}
        />

        <aside className="post-cta">
          <h2 className="post-cta__title">{blogUi.ctaTitle}</h2>
          <p className="post-cta__body">{blogUi.ctaBody}</p>
          <div className="post-cta__actions">
            <Button to="/contact" variant="white" size="lg">
              {ctaLabels.bookInspection}
            </Button>
            <Button
              href={contact.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              variant="outline"
              size="lg"
              icon={<WhatsAppIcon size={20} />}
            >
              {ctaLabels.whatsapp}
            </Button>
          </div>
        </aside>
      </div>
    </article>
  );
}
