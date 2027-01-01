# Catch Log

A personal fishing log for your phone: catches, photos, saved spots and a map. It works offline, apart from the map images.

Catches, photos and spots are stored only in the browser on your device, never in this repository. The river guide is a private file you load in the Backup tab; do not commit it, because this repository can be public. Use the Backup tab to save a copy.

Plain HTML, CSS and JavaScript with no build step. Serve the folder over https (or localhost) to run it.

**When you change any file, raise `VERSION` in `sw.js`**, or phones will keep the old copy.

Depths (`depth/`) are built from two NOAA NCEI models: British Columbia 3 arc-second (2013) and, inside Barkley Sound, Barkley Sound 1 arc-second (2016). They are blended onto one 3 arc-second grid. Parts are interpolated between soundings, so they are approximate and **not for navigation**.

Tides: Canadian Hydrographic Service. Marine forecast and river gauges: Environment and Climate Change Canada.

Maps: [Leaflet](https://leafletjs.com) (`vendor/`, license in `vendor/LICENSE`) and [OpenStreetMap](https://www.openstreetmap.org/copyright).
