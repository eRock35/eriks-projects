#!/usr/bin/env node
// Draws the PNG icons from the same shapes as public/icon.svg. A phone's
// Home Screen wants PNGs: an iPhone ignores an SVG apple-touch-icon and
// uses a screenshot of the page instead.
//
//   cd challenge && npm ci      (the renderer is the lab's devDependency)
//   node apps/eyeball/tools/build-icons.js
//
//   icon-192.png, icon-512.png   the rounded tile, as the SVG
//   icon-180.png                 full bleed: iOS rounds the corners itself
//   icon-maskable-512.png        full bleed, the drawing inside the middle 80%
//   badge-96.png                 the drawing alone in white, for Android's status bar

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

// An eye whose iris is a pie chart: a white almond, a blue iris with one
// coral slice, and a glint.
const GRAD = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b3fd6"/><stop offset="1" stop-color="#0a6fe0"/></linearGradient></defs>';
const eye = (white, iris, slice, glint) => `<path d="M6 32C13 20.500 22 15.500 32 15.500S51 20.500 58 32C51 43.500 42 48.500 32 48.500S13 43.500 6 32Z" fill="${white}"/>`
  + (iris ? `<circle cx="32" cy="32" r="11.500" fill="${iris}"/><path d="M32 32V20.500A11.500 11.500 0 0 1 42.900 35.700Z" fill="${slice}"/><circle cx="32" cy="32" r="4.300" fill="#101014"/><circle cx="34.300" cy="29.700" r="1.500" fill="${glint}"/>` : '');
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
const art = eye('#fff', '#0a6fe0', '#ff5a45', '#fff');
const tile = svg(`${GRAD}<rect width="64" height="64" rx="14" fill="url(#g)"/>${art}`);
const bleed = svg(`${GRAD}<rect width="64" height="64" fill="url(#g)"/>${art}`);
const maskable = svg(`${GRAD}<rect width="64" height="64" fill="url(#g)"/><g transform="translate(32 32) scale(.76) translate(-32 -32)">${art}</g>`);
// A badge is a stencil: the almond in white with the iris cut out of it.
const badge = svg('<path fill="#fff" fill-rule="evenodd" d="M4 32C12 19 21 13 32 13S52 19 60 32C52 45 43 51 32 51S12 45 4 32ZM32 21.500a10.500 10.500 0 1 0 0 21a10.500 10.500 0 1 0 0-21Z"/><circle cx="32" cy="32" r="5" fill="#fff"/>');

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
