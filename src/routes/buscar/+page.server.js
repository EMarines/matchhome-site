const CANONICAL_ZONES = [
	'Norte',
	'Noroeste',
	'Noreste',
	'Centronorte',
	'Centrosur',
	'Suroeste',
	'Sureste',
	'Sur'
];

const CANONICAL_PROPERTY_TYPES = [
	'Casa',
	'Departamento',
	'Terreno',
	'Local Comercial',
	'Bodega',
	'Oficina'
];

function normalizeZoneList(raw) {
	const arr = Array.isArray(raw)
		? raw
		: typeof raw === 'string' && raw.trim()
			? raw.split(',')
			: [];
	const byLower = new Map(CANONICAL_ZONES.map((z) => [z.toLowerCase(), z]));
	const out = [];
	for (const item of arr) {
		const norm = String(item || '')
			.trim()
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '');
		const match = byLower.get(norm);
		if (match && !out.includes(match)) out.push(match);
	}
	return out;
}

function normalizePropertyType(raw) {
	const clean = String(raw || '').trim();
	if (!clean) return { value: 'Casa', hasValue: false };
	const lower = clean.toLowerCase();
	const found = CANONICAL_PROPERTY_TYPES.find((t) => t.toLowerCase() === lower);
	return { value: found || clean, hasValue: true };
}

function formatDisplayPhone(raw) {
	const digits = String(raw ?? '').replace(/\D/g, '');
	const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
	if (last10.length === 10) {
		return `${last10.slice(0, 3)} ${last10.slice(3, 6)} ${last10.slice(6)}`;
	}
	return last10;
}

export async function load({ url, locals }) {
	const contactId = String(url.searchParams.get('c') || '').trim();
	if (!contactId || !locals?.db) {
		return { contactId, prefill: null };
	}

	try {
		const snap = await locals.db.collection('contacts').doc(contactId).get();
		if (!snap.exists) {
			return { contactId, prefill: null };
		}

		const c = snap.data() || {};
		const rawOp = String(c.selecTO || c.typeOperation || '').trim().toLowerCase();
		const hasOperation = Boolean(rawOp);
		const operation = rawOp.includes('rent') || rawOp.includes('arrend') ? 'rental' : 'sale';

		const rawFirst = String(c.name || c.nombre || '').trim();
		const rawLast = String(c.lastname || c.apellido || '').trim();
		const fullName = [rawFirst, rawLast].filter(Boolean).join(' ').trim();
		const firstName = rawFirst.split(/\s+/)[0] || '';
		const phone = formatDisplayPhone(c.telephon || c.telefono || c.phone || c.whatsapp || '');
		const email = String(c.email || '').trim();
		const propTypeObj = normalizePropertyType(c.selecTP);
		const budget = Number(c.budget || 0) > 0 ? String(Number(c.budget)) : '';
		const bedrooms = Number(c.numBeds || 0) > 0 ? String(Math.min(4, Number(c.numBeds))) : '';
		const bathrooms = Number(c.numBaths || 0) > 0 ? String(Math.min(3, Number(c.numBaths))) : '';
		const parking = Number(c.numParks || 0) > 0 ? String(Math.min(3, Number(c.numParks))) : '';
		const zones = normalizeZoneList(c.locaProperty);
		const amenities = Array.isArray(c.tagsProperty)
			? c.tagsProperty.map((a) => String(a || '').trim()).filter(Boolean)
			: [];

		return {
			contactId,
			prefill: {
				firstName,
				fullName,
				phone,
				email,
				operation,
				propertyType: propTypeObj.value,
				budget,
				bedrooms,
				bathrooms,
				parking,
				zones,
				amenities,
				flags: {
					name: Boolean(fullName),
					phone: Boolean(phone),
					email: Boolean(email),
					operation: hasOperation,
					propertyType: propTypeObj.hasValue,
					budget: Boolean(budget),
					bedrooms: Boolean(bedrooms),
					bathrooms: Boolean(bathrooms),
					parking: Boolean(parking),
					zones: zones.length > 0,
					amenities: amenities.length > 0
				}
			}
		};
	} catch (err) {
		console.warn('[MatchHomeSite /buscar load] No se pudo precargar contacto:', err?.message);
		return { contactId, prefill: null };
	}
}
