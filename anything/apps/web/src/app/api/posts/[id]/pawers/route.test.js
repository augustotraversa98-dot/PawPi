import { describe, it, expect, vi, beforeEach } from 'vitest';

// Who pawed a post (long press on "patitas"). Session + DB mocked at the module boundary.
import { GET } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const req = () => new Request('http://localhost/api/posts/5/pawers');
const ctx = { params: { id: '5' } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/posts/[id]/pawers', () => {
  it('needs a signed-in user', async () => {
    auth.mockResolvedValue(null);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(401);
  });

  it('404s a missing or hidden post', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(404);
  });

  it('returns each pawer with their pet identity, or the person when they have no pet', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 5 }]);
    sql.mockResolvedValueOnce([
      { user_id: 7, username: 'Ana', pet_id: 1, pet_handle: 'rex', pet_name: 'Rex', pet_avatar_url: 'https://f/rex.png' },
      { user_id: 8, username: 'Leo', pet_id: null, pet_handle: null, pet_name: null, pet_avatar_url: null },
    ]);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    const { pawers } = await res.json();
    expect(pawers).toHaveLength(2);
    expect(pawers[0]).toMatchObject({ pet_handle: 'rex', pet_name: 'Rex' });
    expect(pawers[1]).toMatchObject({ username: 'Leo', pet_id: null });
  });

  it('500s with a generic message when the query fails', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockRejectedValueOnce(new Error('boom'));
    const res = await GET(req(), ctx);
    expect(res.status).toBe(500);
  });
});
