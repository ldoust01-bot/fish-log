# Catch Log

A personal fishing log for your phone: catches, photos, saved spots and a map. It works offline, apart from the map images.

Catches, photos and spots are stored only in the browser on your device, never in this repository. The river guide is a private file you load in the Backup tab; do not commit it, because this repository can be public. Use the Backup tab to save a copy.

Plain HTML, CSS and JavaScript with no build step. Serve the folder over https (or localhost) to run it.

**When you change any file, raise `VERSION` in `sw.js`**, or phones will keep the old copy.

Depths (`depth/`) come from three NOAA NCEI models: Port Alberni 1/3 arc-second (2016), Barkley Sound 1 arc-second (2016) and British Columbia 3 arc-second (2013). `fine` covers Barkley Sound and Alberni Inlet on a 1 arc-second grid; `wide` covers Tofino and offshore on a 3 arc-second grid. Much of this is interpolated between soundings, so it is approximate and **not for navigation**. In `fine`, places where two models differ by more than 15 m and 20 percent are stored as negative numbers and the app says so.

A private depth file built from Canadian Hydrographic Service NONNA data can be loaded in the Backup tab. Its licence does not allow passing the data on, so **never commit it**.

Place names (`depth/names.json`): BC Geographic Names, Open Government Licence - British Columbia.

Tides: Canadian Hydrographic Service. Marine forecast and river gauges: Environment and Climate Change Canada.

Maps: [Leaflet](https://leafletjs.com) (`vendor/`, license in `vendor/LICENSE`) and [OpenStreetMap](https://www.openstreetmap.org/copyright).
