// WGS84 (GPS) latitude/longitude -> OSGB36 British National Grid easting/northing.
// Helmert transformation + Transverse Mercator (Ordnance Survey formulae).
// Accuracy about 3-5 m, which is in line with a handheld GPS fix.
'use strict';
function wgs84ToBNG(lat, lon, h = 0) {
  const rad = Math.PI / 180;
  // 1. WGS84 geodetic -> cartesian
  let a = 6378137, b = 6356752.314245, e2 = 1 - (b * b) / (a * a);
  let phi = lat * rad, lam = lon * rad;
  let nu = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const x1 = (nu + h) * Math.cos(phi) * Math.cos(lam);
  const y1 = (nu + h) * Math.cos(phi) * Math.sin(lam);
  const z1 = ((1 - e2) * nu + h) * Math.sin(phi);
  // 2. Helmert WGS84 -> OSGB36
  const tx = -446.448, ty = 125.157, tz = -542.060, s = 20.4894e-6;
  const rx = (-0.1502 / 3600) * rad, ry = (-0.2470 / 3600) * rad, rz = (-0.8421 / 3600) * rad;
  const x2 = tx + (1 + s) * x1 - rz * y1 + ry * z1;
  const y2 = ty + rz * x1 + (1 + s) * y1 - rx * z1;
  const z2 = tz - ry * x1 + rx * y1 + (1 + s) * z1;
  // 3. cartesian -> Airy 1830 geodetic
  a = 6377563.396; b = 6356256.909; e2 = 1 - (b * b) / (a * a);
  const p = Math.sqrt(x2 * x2 + y2 * y2);
  phi = Math.atan2(z2, p * (1 - e2));
  for (let i = 0; i < 10; i++) {
    nu = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    phi = Math.atan2(z2 + e2 * nu * Math.sin(phi), p);
  }
  lam = Math.atan2(y2, x2);
  // 4. Transverse Mercator (National Grid)
  const F0 = 0.9996012717, phi0 = 49 * rad, lam0 = -2 * rad, N0 = -100000, E0 = 400000;
  const n = (a - b) / (a + b), n2 = n * n, n3 = n2 * n;
  const sinP = Math.sin(phi), cosP = Math.cos(phi), tanP = Math.tan(phi);
  nu = a * F0 / Math.sqrt(1 - e2 * sinP * sinP);
  const rho = a * F0 * (1 - e2) / Math.pow(1 - e2 * sinP * sinP, 1.5);
  const eta2 = nu / rho - 1;
  const dp = phi - phi0, sp = phi + phi0;
  const M = b * F0 * ((1 + n + 1.25 * n2 + 1.25 * n3) * dp
    - (3 * n + 3 * n2 + 2.625 * n3) * Math.sin(dp) * Math.cos(sp)
    + (1.875 * n2 + 1.875 * n3) * Math.sin(2 * dp) * Math.cos(2 * sp)
    - (35 / 24) * n3 * Math.sin(3 * dp) * Math.cos(3 * sp));
  const I = M + N0, II = nu / 2 * sinP * cosP, III = nu / 24 * sinP * cosP ** 3 * (5 - tanP ** 2 + 9 * eta2);
  const IIIA = nu / 720 * sinP * cosP ** 5 * (61 - 58 * tanP ** 2 + tanP ** 4);
  const IV = nu * cosP, V = nu / 6 * cosP ** 3 * (nu / rho - tanP ** 2);
  const VI = nu / 120 * cosP ** 5 * (5 - 18 * tanP ** 2 + tanP ** 4 + 14 * eta2 - 58 * tanP ** 2 * eta2);
  const dl = lam - lam0;
  const N = I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6;
  const E = E0 + IV * dl + V * dl ** 3 + VI * dl ** 5;
  return { E, N };
}
