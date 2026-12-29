import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';

const BOT_UA_RE =
	/whatsapp|facebookexternalhit|facebot|twitterbot|slackbot|telegrambot|googlebot|bingbot|crawler|spider|preview/i;

export async function POST({ request }) {
	const ua = request.headers.get('user-agent') || '';
	if (BOT_UA_RE.test(ua)) {
		return json({ ok: true, skipped: 'bot_ua' });
	}

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
	}

	const contactId = String(body?.contactId || '').trim();
	const propertyId = String(body?.propertyId || '').trim();
	if (!contactId || contactId.length > 128 || !propertyId || propertyId.length > 128) {
		return json({ ok: true, skipped: 'invalid_ids' });
	}

	const secret = (env.BEHAVIORAL_ALERTS_SECRET || '').trim();
	if (!secret) {
		return json({ ok: true, skipped: 'not_configured' });
	}

	const baseUrl = (env.ATAIR_API_BASE_URL || 'https://atair.vercel.app').replace(/\/+$/, '');
	try {
		await fetch(`${baseUrl}/api/behavioral/proposal-view`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-behavioral-secret': secret
			},
			body: JSON.stringify({ contactId, propertyId }),
			signal: AbortSignal.timeout(4000)
		});
	} catch {
		// Fire-and-forget: nunca afectar la experiencia del visitante en MatchHomeSite
	}

	return json({ ok: true });
}
