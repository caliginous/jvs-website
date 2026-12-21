import React from 'react';
import { render, screen } from '@testing-library/react';
import { normalizeSanityArticle } from '@/lib/articles/dedupe';
import ArticlesClient from '@/app/articles/ArticlesClient';

jest.mock('next/image', () => (props: any) => <img {...props} alt={props.alt || ''} />);
jest.mock('next/link', () => ({ href, children, ...rest }: any) => (
  <a href={href} {...rest}>
    {children}
  </a>
));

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

    render(
      <ArticlesClient
        initialArticles={[shortArticle, longArticle, unknownArticle] as any}
      />,
    );

    expect(screen.getByText('1 MIN')).toBeInTheDocument();
    expect(screen.getByText('7 MIN')).toBeInTheDocument();
    expect(screen.getAllByText(/^\d+ MIN$/)).toHaveLength(2);
  });
});
