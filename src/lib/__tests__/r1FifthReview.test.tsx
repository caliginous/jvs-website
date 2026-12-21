import React from 'react';
import { render, screen } from '@testing-library/react';
import type { TesseraEvent } from '@/lib/types';

const mockRedirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
}));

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

jest.mock('@/components/Navbar', () => {
  function MockNavbar() {
    return <nav data-testid="navbar" />;
  }
  return MockNavbar;
});

jest.mock('@/components/Footer', () => {
  function MockFooter() {
    return <footer data-testid="footer" />;
  }
  return MockFooter;
});

jest.mock('@/components/QuickNav', () => {
  function MockQuickNav() {
    return null;
  }
  return MockQuickNav;
});

jest.mock('@/lib/sanitizeHtml', () => ({
  sanitizeHtml: (html: string) => html,
}));

jest.mock('@/lib/articles/clients/sanity', () => ({
  getSanityArticlesCached: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/recipes/clients/sanity', () => ({
  getSanityRecipes: jest.fn().mockResolvedValue([]),
}));

jest.mock('@sanity/client', () => ({
  createClient: jest.fn(() => ({
    fetch: jest.fn().mockResolvedValue(null),
  })),
}));

import HomePage from '@/app/page';
import EventsPage from '@/app/events/page';
import EventPage from '@/app/events/[slug]/page';
import TicketPage from '@/app/events/[slug]/tickets/page';
import { TESSERA_PUBLIC_ORIGIN } from '@/lib/tessera-api';

function makeEvent(overrides: Partial<TesseraEvent>): TesseraEvent {
  return {
    id: 1,
    title: 'Sample Event',
    description: '<p>Event description</p>',
    slug: 'sample-event',
    url: `${TESSERA_PUBLIC_ORIGIN}/events/sample-event`,
    nextDate: '2030-01-10T19:00:00.000Z',
    minPrice: 15,
    coverImage: null,
    venue: { name: 'JVS House' },
    ticketAvailability: {
      total: 50,
      available: 40,
      sold: 10,
      percentageRemaining: 80,
      hasGlobalLimit: true,
    },
    categories: [
      {
        id: 1,
        name: 'Adult',
        price: 15,
        color: '#000',
        maxAmount: 50,
        sold: 10,
        available: 40,
        isAvailable: true,
      },
    ],
    hasAvailableTickets: true,
    isSoldOut: false,
    dates: [{ id: 101, date: '2030-01-10T19:00:00.000Z' }],
    ...overrides,
  };
}

function mockFeed(events: TesseraEvent[]) {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => events,
  });
  global.fetch = fetchMock as typeof fetch;
  return fetchMock;
}

