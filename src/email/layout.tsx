/**
 * Shared branded layout for emails: the event's logo as a banner, the event name and a
 * heading, then the content, all in a centred 600px card. Email clients drop <style>
 * blocks and most CSS, so it uses tables and inline styles only. No <html>/<head>: mail
 * clients supply their own.
 */

import type { CSSProperties, ReactNode } from 'react';

const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const TEXT_COLOUR = '#222222';

export const emailStyles = {
  paragraph: { margin: '0 0 16px', fontSize: '17px', lineHeight: '1.5' },
  strong: { fontWeight: 700 },
  link: { color: TEXT_COLOUR, fontWeight: 700, textDecoration: 'underline' },
  list: { margin: '0 0 16px', paddingLeft: '20px', fontSize: '17px', lineHeight: '1.5' }
} satisfies Record<string, CSSProperties>;

/**
 * Makes an app path (like an uploaded logo's /api/image/...) absolute, since email
 * clients can't resolve relative URLs. Returns undefined when no base URL is configured.
 */
export const absoluteUrl = (path: string | undefined): string | undefined => {
  if (!path) {
    return undefined;
  }
  if (/^https?:\/\//.test(path)) {
    return path;
  }
  const base = (process.env.BETTER_AUTH_URL ?? process.env.WEB_URL)?.replace(/\/+$/, '');
  return base ? `${base}${path.startsWith('/') ? '' : '/'}${path}` : undefined;
};

export const EmailLayout = ({
  event,
  heading,
  children
}: {
  event?: EventInfo;
  heading: string;
  children: ReactNode;
}) => {
  const banner = absoluteUrl(event?.logo);
  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ backgroundColor: '#eeeeee' }}
    >
      <tbody>
        <tr>
          <td align="center" style={{ padding: '24px 12px' }}>
            <table
              role="presentation"
              width="100%"
              cellPadding={0}
              cellSpacing={0}
              style={{
                maxWidth: '600px',
                backgroundColor: '#ffffff',
                fontFamily: FONT,
                color: TEXT_COLOUR
              }}
            >
              <tbody>
                {banner && (
                  <tr>
                    <td style={{ lineHeight: 0 }}>
                      <img
                        src={banner}
                        alt={event?.name ?? ''}
                        width={600}
                        style={{ display: 'block', width: '100%', height: 'auto', border: 0 }}
                      />
                    </td>
                  </tr>
                )}
                <tr>
                  <td align="center" style={{ padding: '28px 32px 8px' }}>
                    {event && (
                      <div style={{ fontSize: '26px', fontWeight: 700, margin: '0 0 8px' }}>
                        {event.name}
                      </div>
                    )}
                    <h1 style={{ fontSize: '32px', fontWeight: 700, margin: 0 }}>{heading}</h1>
                  </td>
                </tr>
                <tr>
                  <td style={{ padding: '24px 32px 32px' }}>{children}</td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  );
};
