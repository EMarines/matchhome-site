import { json } from '@sveltejs/kit';
import {
	escapeHtml,
	getAdminNotificationEmail,
	sendNotificationEmail
} from '$lib/server/sendNotificationEmail';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const VALID_ZONES = [
	'Norte',
	'Noroeste',
	'Noreste',
	'Oeste',
	'Centronorte',
	'Este',
	'Centrosur',
	'Suroeste',
	'Sureste',
	'Sur'
];

function getLast10(raw) {
	const digits = String(raw || '').replace(/\D/g, '');
	if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3);
	if (digits.length === 12 && digits.startsWith('52') && !digits.startsWith('521')) {
		return digits.slice(2);
	}
	return digits.length >= 10 ? digits.slice(-10) : digits;
}

function getChihuahuaDateKey(ms) {
	return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chihuahua' }).format(new Date(ms));
}

function getChihuahuaTimeHHMM(ms) {
	return new Intl.DateTimeFormat('en-GB', {
		timeZone: 'America/Chihuahua',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).format(new Date(ms));
}

function normalizePhoneVariants(last10) {
	if (!last10 || last10.length < 10) return [];
	const p1 = last10.slice(0, 3);
	const p2 = last10.slice(3, 6);
	const p3 = last10.slice(6, 10);
	return [
		last10,
		`52${last10}`,
		`+52${last10}`,
		`521${last10}`,
		`${p1} ${p2} ${p3}`,
		`${p1}-${p2}-${p3}`
	];
}

export async function POST({ request, locals }) {
	try {
		const body = await request.json().catch(() => ({}));
		const rawContactId = String(body?.contactId || '').trim();
		const name = String(body?.name || '').trim();
		const last10 = getLast10(body?.phone || '');
		const submittedEmailRaw = String(body?.email || '').trim().toLowerCase();
		const submittedEmail = EMAIL_REGEX.test(submittedEmailRaw) ? submittedEmailRaw : '';
		const operation = body?.operation === 'rental' ? 'rental' : 'sale';
		const propertyType = String(body?.propertyType || 'Casa').trim();
		const budgetNum = Number(String(body?.budget || '0').replace(/\D/g, '')) || 0;
		const numBeds = Number(body?.bedrooms || 0) || 0;
		const numBaths = Number(body?.bathrooms || 0) || 0;
		const numParks = Number(body?.parking || 0) || 0;
		const zones = Array.isArray(body?.zones)
			? body.zones.map((z) => String(z).trim()).filter((z) => VALID_ZONES.includes(z))
			: [];
		const amenities = Array.isArray(body?.amenities)
			? body.amenities.map((a) => String(a).trim()).filter(Boolean).slice(0, 12)
			: [];
		const comments = String(body?.comments || '').trim().slice(0, 500);

		if (!rawContactId && last10.length < 10) {
			return json(
				{
					success: false,
					error: 'Ingresa tu número de WhatsApp a 10 dígitos para poder enviarte opciones.'
				},
				{ status: 400 }
			);
		}

		const db = locals.db;
		if (!db) {
			return json(
				{ success: false, error: 'Servicio de base de datos no disponible en este momento.' },
				{ status: 503 }
			);
		}

		let targetDocId = '';
		let existingData = null;

		if (rawContactId) {
			const snap = await db.collection('contacts').doc(rawContactId).get();
			if (snap.exists) {
				targetDocId = snap.id;
				existingData = snap.data() || {};
			}
		}

		if (!targetDocId && last10.length === 10) {
			const variants = normalizePhoneVariants(last10);
			for (const field of ['telephon', 'telefono']) {
				const qSnap = await db
					.collection('contacts')
					.where(field, 'in', variants)
					.limit(1)
					.get();
				if (!qSnap.empty) {
					targetDocId = qSnap.docs[0].id;
					existingData = qSnap.docs[0].data() || {};
					break;
				}
			}
		}

		const nowMs = Date.now();
		const isRental = operation === 'rental';
		const opLabel = isRental ? 'Renta' : 'Venta';
		const stageLabel = isRental ? 'A2' : 'Etapa 4';

		const atairPayload = {
			isActive: true,
			contactStage: stageLabel,
			selecTO: operation,
			typeOperation: opLabel,
			selecTP: propertyType,
			budget: budgetNum,
			numBeds,
			numBaths,
			numParks,
			locaProperty: zones,
			tagsProperty: amenities,
			lastResponse: nowMs,
			reactivatedAt: nowMs,
			updatedAt: nowMs,
			createdAt: nowMs
		};

		if (submittedEmail) {
			atairPayload.email = submittedEmail;
		}
		if (last10.length === 10) {
			atairPayload.telephon = last10;
		}

		if (comments) {
			atairPayload.comContact = existingData?.comContact
				? `${existingData.comContact}\n[Formulario Web]: ${comments}`.slice(0, 1200)
				: comments;
		}

		if (targetDocId) {
			if (existingData?.createdAt && !existingData?.originalCreatedAt) {
				atairPayload.originalCreatedAt = existingData.createdAt;
			}
			const existingFullName = [
				String(existingData?.name || '').trim(),
				String(existingData?.lastname || '').trim()
			]
				.filter(Boolean)
				.join(' ')
				.trim();
			if (name && name !== existingFullName) {
				const parts = name.split(/\s+/);
				atairPayload.name = parts[0] || name;
				atairPayload.lastname = parts.slice(1).join(' ');
			}
			await db.collection('contacts').doc(targetDocId).set(atairPayload, { merge: true });
		} else {
			const newContact = {
				...atairPayload,
				name: name || 'Prospecto Web',
				lastname: '',
				telephon: last10,
				email: submittedEmail,
				typeContact: isRental ? 'Arrendatario' : 'Comprador',
				selecMC: 'Página Web',
				procedencia: 'MH',
				sendedProperties: []
			};
			const ref = await db.collection('contacts').add(newContact);
			targetDocId = ref.id;
		}

		const summaryParts = [
			`${opLabel} · ${propertyType}`,
			budgetNum > 0 ? `$${budgetNum.toLocaleString('es-MX')}` : null,
			zones.length > 0 ? `Zona: ${zones.join(', ')}` : null,
			numBeds > 0 ? `${numBeds}+ rec` : null,
			numBaths > 0 ? `${numBaths}+ baños` : null,
			numParks > 0 ? `${numParks}+ est` : null,
			amenities.length > 0 ? `Pref: ${amenities.join(', ')}` : null
		].filter(Boolean);

		const leadName =
			name ||
			[existingData?.name, existingData?.lastname].filter(Boolean).join(' ').trim() ||
			existingData?.nombre ||
			'Prospecto Web';
		const leadFirstName = leadName.split(/\s+/)[0] || 'hola';
		const leadPhoneDigits =
			last10 || getLast10(existingData?.telephon || existingData?.telefono || '');
		const existingEmailRaw = String(existingData?.email || '').trim().toLowerCase();
		const leadEmail =
			submittedEmail || (EMAIL_REGEX.test(existingEmailRaw) ? existingEmailRaw : '');
		const adminEmail = getAdminNotificationEmail();
		const whatsappUrl =
			leadPhoneDigits.length >= 10 ? `https://wa.me/52${leadPhoneDigits}` : '';
		const timestamp = new Date(nowMs).toLocaleString('es-MX', {
			timeZone: 'America/Chihuahua'
		});

		let thankYouEmailSent = false;
		let immediateWaTaskId = '';

		if (leadEmail) {
			const leadThankYouHtml = `
				<div style="font-family: Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background-color: #ffffff;">
					<div style="background-color: #0f3d2e; color: #ffffff; padding: 22px; text-align: center;">
						<h2 style="margin: 0; font-size: 21px;">¡Gracias por compartirnos tu búsqueda, ${escapeHtml(leadFirstName)}!</h2>
						<p style="margin: 6px 0 0 0; font-size: 13px; opacity: 0.9;">MatchHome · Bienes Raíces en Chihuahua</p>
					</div>
					<div style="padding: 24px; color: #1e293b; line-height: 1.55;">
						<p style="margin-top: 0;">Recibimos correctamente tus preferencias para <strong>${escapeHtml(opLabel)} de ${escapeHtml(propertyType)}</strong>.</p>
						<div style="background-color: #f8fafc; border-left: 4px solid #0f3d2e; padding: 12px 16px; border-radius: 4px; margin: 16px 0;">
							<strong>Resumen de tu búsqueda:</strong><br/>
							<span>${escapeHtml(summaryParts.join(' · '))}</span>
						</div>
						<p>Nuestro equipo ya está revisando opciones disponibles (y de nuestra red de alianzas) que sí cumplan con estos requisitos para enviártelas muy pronto sin saturarte de mensajes.</p>
						<p style="margin-bottom: 0; color: #475569; font-size: 13px;">Si necesitas ajustar algo, responde este correo o escríbenos por WhatsApp al <strong>(614) 540 4003</strong>.</p>
					</div>
				</div>
			`;

			const tyResult = await sendNotificationEmail({
				to: leadEmail,
				replyTo: adminEmail,
				subject: `✅ ¡Recibimos tu búsqueda en MatchHome, ${leadFirstName}!`,
				html: leadThankYouHtml
			});
			thankYouEmailSent = Boolean(tyResult?.emailSent);
		}

		// Si no dejó correo (o no se pudo enviar el correo de agradecimiento), crear tarea inmediata para mandar agradecimiento por WA
		if (!leadEmail || !thankYouEmailSent) {
			const timeHHMM = getChihuahuaTimeHHMM(nowMs);
			const runDate = getChihuahuaDateKey(nowMs);
			const waDraft = `¡Hola ${leadFirstName}! Muchas gracias por llenar nuestro formulario de búsqueda en MatchHome 🙌 Ya anotamos lo que buscas (${summaryParts.join(', ')}). Enseguida revisamos las mejores opciones disponibles para compartírtelas.`;
			const waReason = !leadEmail
				? 'El lead llenó el formulario de búsqueda sin dejar correo electrónico.'
				: 'El lead dejó correo pero el envío automático falló; confirmar agradecimiento por WhatsApp.';

			const todoRef = db.collection('todos').doc();
			immediateWaTaskId = todoRef.id;
			await todoRef.set({
				id: immediateWaTaskId,
				task: `Mandar agradecimiento por WhatsApp: ${leadName}`,
				endTask: nowMs,
				timeTask: timeHHMM,
				timeString: timeHHMM,
				notes: `${waReason} Resumen: ${summaryParts.join(' | ')}`,
				isCompleted: false,
				createdAt: nowMs,
				updatedAt: nowMs,
				contactId: targetDocId,
				type: 'ATAIR Copiloto',
				source: 'atair_copiloto',
				user: '',
				recurrence: 'NONE',
				completedAt: null,
				copilotoMeta: {
					contactId: targetDocId,
					fullName: leadName,
					telephon: leadPhoneDigits,
					stage: stageLabel,
					priority: 'alta',
					runDate,
					action: 'Mandar agradecimiento por WhatsApp (Formulario de Búsqueda)',
					objective: 'Agradecer de inmediato por WhatsApp al lead que llenó el formulario de búsqueda sin correo.',
					why: waReason,
					recommendedExecution: 'whatsapp',
					whatsappDraft: waDraft,
					proposedClose: false
				}
			});
		}

		const followUpNote = thankYouEmailSent
			? `Correo de agradecimiento enviado al lead (${leadEmail}).`
			: `Sin correo válido del lead → Tarea inmediata creada en ATAIR para mandar agradecimiento por WhatsApp.`;

		const binnacleComment = `Se llenó el formulario de búsqueda web. ${summaryParts.join(' | ')}${comments ? ` | Notas: ${comments}` : ''} | ${followUpNote}`;

		await db.collection('binnacles').add({
			date: nowMs,
			to: targetDocId,
			action: `Nota · Formulario de búsqueda llenado → ${stageLabel}: `,
			comment: binnacleComment
		});

		const emailHtml = `
			<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
				<div style="background-color: #0f3d2e; color: #ffffff; padding: 20px; text-align: center;">
					<h2 style="margin: 0; font-size: 22px;">🔍 Lead Llenó el Formulario de Búsqueda</h2>
					<p style="margin: 6px 0 0 0; font-size: 13px; opacity: 0.9;">MatchHome · Actualizado en ATAIR (${escapeHtml(stageLabel)})</p>
				</div>
				<div style="padding: 24px;">
					<table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
						<tr>
							<td style="padding: 7px 0; color: #666; width: 145px; font-weight: bold;">👤 Nombre:</td>
							<td style="padding: 7px 0; color: #222;"><strong>${escapeHtml(leadName)}</strong></td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">📞 Teléfono:</td>
							<td style="padding: 7px 0; color: #222;">
								${leadPhoneDigits ? `<strong>${escapeHtml(leadPhoneDigits)}</strong>` : 'No proporcionado'}
								${whatsappUrl ? ` &nbsp;<a href="${whatsappUrl}" target="_blank" style="background-color: #25D366; color: white; padding: 4px 10px; border-radius: 12px; text-decoration: none; font-size: 12px; font-weight: bold;">💬 WhatsApp</a>` : ''}
							</td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">✉️ Correo:</td>
							<td style="padding: 7px 0; color: #222;">${leadEmail ? escapeHtml(leadEmail) : 'No proporcionado (se creó tarea de agradecimiento por WA)'}</td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">🏡 Operación / Tipo:</td>
							<td style="padding: 7px 0; color: #222;"><strong>${escapeHtml(opLabel)} · ${escapeHtml(propertyType)}</strong></td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">💰 Presupuesto:</td>
							<td style="padding: 7px 0; color: #222;">${budgetNum > 0 ? `$${budgetNum.toLocaleString('es-MX')}` : 'No especificado'}</td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">📍 Zonas:</td>
							<td style="padding: 7px 0; color: #222;">${zones.length > 0 ? escapeHtml(zones.join(', ')) : 'Sin preferencia'}</td>
						</tr>
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">🛏️ Espacios:</td>
							<td style="padding: 7px 0; color: #222;">${numBeds}+ rec · ${numBaths}+ baños · ${numParks}+ est</td>
						</tr>
						${amenities.length > 0 ? `
						<tr>
							<td style="padding: 7px 0; color: #666; font-weight: bold;">✨ Preferencias:</td>
							<td style="padding: 7px 0; color: #222;">${escapeHtml(amenities.join(', '))}</td>
						</tr>
						` : ''}
					</table>
					<div style="background-color: ${thankYouEmailSent ? '#ecfdf5' : '#fffbeb'}; border-left: 4px solid ${thankYouEmailSent ? '#10b981' : '#f59e0b'}; padding: 11px 14px; border-radius: 4px; margin-bottom: 16px; color: #1e293b; font-size: 13px;">
						<strong>Seguimiento automático:</strong> ${escapeHtml(followUpNote)}
					</div>
					${comments ? `
					<div style="background-color: #f8f9fa; border-left: 4px solid #0f3d2e; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
						<strong style="color: #444; display: block; margin-bottom: 4px;">💬 Comentarios del lead:</strong>
						<p style="margin: 0; color: #222; white-space: pre-line;">${escapeHtml(comments)}</p>
					</div>
					` : ''}
					<div style="font-size: 12px; color: #777; border-top: 1px solid #eee; padding-top: 10px;">
						📝 Nota registrada en bitácora del contacto (ID: ${escapeHtml(targetDocId)}) · 📅 ${escapeHtml(timestamp)}
					</div>
				</div>
			</div>
		`;

		const { emailSent } = await sendNotificationEmail({
			to: adminEmail,
			replyTo: leadEmail || undefined,
			subject: `🔍 Formulario de búsqueda llenado: ${leadName} (${opLabel} · ${propertyType})`,
			html: emailHtml
		});

		return json({
			success: true,
			contactId: targetDocId,
			promotedStage: stageLabel,
			emailSent,
			thankYouEmailSent,
			immediateWaTaskId: immediateWaTaskId || null
		});
	} catch (err) {
		console.error('[MatchHomeSite /api/buscar] Error:', err);
		return json(
			{ success: false, error: 'Ocurrió un error al guardar tus preferencias.' },
			{ status: 500 }
		);
	}
}
