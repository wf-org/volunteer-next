import type { body as ShiftEmail } from './ShiftEmail';
import type { body as NotifyEmail } from './NotifyEmail';
import { htmlToText } from 'html-to-text';
import { sendEmail } from '@/email';
import { queueEmail } from '@/service/email-service';
import { startMailer } from '@/email/mailer';

type Templates = {
  ShiftEmail: typeof ShiftEmail;
  NotifyEmail: typeof NotifyEmail;
};

type TemplateName = keyof Templates;
type TemplateProps<T extends TemplateName> = React.ComponentProps<Templates[T]>;

/**
 * Builds an email's subject and HTML body from a template
 * @param template - The template name
 * @param props - The template's props
 * @returns The subject and HTML body
 */
export async function renderTemplate<T extends TemplateName>(
  template: T,
  props: TemplateProps<T>
): Promise<{ subject: string; body: string }> {
  // dynamically import renderToStaticMarkup because NextJS gets angry otherwise (https://github.com/vercel/next.js/issues/43810#issuecomment-1341136525)
  const renderToStaticMarkup = (await import('react-dom/server')).renderToStaticMarkup;
  const { body, subject } = await import(`@/email/template/${template}`);
  // React adds <link rel="preload"> for images, which means nothing in an email
  const html = renderToStaticMarkup(await body(props)).replace(/<link rel="preload"[^>]*\/>/g, '');
  return { body: html, subject: await subject(props) };
}

export async function sendEmailWithTemplate<T extends TemplateName>(options: {
  to: string;
  template: T;
  props: TemplateProps<T>;
  key?: string;
  sendAfter?: Date;
  /** Start the mailer after queueing (default true); bulk senders pass false and call startMailer once */
  startMailer?: boolean;
}): Promise<SendEmailResult> {
  const { subject: emailSubject, body: emailBody } = await renderTemplate(
    options.template,
    options.props
  );
  if (process.env.USE_EMAIL_QUEUE === 'true') {
    await queueEmail({
      to: options.to,
      subject: emailSubject,
      body: emailBody,
      key: options.key,
      sendAfter: options.sendAfter
    });
    if (options.startMailer !== false) {
      await startMailer();
    }
    return { status: 'queued' };
  } else {
    return sendEmail({
      to: options.to,
      subject: emailSubject,
      html: emailBody,
      text: htmlToText(emailBody)
    });
  }
}
