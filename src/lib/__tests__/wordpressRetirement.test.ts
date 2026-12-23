/** @jest-environment node */
import fs from 'fs';
import path from 'path';
import { normalizeSanityArticle } from '@/lib/articles/dedupe';
import { normalizeSanityRecipe } from '@/lib/recipes/dedupe';

describe('Permanent WordPress runtime retirement', () => {
  it('removes obsolete WordPress runtime clients, GraphQL proxy, and backup files', () => {
    const retiredPaths = [
      'src/app/api/graphql/route.ts',
      'src/app/api/graphql/route.ts.backup',
      'src/app/articles/page.tsx.backup',
      'src/app/articles/[slug]/page.tsx.backup',
      'src/lib/wpClient.ts',
      'src/lib/queries.ts',
      'src/lib/api.ts',
      'src/lib/__tests__/wpClient.test.ts',
    ];
    for (const rel of retiredPaths) {
      expect(fs.existsSync(path.join(process.cwd(), rel))).toBe(false);
    }
  });

  it('removes retired Apollo and website-only Stripe direct dependencies from package.json', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    const removed = [
      '@apollo/client',
      '@apollo/server',
      'graphql',
      'graphql-ws',
      '@stripe/react-stripe-js',
      '@stripe/stripe-js',
      'stripe',
    ];
    for (const name of removed) {
      expect(pkg.dependencies?.[name]).toBeUndefined();
    }
  });

  it('reports source=sanity for normalized articles and recipes while retaining wpRef', () => {
    const article = normalizeSanityArticle({
      _id: 'a1',
      title: 'Test Article',
      slug: { current: 'test-article' },
      content: [],
      publishedAt: '2026-12-01T12:00:00Z',
      status: 'published',
      wpRef: 'wp-123',
      _createdAt: '2026-12-01T12:00:00Z',
      _updatedAt: '2026-12-01T12:00:00Z',
    });
    expect(article.source).toBe('sanity');

    const recipe = normalizeSanityRecipe({
      _id: 'r1',
      title: 'Test Recipe',
      slug: { current: 'test-recipe' },
      content: [],
      ingredients: ['1 cup oats'],
      instructions: ['Mix'],
      publishedAt: '2026-12-01T12:00:00Z',
      wpRef: 'wp-456',
      _createdAt: '2026-12-01T12:00:00Z',
      _updatedAt: '2026-12-01T12:00:00Z',
    } as never);
    expect(recipe.source).toBe('sanity');
    expect(recipe.wpRef).toBe('wp-456');
  });
});
