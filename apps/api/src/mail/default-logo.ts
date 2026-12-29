/**
 * Default logo of the emails: `docs/brand/easysend-tile.svg` rasterized once with sharp (120 px
 * PNG, shown at 40 px), because email clients do not render SVG. The tile has its own background,
 * so it reads on a light and on a dark card; the name next to it is text. Regenerate with
 * `sharp(svg, { density: 300 }).resize(120, 120).png({ compressionLevel: 9, palette: true })`.
 */
export const DEFAULT_EMAIL_LOGO = {
  content: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAMAAAAOusbgAAAANlBMVEUYGBvx8fLU1NVvb3EyyJLGxseMjI0005n///8ngWIne17JycmampxSUlTk5OQxvYohU0OxsbJDt3CEAAAACXBIWXMAAC4jAAAuIwF4pT92AAAAfElEQVRo3u3YNw6AQAwAQXKO//8sPXDSNSDC7AemsmQ7SSRJ+mRdEdF8AdzWERVgMBgMBoPBYDAYDAaDwe+GlzaizpNKZ+VlqOFauGpClWAwGAwGg8FgMPjp8FiFyp1ZiqzP9q33wOlhXjIwGAwGg8F/gad0X28tkyT9pg2GtUa8WOzXuwAAAABJRU5ErkJggg==',
    'base64',
  ),
} as const;