describe('R1-19 event card numeric slug collisions on rendered pages', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
    mockNotFound.mockClear();
    jest.useRealTimers();
  });

  it('1. EventsPage prevents available slugless colliding Event B (id 66) from linking to Event A (/events/66)', async () => {
    const eventA = makeEvent({
      id: 55,
      title: 'Event A Numeric Slug 66',
      slug: '66',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2030-01-10T19:00:00.000Z',
      dates: [{ id: 551, date: '2030-01-10T19:00:00.000Z' }],
    });
    const eventB = makeEvent({
      id: 66,
      title: 'Event B Slugless 66',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2030-01-12T19:00:00.000Z',
      dates: [{ id: 661, date: '2030-01-12T19:00:00.000Z' }],
    });
    const fetchMock = mockFeed([eventA, eventB]);

    render(await EventsPage());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const cardALink = screen
      .getByRole('heading', { name: 'Event A Numeric Slug 66' })
      .closest('div')!
      .querySelector('a')!;
    const cardBLink = screen
      .getByRole('heading', { name: 'Event B Slugless 66' })
      .closest('div')!
      .querySelector('a')!;

    expect(cardALink).toHaveAttribute('href', `${TESSERA_PUBLIC_ORIGIN}/events/66`);
    expect(cardBLink).toHaveAttribute('href', '/events/66?kind=event');
    expect(cardBLink).toHaveTextContent(/view details/i);
  });

  it('2. HomePage prevents available slugless colliding Event B (id 66) from linking to Event A (/events/66)', async () => {
    const eventA = makeEvent({
      id: 55,
      title: 'Event A Numeric Slug 66',
      slug: '66',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2030-01-10T19:00:00.000Z',
      dates: [{ id: 551, date: '2030-01-10T19:00:00.000Z' }],
    });
    const eventB = makeEvent({
      id: 66,
      title: 'Event B Slugless 66',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2030-01-12T19:00:00.000Z',
      dates: [{ id: 661, date: '2030-01-12T19:00:00.000Z' }],
    });
    const fetchMock = mockFeed([eventA, eventB]);

    render(await HomePage());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const cardALink = screen
      .getByRole('heading', { name: 'Event A Numeric Slug 66' })
      .closest('div')!
      .querySelector('a')!;
    const cardBLink = screen
      .getByRole('heading', { name: 'Event B Slugless 66' })
      .closest('div')!
      .querySelector('a')!;

    expect(cardALink).toHaveAttribute('href', `${TESSERA_PUBLIC_ORIGIN}/events/66`);
    expect(cardBLink).toHaveAttribute('href', '/events/66?kind=event');
  });

  it('3. HomePage still detects collision when numeric slug owner is excluded by filtering or 3-event slice', async () => {
    const eventB = makeEvent({
      id: 66,
      title: 'Event B Slugless 66',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2030-01-05T19:00:00.000Z',
      dates: [{ id: 661, date: '2030-01-05T19:00:00.000Z' }],
    });
    const filler1 = makeEvent({
      id: 2,
      title: 'Filler 1',
      slug: 'filler-1',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/filler-1`,
      nextDate: '2030-01-06T19:00:00.000Z',
      dates: [{ id: 201, date: '2030-01-06T19:00:00.000Z' }],
    });
    const filler2 = makeEvent({
      id: 3,
      title: 'Filler 2',
      slug: 'filler-2',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/filler-2`,
      nextDate: '2030-01-07T19:00:00.000Z',
      dates: [{ id: 301, date: '2030-01-07T19:00:00.000Z' }],
    });
    // Numeric slug owner is past (excluded by upcoming filter) AND past index 3
    const excludedOwner = makeEvent({
      id: 55,
      title: 'Past Numeric Slug 66',
      slug: '66',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      nextDate: '2025-01-01T19:00:00.000Z',
      dates: [{ id: 551, date: '2025-01-01T19:00:00.000Z' }],
    });
    mockFeed([eventB, filler1, filler2, excludedOwner]);

    render(await HomePage());
    const cardBLink = screen
      .getByRole('heading', { name: 'Event B Slugless 66' })
      .closest('div')!
      .querySelector('a')!;

    expect(cardBLink).toHaveAttribute('href', '/events/66?kind=event');
    expect(cardBLink).not.toHaveAttribute('href', `${TESSERA_PUBLIC_ORIGIN}/events/66`);
  });

  it('4. sold-out slugless colliding event does NOT advertise waitlist on EventsPage card', async () => {
    const eventA = makeEvent({
      id: 55,
      title: 'Event A Numeric Slug 66',
      slug: '66',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
    });
    const eventBSoldOut = makeEvent({
      id: 66,
      title: 'Event B Sold Out Slugless',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
      isSoldOut: true,
      hasAvailableTickets: false,
      dates: [{ id: 661, date: '2030-01-12T19:00:00.000Z' }],
      nextDate: '2030-01-12T19:00:00.000Z',
    });
    mockFeed([eventA, eventBSoldOut]);

    render(await EventsPage());
    const cardBLink = screen
      .getByRole('heading', { name: 'Event B Sold Out Slugless' })
      .closest('div')!
      .querySelector('a')!;

    expect(cardBLink).toHaveAttribute('href', '/events/66?kind=event');
    expect(cardBLink).toHaveTextContent(/view details/i);
    expect(cardBLink).not.toHaveTextContent(/waitlist/i);
  });

  it('5. preserves explicit verified /e/<id> destination on colliding slugless event', async () => {
    const eventA = makeEvent({
      id: 55,
      title: 'Event A Numeric Slug 66',
      slug: '66',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
    });
    const eventBWithParentUrl = makeEvent({
      id: 66,
      title: 'Event B Explicit Parent URL',
      slug: null,
      url: `${TESSERA_PUBLIC_ORIGIN}/e/66?utm_source=feed`,
      dates: [{ id: 661, date: '2030-01-12T19:00:00.000Z' }],
      nextDate: '2030-01-12T19:00:00.000Z',
    });
    mockFeed([eventA, eventBWithParentUrl]);

    render(await EventsPage());
    const cardBLink = screen
      .getByRole('heading', { name: 'Event B Explicit Parent URL' })
      .closest('div')!
      .querySelector('a')!;

    expect(cardBLink).toHaveAttribute('href', `${TESSERA_PUBLIC_ORIGIN}/e/66?utm_source=feed`);
    expect(cardBLink).toHaveTextContent(/get tickets/i);
  });

  it('6. ordinary non-colliding event retains its functioning Tessera event URL', async () => {
    const ordinary = makeEvent({
      id: 77,
      title: 'Ordinary Dinner',
      slug: 'ordinary-dinner',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/ordinary-dinner?ref=jvs`,
      dates: [{ id: 771, date: '2030-02-01T19:00:00.000Z' }],
      nextDate: '2030-02-01T19:00:00.000Z',
    });
    mockFeed([ordinary]);

    render(await EventsPage());
    const link = screen
      .getByRole('heading', { name: 'Ordinary Dinner' })
      .closest('div')!
      .querySelector('a')!;

    expect(link).toHaveAttribute('href', `${TESSERA_PUBLIC_ORIGIN}/events/ordinary-dinner?ref=jvs`);
    expect(link).toHaveTextContent(/get tickets/i);
  });
});

describe('R1-20 occurrence chooser uses shared booking target logic', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
    mockNotFound.mockClear();
    jest.useRealTimers();
  });

  it('missing nextDate: routes earliest occurrence 555 to Tessera event page and later 556 to /booking/556', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        slug: 'dinner',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner?utm_source=feed`,
        nextDate: null,
        dates: [
          { id: 555, title: 'Early Session', date: '2030-01-10T19:00:00.000Z' },
          { id: 556, title: 'Late Session', date: '2030-01-24T19:00:00.000Z' },
        ],
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));
    expect(screen.getByRole('link', { name: /Early Session/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner?utm_source=feed`,
    );
    expect(screen.getByRole('link', { name: /Late Session/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );
  });

  it('unmatched nextDate (25 Jan): routes earliest 555 to Tessera event page and later 556 to /booking/556', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        slug: 'dinner',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
        nextDate: '2030-01-25T19:00:00.000Z',
        dates: [
          { id: 555, title: 'Early Session', date: '2030-01-10T19:00:00.000Z' },
          { id: 556, title: 'Late Session', date: '2030-01-24T19:00:00.000Z' },
        ],
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));
    expect(screen.getByRole('link', { name: /Early Session/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
    expect(screen.getByRole('link', { name: /Late Session/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/556`,
    );
  });

  it('duplicate earliest timestamps still route each session to its exact /booking/<id>', async () => {
    mockFeed([
      makeEvent({
        id: 88,
        slug: 'gala',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/gala`,
        nextDate: '2030-03-10T19:00:00.000Z',
        dates: [
          { id: 901, title: 'Main Hall', date: '2030-03-10T19:00:00.000Z' },
          { id: 902, title: 'Garden Room', date: '2030-03-10T19:00:00.000Z' },
        ],
      }),
    ]);

    render(await EventPage({ params: Promise.resolve({ slug: 'gala' }) }));
    expect(screen.getByRole('link', { name: /Main Hall/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/901`,
    );
    expect(screen.getByRole('link', { name: /Garden Room/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/902`,
    );
  });

  it('numeric slug collision in chooser never links colliding earliest occurrence to Event A or itself', async () => {
    mockFeed([
      makeEvent({
        id: 55,
        title: 'Event A Numeric Slug 66',
        slug: '66',
        url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
        dates: [{ id: 551, date: '2030-01-10T19:00:00.000Z' }],
      }),
      makeEvent({
        id: 66,
        title: 'Event B Slugless Multi Date',
        slug: null,
        url: `${TESSERA_PUBLIC_ORIGIN}/events/66`,
        nextDate: null,
        dates: [
          { id: 661, title: 'Early Colliding', date: '2030-01-12T19:00:00.000Z' },
          { id: 662, title: 'Later Session', date: '2030-01-20T19:00:00.000Z' },
        ],
      }),
    ]);

    render(
      await EventPage({
        params: Promise.resolve({ slug: '66' }),
        searchParams: Promise.resolve({ kind: 'event' }),
      }),
    );

    expect(screen.queryByRole('link', { name: /Early Colliding/i })).not.toBeInTheDocument();
    expect(screen.getByText('Early Colliding')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Later Session/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/booking/662`,
    );
  });
});

describe('R1-21 waitlist must match Tessera selected earliest occurrence', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    mockRedirect.mockClear();
    mockNotFound.mockClear();
    jest.useRealTimers();
  });

  it('does NOT offer Join waitlist on /events/dinner?date=556, card, or ticket redirect when 555 is earlier upcoming', async () => {
    const dinner = makeEvent({
      id: 55,
      title: 'Sold Out Later NextDate Dinner',
      slug: 'dinner',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
      nextDate: '2030-01-24T19:00:00.000Z',
      isSoldOut: true,
      hasAvailableTickets: false,
      dates: [
        { id: 555, title: 'Session 1', date: '2030-01-10T19:00:00.000Z' },
        { id: 556, title: 'Session 2', date: '2030-01-24T19:00:00.000Z' },
      ],
    });
    mockFeed([dinner]);

    // 1. Events listing card must NOT advertise waitlist for session 556 via /events/dinner (which opens 555)
    const listing = render(await EventsPage());
    const cardLink = screen
      .getByRole('heading', { name: 'Sold Out Later NextDate Dinner' })
      .closest('div')!
      .querySelector('a')!;
    expect(cardLink).not.toHaveTextContent(/waitlist/i);
    listing.unmount();

    // 2. Event page for ?date=556 must NOT offer Join waitlist linking to /events/dinner
    const detail = render(
      await EventPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: '556' }),
      }),
    );
    expect(screen.queryByRole('link', { name: /join waitlist/i })).not.toBeInTheDocument();
    detail.unmount();

    // 3. Ticket redirect for ?date=556 preserves ?date=556 instead of dropping to /events/dinner
    await expect(
      TicketPage({
        params: Promise.resolve({ slug: 'dinner' }),
        searchParams: Promise.resolve({ date: '556' }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT:/events/dinner?date=556');
  });

  it('still offers Join waitlist for legitimate sold-out earliest upcoming occurrence', async () => {
    const dinner = makeEvent({
      id: 55,
      title: 'Sold Out Earliest Dinner',
      slug: 'dinner',
      url: `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
      nextDate: '2030-01-10T19:00:00.000Z',
      isSoldOut: true,
      hasAvailableTickets: false,
      dates: [
        { id: 555, title: 'Session 1', date: '2030-01-10T19:00:00.000Z' },
        { id: 556, title: 'Session 2', date: '2030-01-24T19:00:00.000Z' },
      ],
    });
    mockFeed([dinner]);

    const listing = render(await EventsPage());
    const cardLink = screen
      .getByRole('heading', { name: 'Sold Out Earliest Dinner' })
      .closest('div')!
      .querySelector('a')!;
    expect(cardLink).toHaveTextContent(/waitlist/i);
    expect(cardLink).toHaveAttribute('href', '/events/dinner');
    listing.unmount();

    const detail = render(await EventPage({ params: Promise.resolve({ slug: 'dinner' }) }));
    expect(screen.getByRole('link', { name: /join waitlist/i })).toHaveAttribute(
      'href',
      `${TESSERA_PUBLIC_ORIGIN}/events/dinner`,
    );
    detail.unmount();
  });
});
