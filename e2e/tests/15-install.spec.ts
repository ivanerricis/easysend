// Installed app: the manifest is served as such and every icon shows the logo. The icons were once
// a plain white square, which no other test noticed.
import { expect, test } from '../support/fixtures.ts';

interface Manifest {
  start_url: string;
  icons: { src: string; sizes: string; purpose?: string }[];
}

test('the manifest icons show the logo', async ({ page, request }) => {
  const response = await request.get('/site.webmanifest');
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = (await response.json()) as Manifest;
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);

  await page.goto('/login');
  const icons = [
    ...manifest.icons,
    { src: '/apple-touch-icon.png', sizes: '180x180', purpose: undefined },
  ];
  for (const icon of icons) {
    const result = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const { naturalWidth: width, naturalHeight: height } = image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      let green = 0;
      // Farthest drawn pixel from the centre, as a share of the width.
      let reach = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        if (g < 100) continue;
        if (r < 100 && b < 200) green += 1;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        reach = Math.max(reach, Math.hypot(x - width / 2, y - height / 2) / width);
      }
      return { size: `${width}x${height}`, green: green / (width * height), reach };
    }, icon.src);
    expect(result.size, icon.src).toBe(icon.sizes);
    expect(result.green, `${icon.src}: green block`).toBeGreaterThan(0.04);
    // Android crops a maskable icon: only a circle with a 40% radius is always visible.
    if (icon.purpose === 'maskable') expect(result.reach, icon.src).toBeLessThanOrEqual(0.4);
  }
});
