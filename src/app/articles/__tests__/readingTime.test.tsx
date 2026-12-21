import React from 'react';
import { render, screen } from '@testing-library/react';
import { normalizeSanityArticle } from '@/lib/articles/dedupe';
import ArticlesClient from '@/app/articles/ArticlesClient';
import type { Post } from '@/lib/types';

jest.mock('next/image', () => {
  function MockImage({ alt, src }: { alt?: string; src: string }) {
    return <span role="img" aria-label={alt || ''} data-src={src} />;
  }
  return MockImage;
});

jest.mock('next/link', () => {
  function MockLink({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }
  return MockLink;
});

describe('R1-06 article card reading time', () => {
  it('computes distinct reading times from lightweight wordCount metadata without content', () => {
    const shortArticle = normalizeSanityArticle({
      _id: 'short',
      title: 'Short Article',
      slug: { current: 'short-article' },
      excerpt: 'Brief note',
      content: [],
      wordCount: 180,
      publishedAt: '2026-12-01T12:00:00Z',
      status: 'published',
      _createdAt: '2026-12-01T12:00:00Z',
      _updatedAt: '2026-12-01T12:00:00Z',
    });

    const longArticle = normalizeSanityArticle({
      _id: 'long',
      title: 'Long Article',
      slug: { current: 'long-article' },
      excerpt: 'Deep dive',
      content: [],
      wordCount: 1400,
      publishedAt: '2026-12-02T12:00:00Z',
      status: 'published',
      _createdAt: '2026-12-02T12:00:00Z',
      _updatedAt: '2026-12-02T12:00:00Z',
    });

    const unknownArticle = normalizeSanityArticle({
      _id: 'unknown',
      title: 'Unknown Length',
      slug: { current: 'unknown-length' },
      excerpt: 'No word count',
      content: [],
      publishedAt: '2026-12-03T12:00:00Z',
      status: 'published',
      _createdAt: '2026-12-03T12:00:00Z',
      _updatedAt: '2026-12-03T12:00:00Z',
    });

    expect(shortArticle.readingTimeMinutes).toBe(1);
    expect(longArticle.readingTimeMinutes).toBe(7);
    expect(unknownArticle.readingTimeMinutes).toBeUndefined();

    const posts: Post[] = [shortArticle, longArticle, unknownArticle];
    render(<ArticlesClient initialArticles={posts} />);

    expect(screen.getByText('1 MIN')).toBeInTheDocument();
    expect(screen.getByText('7 MIN')).toBeInTheDocument();
    expect(screen.getAllByText(/^\d+ MIN$/)).toHaveLength(2);
  });
});
