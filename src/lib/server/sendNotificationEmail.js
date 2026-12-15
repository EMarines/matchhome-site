import nodemailer from 'nodemailer';
import { env } from '$env/dynamic/private';

export const DEFAULT_NOTIFICATION_EMAIL = 'matchhomebr@gmail.com';

export function getAdminNotificationEmail() {
	return env.NOTIFICATION_EMAIL || process.env.NOTIFICATION_EMAIL || DEFAULT_NOTIFICATION_EMAIL;
}

export function escapeHtml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Envía un correo de notificación usando Resend API o Nodemailer (Gmail SMTP).
 * No lanza excepción si faltan credenciales; devuelve { emailSent, method, error? }.
 */
export async function sendNotificationEmail({
	to,
	replyTo,
	subject,
	html,
	text
}) {
	const recipientEmail = to || getAdminNotificationEmail();
	const emailUser = env.EMAIL_USER || process.env.EMAIL_USER || DEFAULT_NOTIFICATION_EMAIL;
	const emailPass =
		env.EMAIL_PASS ||
		process.env.EMAIL_PASS ||
		env.GMAIL_APP_PASSWORD ||
		process.env.GMAIL_APP_PASSWORD;
	const resendApiKey = env.RESEND_API_KEY || process.env.RESEND_API_KEY;

	// Method A: Resend API (si hay API Key)
	if (resendApiKey) {
		try {
			const resendRes = await fetch('https://api.resend.com/emails', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${resendApiKey}`
				},
				body: JSON.stringify({
					from: 'MatchHome <onboarding@resend.dev>',
					to: [recipientEmail],
					subject,
					html,
					...(text ? { text } : {})
				})
			});
			if (resendRes.ok) {
				console.log('✅ Correo enviado con éxito vía Resend API');
				return { emailSent: true, method: 'resend' };
			}
			const errBody = await resendRes.text().catch(() => '');
			console.error('Error HTTP de Resend API:', resendRes.status, errBody);
		} catch (resendErr) {
			console.error('Error con Resend API:', resendErr);
		}
	}

	// Method B: Nodemailer SMTP (Gmail)
	if (emailPass) {
		try {
			const transporter = nodemailer.createTransport({
				service: 'gmail',
				auth: {
					user: emailUser,
					pass: emailPass
				}
			});

			await transporter.sendMail({
				from: `"MatchHome Site" <${emailUser}>`,
				to: recipientEmail,
				replyTo: replyTo || emailUser,
				subject,
				html,
				...(text ? { text } : {})
			});

			console.log('✅ Correo enviado con éxito vía Nodemailer SMTP');
			return { emailSent: true, method: 'smtp' };
		} catch (smtpErr) {
			console.error('Error enviando correo vía Nodemailer:', smtpErr.message);
			return { emailSent: false, method: 'smtp', error: smtpErr.message };
		}
	}

	console.warn(
		'⚠️ No se configuró EMAIL_PASS, GMAIL_APP_PASSWORD ni RESEND_API_KEY en el entorno.'
	);
	return { emailSent: false, method: 'none' };
}
