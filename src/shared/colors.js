// Keep white button labels readable while preserving the user's accent hue.
export function accessibleAccent(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (rgb) =>
    rgb
      .map((x) => x / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
  let factor = 1,
    rgb = channels;
  while (1.05 / (luminance(rgb) + 0.05) < 4.5 && factor > 0) {
    factor -= 0.01;
    rgb = channels.map((c) => Math.round(c * factor));
  }
  return (
    "#" + rgb.map((c) => Math.max(0, c).toString(16).padStart(2, "0")).join("")
  );
}
