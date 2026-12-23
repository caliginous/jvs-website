/** @jest-environment node */
import { NextRequest } from 'next/server';

const mockRevalidateTag = jest.fn();
const mockRevalidatePath = jest.fn();

jest.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

import { POST } from '@/app/api/revalidate-events/route';

function makeRequest(body: Record<string, unknown>, secret = 'test-secret') {
  return new NextRequest('https://www.jvs.org.uk/api/revalidate-events', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify(body),
  });
}

describe('R1-03 /api/revalidate-events outcomes', () => {
  const origSecret = process.env.REVALIDATION_SECRET;

  beforeEach(() => {
    process.env.REVALIDATION_SECRET = 'test-secret';
    mockRevalidateTag.mockReset();
    mockRevalidatePath.mockReset();
  });

  afterAll(() => {
    process.env.REVALIDATION_SECRET = origSecret;
  });

  it('returns 200 and revalidated=true when tag and all paths succeed', async () => {
    const res = await POST(makeRequest({ action: 'event_updated', eventId: 12, slug: 'dinner' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.revalidated).toBe(true);
    expect(mockRevalidateTag).toHaveBeenCalledWith('tessera-events');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events/12');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events/dinner');
  });

  it('attempts all paths and returns 503 partial failure when tag invalidation throws', async () => {
    mockRevalidateTag.mockImplementationOnce(() => {
      throw new Error('tag boom');
    });

    const res = await POST(makeRequest({ action: 'event_updated', eventId: 12 }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.revalidated).toBe(false);
    expect(data.partial).toBe(true);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events/12');
  });

  it('attempts remaining paths and returns 503 partial failure when one path throws', async () => {
    mockRevalidatePath.mockImplementation((path: string) => {
      if (path === '/events') throw new Error('path boom');
    });

    const res = await POST(makeRequest({ action: 'event_updated', slug: 'dinner' }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.revalidated).toBe(false);
    expect(data.partial).toBe(true);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/events/dinner');
  });

  it('returns 503 with partial=false when every invalidation throws', async () => {
    mockRevalidateTag.mockImplementation(() => {
      throw new Error('tag down');
    });
    mockRevalidatePath.mockImplementation(() => {
      throw new Error('path down');
    });

    const res = await POST(makeRequest({ action: 'event_deleted' }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.revalidated).toBe(false);
    expect(data.partial).toBe(false);
  });
});
