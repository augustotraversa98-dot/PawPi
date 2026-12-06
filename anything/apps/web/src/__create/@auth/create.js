import { getToken } from '@auth/core/jwt';
import { getContext } from 'hono/context-storage';
import { isValidAuthUserId } from '../../app/api/utils/authUserId.js';
import { bearerFirstRequest } from '../../app/api/utils/bearerFirst.js';

export default function CreateAuth() {
	const auth = async () => {
		const c = getContext();
		// See src/app/api/auth/token/route.js — same forwarded-proto fix. This one
		// was worse: AUTH_URL unset made secureCookie always false, so this shim
		// (used by every server-side auth() check) never found the real session
		// cookie on the live https deploy.
		// A Bearer token wins over a leftover session cookie (see bearerFirst.js).
		const token = await getToken({
			req: bearerFirstRequest(c.req.raw),
			secret: process.env.AUTH_SECRET,
			secureCookie:
				process.env.AUTH_URL?.startsWith('https') || c.req.header('x-forwarded-proto') === 'https',
		});
		// Ghost session (non-integer/UUID sub): treat as signed-out so every route 401s instead of
		// casting the sub to an integer and 500ing. Checked before any DB query.
		if (token && isValidAuthUserId(token.sub)) {
			return {
				user: {
					id: token.sub,
					email: token.email,
					name: token.name,
					image: token.picture,
				},
				expires: token.exp.toString(),
			};
		}
	};
	return {
		auth,
	};
}
