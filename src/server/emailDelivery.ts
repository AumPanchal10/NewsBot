import type { EmailDeliveryProvider, ServerEmailCapabilities } from '../shared/types.ts';
import { sanitizeHeaderValue } from './security.ts';

export function getServerEmailCapabilities(): ServerEmailCapabilities {
  const sendgridConfigured = Boolean(process.env.SENDGRID_API_KEY?.trim());
  const postmarkConfigured = Boolean(process.env.POSTMARK_SERVER_TOKEN?.trim());
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
  const fromAddress =
    process.env.EMAIL_FROM_ADDRESS?.trim() || 'briefings@ai-intelligence.local';

  return {
    sendgridConfigured,
    postmarkConfigured,
    resendConfigured,
    anyConfigured: sendgridConfigured || postmarkConfigured || resendConfigured,
    fromAddress,
  };
}

function pickProvider(
  preferred: EmailDeliveryProvider | undefined,
  caps: ServerEmailCapabilities
): 'sendgrid' | 'postmark' | 'resend' | null {
  if (preferred === 'sendgrid' && caps.sendgridConfigured) return 'sendgrid';
  if (preferred === 'postmark' && caps.postmarkConfigured) return 'postmark';
  if (preferred === 'resend' && caps.resendConfigured) return 'resend';

  if (preferred === 'auto' || !preferred) {
    if (caps.resendConfigured) return 'resend';
    if (caps.sendgridConfigured) return 'sendgrid';
    if (caps.postmarkConfigured) return 'postmark';
  }
  return null;
}

export async function sendEmailViaServerProvider(params: {
  toEmail: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  preferredProvider?: EmailDeliveryProvider;
}): Promise<{
  sent: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}> {
  const caps = getServerEmailCapabilities();
  const provider = pickProvider(params.preferredProvider, caps);

  if (!provider) {
    return {
      sent: false,
      provider: 'none',
      error:
        'No server email provider secret is configured yet (RESEND_API_KEY, SENDGRID_API_KEY, or POSTMARK_SERVER_TOKEN).',
    };
  }

  const safeToEmail = sanitizeHeaderValue(params.toEmail);
  const safeSubject = sanitizeHeaderValue(params.subject);

  try {
    if (provider === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: caps.fromAddress,
          to: [safeToEmail],
          subject: safeSubject,
          html: params.htmlBody,
          text: params.textBody,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) {
        return {
          sent: false,
          provider: 'resend',
          error: json.message || `Resend API returned HTTP ${res.status}`,
        };
      }
      return { sent: true, provider: 'resend', messageId: json.id };
    }

    if (provider === 'sendgrid') {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.SENDGRID_API_KEY!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: safeToEmail }] }],
          from: { email: caps.fromAddress },
          subject: safeSubject,
          content: [
            { type: 'text/plain', value: params.textBody },
            { type: 'text/html', value: params.htmlBody },
          ],
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          sent: false,
          provider: 'sendgrid',
          error: text || `SendGrid API returned HTTP ${res.status}`,
        };
      }
      return {
        sent: true,
        provider: 'sendgrid',
        messageId: res.headers.get('x-message-id') || undefined,
      };
    }

    // Postmark
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'X-Postmark-Server-Token': process.env.POSTMARK_SERVER_TOKEN!.trim(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        From: caps.fromAddress,
        To: safeToEmail,
        Subject: safeSubject,
        HtmlBody: params.htmlBody,
        TextBody: params.textBody,
        MessageStream: 'outbound',
      }),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await res.json().catch(() => ({}))) as { MessageID?: string; Message?: string };
    if (!res.ok) {
      return {
        sent: false,
        provider: 'postmark',
        error: json.Message || `Postmark API returned HTTP ${res.status}`,
      };
    }
    return { sent: true, provider: 'postmark', messageId: json.MessageID };
  } catch (err) {
    return {
      sent: false,
      provider,
      error: err instanceof Error ? err.message : 'Email provider request failed.',
    };
  }
}
