// SAMPLE DATA - for tests and for running Overhead with no network
// (OVERHEAD_SAMPLE_FEEDS=1, refused on Cloud Run). Nothing here is a real
// forecast: the orbits are plausible element sets for the ISS, Tiangong and
// Hubble at a made-up epoch, the other bright satellites are generated, the
// launches are invented and the clouds are a smooth made-up curve. The page
// shows "Sample data" whenever any of it is used.

const EPOCH = '2026-12-22T12:00:00.000000';

function rec(o) {
  return {
    OBJECT_NAME: o.name,
    OBJECT_ID: o.intl,
    EPOCH: o.epoch || EPOCH,
    MEAN_MOTION: String(o.mm),
    ECCENTRICITY: String(o.ecc),
    INCLINATION: String(o.inc),
    RA_OF_ASC_NODE: String(o.raan),
    ARG_OF_PERICENTER: String(o.argp),
    MEAN_ANOMALY: String(o.ma),
    EPHEMERIS_TYPE: '0',
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: String(o.id),
    ELEMENT_SET_NO: '999',
    REV_AT_EPOCH: '1000',
    BSTAR: String(o.bstar || 0.00015),
    MEAN_MOTION_DOT: String(o.ndot || 0.00008),
    MEAN_MOTION_DDOT: '0',
  };
}

const STATIONS = [
  rec({ name: 'ISS (ZARYA)', intl: '1998-067A', id: 25544, mm: 15.5012, ecc: 0.0004, inc: 51.6337, raan: 225, argp: 64.5, ma: 100, bstar: 0.00021, ndot: 0.00011 }),
  rec({ name: 'CSS (TIANHE)', intl: '2021-035A', id: 48274, mm: 15.6031, ecc: 0.0006, inc: 41.4669, raan: 210.8, argp: 12.3, ma: 140.1, bstar: 0.00024, ndot: 0.00013 }),
  rec({ name: 'PROGRESS MS-31', intl: '2025-158A', id: 64000, mm: 15.5012, ecc: 0.0004, inc: 51.6337, raan: 225, argp: 64.5, ma: 99.9 }),
];

// The bright ones: Hubble, then a spread of generated low orbits so the live
// sky has something moving in it.
const VISUAL = [rec({ name: 'HST', intl: '1990-037B', id: 20580, mm: 15.3012, ecc: 0.0002, inc: 28.4706, raan: 330.4, argp: 80.2, ma: 20.9 })];
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const INCS = [98.2, 97.6, 82.5, 74.0, 71.0, 65.8, 53.0, 51.6, 86.4, 99.1];
for (let i = 0; i < 40; i++) {
  VISUAL.push(rec({
    name: `SAMPLE SAT ${String(i + 1).padStart(2, '0')}`,
    intl: `2001-${String(100 + i).padStart(3, '0')}A`,
    id: 90000 + i,
    mm: (14.2 + rnd() * 1.1).toFixed(6),
    ecc: (rnd() * 0.004).toFixed(7),
    inc: INCS[i % INCS.length],
    raan: (rnd() * 360).toFixed(4),
    argp: (rnd() * 360).toFixed(4),
    ma: (rnd() * 360).toFixed(4),
    bstar: 0.00005,
    ndot: 0.000001,
  }));
}

/** Upcoming launches, invented, placed relative to `now`. One is a night
 *  launch from Cape Canaveral, so the "can you see it" path is exercised. */
function launches(now) {
  const at = (hours, hourUtc) => {
    const d = new Date(now + hours * 3600000);
    if (hourUtc !== undefined) d.setUTCHours(hourUtc, 12, 0, 0);
    return d.toISOString();
  };
  const cape = { pad: 'Space Launch Complex 40', place: 'Cape Canaveral SFS, FL, USA', lat: 28.5618, lon: -80.5772 };
  const ksc = { pad: 'Launch Complex 39A', place: 'Kennedy Space Center, FL, USA', lat: 28.6083, lon: -80.6041 };
  const vsfb = { pad: 'Space Launch Complex 4E', place: 'Vandenberg SFB, CA, USA', lat: 34.632, lon: -120.611 };
  const mahia = { pad: 'Launch Complex 1B', place: 'Rocket Lab Launch Complex 1, Mahia Peninsula, New Zealand', lat: -39.2615, lon: 177.8649 };
  const base = (id, o) => ({ id: `sample-${id}`, precision: 'Minute', windowEnd: null, status: 'Go', statusName: 'Go for Launch', watch: null, orbit: 'Low Earth Orbit', ...o });
  return [
    base('1', { name: 'Falcon 9 Block 5 | Sample Starlink Group', net: at(30, 1), provider: 'SpaceX', rocket: 'Falcon 9 Block 5', mission: 'Sample Starlink Group', missionText: 'Sample data: a batch of broadband satellites to low Earth orbit.', ...cape }),
    base('2', { name: 'Electron | Sample Mission', net: at(52), provider: 'Rocket Lab', rocket: 'Electron', mission: 'Sample Mission', missionText: 'Sample data: a small Earth-observation satellite.', ...mahia }),
    base('3', { name: 'Falcon 9 Block 5 | Sample Transporter', net: at(77), provider: 'SpaceX', rocket: 'Falcon 9 Block 5', mission: 'Sample Transporter', orbit: 'Sun-Synchronous Orbit', missionText: 'Sample data: a rideshare of dozens of small satellites.', ...vsfb }),
    base('4', { name: 'New Glenn | Sample Payload', net: at(130, 16), provider: 'Blue Origin', rocket: 'New Glenn', mission: 'Sample Payload', status: 'TBC', statusName: 'To Be Confirmed', missionText: 'Sample data: a heavy payload to medium Earth orbit.', orbit: 'Medium Earth Orbit', ...ksc }),
    base('5', { name: 'Falcon Heavy | Sample Probe', net: at(220, 2), provider: 'SpaceX', rocket: 'Falcon Heavy', mission: 'Sample Probe', status: 'TBD', statusName: 'To Be Determined', precision: 'Day', missionText: 'Sample data: a probe sent out of Earth orbit.', orbit: 'Heliocentric', ...ksc }),
  ];
}

/** Hourly cloud cover for three days from the start of today (UTC), as
 *  [hourStartMs, percent]. A smooth made-up curve: clear evenings, cloudy
 *  mornings, with the third evening overcast. */
function clouds(now) {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  const out = [];
  for (let h = 0; h < 72; h++) {
    const t = d.getTime() + h * 3600000;
    const hourUtc = h % 24;
    let cc = 35 + 30 * Math.sin(((hourUtc - 9) / 24) * 2 * Math.PI);
    if (h >= 48 + 20 || (h >= 48 && h < 52)) cc = 92;
    out.push([t, Math.max(0, Math.min(100, Math.round(cc)))]);
  }
  return out;
}

module.exports = { omm: { STATIONS, VISUAL }, launches, clouds, EPOCH };
