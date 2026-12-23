#!/usr/bin/env node
// Draws the PNG icons from the same shapes as public/icon.svg. A phone's
// Home Screen wants PNGs: an iPhone ignores an SVG apple-touch-icon and
// uses a screenshot of the page instead.
//
//   cd challenge && npm ci      (the renderer is the lab's devDependency)
//   node apps/overhead/tools/build-icons.js
//
//   icon-192.png, icon-512.png   the rounded tile, as the SVG
//   icon-180.png                 full bleed: iOS rounds the corners itself
//   icon-maskable-512.png        full bleed, the drawing inside the middle 80%
//   badge-96.png                 the drawing alone in white, for Android's status bar

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const VIOLET = '#9747ff';
const glyph = (color) => `<path d="M13 45a19 19 0 0 1 38 0" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/><path d="M10 51h44" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/><circle cx="41" cy="20" r="5" fill="${color}"/>`;
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
const tile = svg(`<rect width="64" height="64" rx="14" fill="${VIOLET}"/>${glyph('#fff')}`);
const bleed = svg(`<rect width="64" height="64" fill="${VIOLET}"/>${glyph('#fff')}`);
const maskable = svg(`<rect width="64" height="64" fill="${VIOLET}"/><g transform="translate(32 34) scale(.74) translate(-32 -34)">${glyph('#fff')}</g>`);
const badge = svg(`<g transform="translate(32 34) scale(1.12) translate(-32 -35)">${glyph('#fff')}</g>`);

const out = path.join(__dirname, '..', 'public');
function draw(name, source, size) {
  const png = new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng();
  fs.writeFileSync(path.join(out, name), png);
  console.log(`${name}: ${png.length} bytes`);
}
// The SVG the page links is written from the same shapes, so the two cannot drift.
fs.writeFileSync(path.join(out, 'icon.svg'), `${tile}\n`);
draw('icon-192.png', tile, 192);
draw('icon-512.png', tile, 512);
draw('icon-180.png', bleed, 180);
draw('icon-maskable-512.png', maskable, 512);
draw('badge-96.png', badge, 96);
