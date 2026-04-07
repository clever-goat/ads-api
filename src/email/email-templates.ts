/**
 * Simple HTML email templates for notification categories.
 * These are minimal — can be replaced with a proper template engine later.
 */

const WRAPPER = (content: string) => `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #1a1a1a;">
  <div style="border-bottom: 2px solid #f0f0f0; padding-bottom: 16px; margin-bottom: 24px;">
    <strong style="font-size: 16px;">Goat Pilot</strong>
  </div>
  ${content}
  <div style="border-top: 1px solid #f0f0f0; padding-top: 16px; margin-top: 32px; font-size: 12px; color: #888;">
    You received this email because of your notification settings.
    <br>You can change your preferences in Settings → Notifications.
  </div>
</body>
</html>
`;

export function buildNotificationEmail(
  title: string,
  body: string | null | undefined,
  metadata: Record<string, unknown> | undefined,
  dashboardUrl: string,
): { subject: string; html: string } {
  let ctaHtml = '';
  if (metadata?.postId) {
    ctaHtml = `<a href="${dashboardUrl}/posts/${metadata.postId}" style="display: inline-block; margin-top: 16px; padding: 10px 20px; background: #1a1a1a; color: #fff; text-decoration: none; border-radius: 6px; font-size: 14px;">View post</a>`;
  }

  const bodyHtml = body ? `<p style="color: #555; font-size: 14px; line-height: 1.5;">${body}</p>` : '';

  const html = WRAPPER(`
    <h2 style="font-size: 18px; font-weight: 600; margin: 0 0 8px;">${title}</h2>
    ${bodyHtml}
    ${ctaHtml}
  `);

  return { subject: title, html };
}
