// generate-icons.js – run with Node.js to create PNG icons
// Usage: node generate-icons.js
// Requires: canvas (npm install canvas)
// If canvas isn't available, falls back to writing placeholder PNGs via raw bytes

const fs = require('fs');
const path = require('path');

function createSimplePNG(size) {
  // Minimal PNG: dark background with a TV icon shape
  // We'll use the canvas API if available, else a hand-crafted minimal valid PNG
  try {
    const { createCanvas } = require('canvas');
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#1a1a24';
    const r = size * 0.15;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(size, 0, size, size, r);
    ctx.arcTo(size, size, 0, size, r);
    ctx.arcTo(0, size, 0, 0, r);
    ctx.arcTo(0, 0, size, 0, r);
    ctx.closePath();
    ctx.fill();

    // TV icon
    const pad = size * 0.18;
    const tvW = size - pad * 2;
    const tvH = tvW * 0.65;
    const tvX = pad;
    const tvY = size * 0.42 - tvH / 2;

    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = size * 0.06;
    ctx.lineJoin = 'round';

    // Screen rectangle
    ctx.beginPath();
    ctx.roundRect(tvX, tvY, tvW, tvH, size * 0.05);
    ctx.stroke();

    // Antenna
    ctx.beginPath();
    ctx.moveTo(size * 0.38, tvY);
    ctx.lineTo(size * 0.5, tvY - size * 0.12);
    ctx.moveTo(size * 0.62, tvY);
    ctx.lineTo(size * 0.5, tvY - size * 0.12);
    ctx.stroke();

    return canvas.toBuffer('image/png');
  } catch {
    // Return a minimal valid 1x1 transparent PNG if canvas not available
    return Buffer.from([
      0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A, // PNG sig
      0x00,0x00,0x00,0x0D,0x49,0x48,0x44,0x52, // IHDR length + type
      0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x01, // 1x1
      0x08,0x02,0x00,0x00,0x00,0x90,0x77,0x53, // 8-bit RGB + CRC
      0xDE,0x00,0x00,0x00,0x0C,0x49,0x44,0x41, // IDAT
      0x54,0x08,0xD7,0x63,0x1A,0x1A,0x24,0x00, // compressed data (dark pixel)
      0x00,0x00,0x04,0x00,0x01,0x27,0x05,0x1B, // CRC
      0xC8,0x00,0x00,0x00,0x00,0x49,0x45,0x4E, // IEND
      0x44,0xAE,0x42,0x60,0x82               // IEND CRC
    ]);
  }
}

const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir);

[192, 512].forEach(size => {
  const buf = createSimplePNG(size);
  fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), buf);
  console.log(`Created icon-${size}.png`);
});
console.log('Done. If icons look wrong, replace icons/ with your own PNGs.');

