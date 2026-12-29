import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { Appearance, Locale } from '@easysend/shared';
import { contrastRatio, readableTextColor } from '@easysend/shared';

/**
 * Small email-client-safe building blocks: table layout, inline styles only, no web fonts, no
 * images that carry information. User-controlled text goes in as React children, which escapes it.
 */

const FONT_STACKS: Record<Appearance['font'], string> = {
  'plus-jakarta-sans': "'Plus Jakarta Sans', 'Segoe UI', Helvetica, Arial, sans-serif",
  'ibm-plex-sans':
    "'IBM Plex Sans', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  system: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

/** Font stack of the instance font; clients without the web font fall back to the system ones. */
export function fontStack(appearance: Appearance): string {
  return FONT_STACKS[appearance.font];
}

/** Zinc neutrals of the app. #18181b on #fff is 17:1, #52525b on #fff 7.7:1, on #f4f4f5 7:1. */
export const COLORS = {
  text: '#18181b',
  muted: '#52525b',
  card: '#ffffff',
  page: '#f4f4f5',
  border: '#e4e4e7',
} as const;

const PX_PER_REM = 16;
/** Width of an uploaded logo and side of the built-in tile, in CSS pixels. */
export const LOGO_WIDTH = 200;
export const LOGO_TILE_SIZE = 40;
/** What a card becomes in the apps that darken emails on their own (Gmail on Android). */
const DARK_CARD = '#121212';
/** Content-ID of the inline logo attachment. */
export const LOGO_CID = 'logo';

/** What every component needs to know about the instance. */
export interface EmailBrand {
  appearance: Appearance;
  locale: Locale;
  /** The inline logo is an uploaded one; otherwise it is the built-in tile, shown with the name. */
  customLogo: boolean;
}

const radiusPx = (appearance: Appearance): number => Math.round(appearance.radius * PX_PER_REM);

/** Link colour: the primary colour when it reads on white (AA), else the plain text colour. */
export function linkColor(appearance: Appearance): string {
  return contrastRatio(appearance.primaryColor, COLORS.card) >= 4.5
    ? appearance.primaryColor
    : COLORS.text;
}

/**
 * Button colour: the primary one, unless it would vanish on a card darkened by the email app (the
 * default primary is almost black) and the accent would not. Those apps leave dark fills as they are.
 */
export function buttonColor({ primaryColor, accentColor }: Appearance): string {
  const visible = (color: string): boolean => contrastRatio(color, DARK_CARD) >= 2;
  return !visible(primaryColor) && visible(accentColor) ? accentColor : primaryColor;
}

const reset: CSSProperties = { margin: 0, padding: 0 };

const SENT_BY: Record<Locale, (name: string) => string> = {
  it: (name) => `Inviata da ${name}`,
  en: (name) => `Sent by ${name}`,
};

/** "Sent by <instance>" line, shared with the plain-text footer. */
export const sentByLine = (locale: Locale, instanceName: string): string =>
  SENT_BY[locale](instanceName);

/** Text with line breaks (any newline style): lines separated by `<br/>`, never raw HTML. */
export function MultilineText({ text }: { text: string }): ReactNode {
  return text.split(/\r\n|\r|\n/).map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ));
}

/** The colours of an image stay as they are when an app darkens the email; those of text do not. */
function Logo({ brand }: { brand: EmailBrand }): ReactNode {
  const { appearance, customLogo } = brand;
  const width = customLogo ? LOGO_WIDTH : LOGO_TILE_SIZE;
  const image = (
    <img
      src={`cid:${LOGO_CID}`}
      alt={customLogo ? appearance.instanceName : ''}
      width={width}
      style={{ display: 'block', border: 0, height: 'auto', maxWidth: '100%', width }}
    />
  );
  if (customLogo) return image;
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0}>
      <tbody>
        <tr>
          <td style={{ width, verticalAlign: 'middle' }}>{image}</td>
          <td
            style={{
              paddingLeft: 12,
              color: COLORS.text,
              fontSize: 22,
              fontWeight: 700,
              lineHeight: 1.25,
              verticalAlign: 'middle',
              overflowWrap: 'anywhere',
            }}
          >
            {appearance.instanceName}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function EmailLayout({
  brand,
  title,
  preheader,
  children,
}: {
  brand: EmailBrand;
  title: string;
  preheader: string;
  children: ReactNode;
}): ReactNode {
  const { appearance, locale } = brand;
  const footer = appearance.footer.trim();
  return (
    <html lang={locale}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        <title>{title}</title>
      </head>
      <body
        style={{
          ...reset,
          backgroundColor: COLORS.page,
          color: COLORS.text,
          fontFamily: fontStack(appearance),
          fontSize: 16,
          lineHeight: 1.5,
        }}
      >
        <div
          style={{
            display: 'none',
            fontSize: 1,
            lineHeight: '1px',
            maxHeight: 0,
            maxWidth: 0,
            opacity: 0,
            overflow: 'hidden',
          }}
        >
          {preheader}
        </div>
        <table
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          style={{ backgroundColor: COLORS.page, borderCollapse: 'collapse' }}
        >
          <tbody>
            <tr>
              <td align="center" style={{ padding: '24px 16px' }}>
                <table
                  role="presentation"
                  width="100%"
                  cellPadding={0}
                  cellSpacing={0}
                  style={{
                    maxWidth: 560,
                    backgroundColor: COLORS.card,
                    border: `1px solid ${COLORS.border}`,
                    borderTop: `4px solid ${appearance.accentColor}`,
                    borderRadius: radiusPx(appearance),
                    borderCollapse: 'separate',
                  }}
                >
                  <tbody>
                    <tr>
                      <td style={{ padding: '24px 32px 8px 32px' }}>
                        <Logo brand={brand} />
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '8px 32px 32px 32px' }}>{children}</td>
                    </tr>
                  </tbody>
                </table>
                <table
                  role="presentation"
                  width="100%"
                  cellPadding={0}
                  cellSpacing={0}
                  style={{ maxWidth: 560 }}
                >
                  <tbody>
                    <tr>
                      <td
                        style={{
                          padding: '16px 32px',
                          color: COLORS.muted,
                          fontSize: 14,
                          lineHeight: 1.5,
                          textAlign: 'center',
                        }}
                      >
                        {footer ? (
                          <p style={{ ...reset, marginBottom: 8 }}>
                            <MultilineText text={footer} />
                          </p>
                        ) : null}
                        <p style={reset}>{sentByLine(locale, appearance.instanceName)}</p>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}

