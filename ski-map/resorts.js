// The resorts on the map, shared by the map (app.js) and the dashboard (dashboard/).
// One map, several resorts, each at its own address: /ski-map/ for the first, /ski-map/<id>/ for the rest
// (pages written by scripts/ski_map_pages.py). Old ?resort=<id> links still work.
// One map, several resorts. Data: OpenStreetMap via scripts/osm_pistes.py. `view` is optional:
// without it the camera frames the resort's runs and looks up its longest lift.
export const RESORTS = [
  { id: 'bukovel', name: 'Bukovel', file: './pistes.geojson', view: { center: [24.396, 48.361], zoom: 13.2, pitch: 60, bearing: 160 },
    links: [['Ski passes & prices', 'https://bukovel.com/en/skipass'], ['Live webcams', 'https://bukovel.com/en/cams'], ['Official website', 'https://bukovel.com/en']],
    // Route targets besides runs: places at a lift's bottom or top station, and the two main parkings as OpenStreetMap names them.
    liftPlaces: [
      { name: 'Centre', lift: '2', end: 'bottom' },
      { name: 'Hora Dovha', lift: '12', end: 'top' },
    ],
    places: [
      { name: 'Parking №1', at: [24.41785, 48.35331] },
      { name: 'Parking №2', at: [24.40826, 48.35971] },
    ],
    // Resort webcams, as listed on bukovel.com/en/cams (snapshot images refresh there; the live stream opens on their site).
    cams: [
      { name: 'Lift 5, top station', at: [24.385083, 48.361277], url: 'https://bukovel.com/en/cams/vitiag-5', img: 'https://bukovel.com/media/cams_th/08_full.jpg' },
      { name: 'Lake of Youth', at: [24.403516, 48.368523], url: 'https://bukovel.com/en/cams/kolesu-ogliadu-baseini-akvaparku', img: 'https://bukovel.com/media/cams_th/28_full.jpg' },
    ] },
  { id: 'drahobrat', name: 'Drahobrat', file: './resorts/drahobrat.geojson',
    about: 'Lifts here belong to several hotels and operators, so there is no single official site or ski pass.',
    links: [['Snow forecast', 'https://www.snow-forecast.com/resorts/Drahobrat']] },
  { id: 'goro', name: 'GORO', file: './resorts/goro.geojson', note: 'GORO Mountain Resort is under construction. The map shows what OpenStreetMap has today.',
    about: 'Being built on the old Zakhar Berkut slopes near Slavske. No ski passes on sale yet.',
    links: [['Official website', 'https://www.gororesort.com/en.html'], ['About the project', 'https://okko-group.com.ua/en/companies/goro-mountain-resort']] },
  { id: 'plai', name: 'Plai', file: './resorts/plai.geojson',
    links: [['Official website', 'https://plai.com.ua/']] },
  { id: 'pylypets', name: 'Pylypets', file: './resorts/pylypets.geojson',
    about: 'Lifts here belong to several hotels and operators, so there is no single official site or ski pass.',
    links: [['Snow forecast', 'https://www.snow-forecast.com/resorts/Pylypets']] },
];

// The address of a resort's map page.
export const resortPath = (r) => (r === RESORTS[0] ? '/ski-map/' : `/ski-map/${r.id}/`);