export function Heading({ children }: { children: ReactNode }): ReactNode {
  return (
    <h1
      style={{
        ...reset,
        margin: '16px 0',
        color: COLORS.text,
        fontSize: 24,
        fontWeight: 600,
        lineHeight: 1.25,
        overflowWrap: 'anywhere',
      }}
    >
      {children}
    </h1>
  );
}

export function Paragraph({
  children,
  muted = false,
}: {
  children: ReactNode;
  muted?: boolean;
}): ReactNode {
  return (
    <p
      style={{
        ...reset,
        margin: '0 0 16px 0',
        color: muted ? COLORS.muted : COLORS.text,
        fontSize: 16,
        lineHeight: 1.5,
        overflowWrap: 'anywhere',
      }}
    >
      {children}
    </p>
  );
}

/** A sender's note: free text in paragraphs (blank lines) with `<br/>` for single line breaks. */
export function MessageBlock({
  label,
  text,
  brand,
}: {
  label: string;
  text: string;
  brand: EmailBrand;
}): ReactNode {
  const blocks = text.split(/(?:\r\n|\r|\n){2,}/).filter((block) => block.trim() !== '');
  return (
    <div
      style={{
        margin: '0 0 16px 0',
        padding: '4px 0 4px 16px',
        borderLeft: `4px solid ${brand.appearance.accentColor}`,
      }}
    >
      <p
        style={{
          ...reset,
          marginBottom: 4,
          color: COLORS.muted,
          fontSize: 14,
          fontWeight: 600,
        }}
      >
        {label}
      </p>
      {blocks.map((block, index) => (
        <p
          key={index}
          style={{
            ...reset,
            marginBottom: index === blocks.length - 1 ? 0 : 8,
            color: COLORS.text,
            fontSize: 16,
            overflowWrap: 'anywhere',
          }}
        >
          <MultilineText text={block.trim()} />
        </p>
      ))}
    </div>
  );
}

/** Bulletproof button: padding lives on the anchor, the colour on the cell (Outlook-friendly). */
export function Button({
  href,
  brand,
  children,
}: {
  href: string;
  brand: EmailBrand;
  children: ReactNode;
}): ReactNode {
  const { appearance } = brand;
  const background = buttonColor(appearance);
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0} style={{ margin: '8px 0 24px 0' }}>
      <tbody>
        <tr>
          <td
            align="center"
            style={{ backgroundColor: background, borderRadius: radiusPx(appearance) }}
          >
            <a
              href={href}
              style={{
                display: 'inline-block',
                padding: '14px 28px',
                color: readableTextColor(background),
                fontFamily: fontStack(appearance),
                fontSize: 16,
                fontWeight: 600,
                lineHeight: '20px',
                textDecoration: 'none',
              }}
            >
              {children}
            </a>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** The plain URL for copy and paste, when the button does not work. */
export function LinkFallback({
  label,
  url,
  brand,
}: {
  label: string;
  url: string;
  brand: EmailBrand;
}): ReactNode {
  return (
    <p
      style={{
        ...reset,
        margin: '0 0 16px 0',
        color: COLORS.muted,
        fontSize: 15,
        lineHeight: 1.5,
        overflowWrap: 'anywhere',
      }}
    >
      {label}
      <br />
      <a
        href={url}
        style={{
          color: linkColor(brand.appearance),
          textDecoration: 'underline',
          wordBreak: 'break-all',
        }}
      >
        {url}
      </a>
    </p>
  );
}

/** Label/value rows (file count, size, expiry). */
export function DetailList({
  items,
}: {
  items: Array<{ label: string; value: string }>;
}): ReactNode {
  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ margin: '0 0 24px 0', borderCollapse: 'collapse' }}
    >
      <tbody>
        {items.map((item) => (
          <tr key={item.label}>
            <td
              style={{
                padding: '8px 16px 8px 0',
                borderTop: `1px solid ${COLORS.border}`,
                color: COLORS.muted,
                fontSize: 15,
                verticalAlign: 'top',
              }}
            >
              {item.label}
            </td>
            <td
              style={{
                padding: '8px 0',
                borderTop: `1px solid ${COLORS.border}`,
                color: COLORS.text,
                fontSize: 15,
                fontWeight: 600,
                textAlign: 'right',
                verticalAlign: 'top',
              }}
            >
              {item.value}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
