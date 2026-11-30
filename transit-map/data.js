// Fake network for the demo: the Montreux Riviera at the east end of Lake Geneva.
// Coordinates are [lon, lat] and only roughly follow the real roads and rails.

export const LINES = [
  {
    id: 'L14', name: 'Line 14', label: 'Vevey – Aigle', mode: 'bus',
    color: '#d9c84a', dash: null, width: 4,
    path: [[6.8430,46.4600],[6.8580,46.4545],[6.8760,46.4470],[6.8920,46.4390],[6.9020,46.4350],[6.9100,46.4330],[6.9160,46.4290],[6.9195,46.4240],[6.9240,46.4190],[6.9270,46.4140],[6.9285,46.4060],[6.9280,46.3985],[6.9310,46.3880],[6.9310,46.3800],[6.9300,46.3700],[6.9300,46.3608],[6.9420,46.3480],[6.9590,46.3320],[6.9706,46.3178]],
    stops: ['vevey', 'clarens', 'montreux', 'territet', 'chillon', 'villeneuve', 'roche', 'aigle'],
    vehicles: [4120, 4121, 4122, 4123],
  },
  {
    id: 'L7', name: 'Line 7', label: 'Villeneuve – St-Gingolph', mode: 'bus',
    color: '#f2f2ee', dash: [2, 1.6], width: 3,
    path: [[6.9280,46.3985],[6.9200,46.3930],[6.9100,46.3870],[6.9000,46.3820],[6.8850,46.3800],[6.8700,46.3810],[6.8590,46.3830],[6.8400,46.3870],[6.8200,46.3905],[6.8050,46.3920]],
    stops: ['villeneuve', 'noville', 'bouveret', 'gingolph'],
    vehicles: [2071, 2072],
  },
  {
    id: 'L3', name: 'Line 3', label: 'Montreux – Rochers-de-Naye', mode: 'cog',
    color: '#e98a4f', dash: null, width: 3.5,
    path: [[6.9100,46.4330],[6.9180,46.4335],[6.9255,46.4325],[6.9310,46.4340],[6.9370,46.4330],[6.9450,46.4300],[6.9550,46.4280],[6.9650,46.4300],[6.9765,46.4316]],
    stops: ['montreux', 'glion', 'caux', 'naye'],
    vehicles: [301, 302],
  },
  {
    id: 'L21', name: 'Line 21', label: 'Aigle – Leysin', mode: 'bus',
    color: '#5cc8d6', dash: [2, 1.6], width: 3,
    path: [[6.9706,46.3178],[6.9800,46.3220],[6.9850,46.3290],[6.9950,46.3270],[7.0000,46.3340],[6.9960,46.3380],[7.0050,46.3400],[7.0115,46.3420]],
    stops: ['aigle', 'fontaney', 'leysin'],
    vehicles: [2110, 2111],
  },
  {
    id: 'F1', name: 'Ferry', label: 'Vevey – Le Bouveret', mode: 'ferry',
    color: '#8fb4ff', dash: [0.6, 1.6], width: 2.5,
    path: [[6.8430,46.4590],[6.8700,46.4420],[6.9060,46.4300],[6.9230,46.4130],[6.9000,46.4000],[6.8590,46.3870]],
    stops: ['vevey', 'montreux', 'chillon', 'bouveret'],
    vehicles: [9001],
  },
];

export const STOPS = {
  vevey:      { name: 'Vevey Gare',        at: [6.8430,46.4600] },
  clarens:    { name: 'Clarens',           at: [6.8920,46.4390] },
  montreux:   { name: 'Montreux Central Station', at: [6.9100,46.4330], hub: true },
  territet:   { name: 'Territet',          at: [6.9195,46.4240] },
  chillon:    { name: 'Château de Chillon', at: [6.9270,46.4140] },
  villeneuve: { name: 'Villeneuve',        at: [6.9280,46.3985], hub: true },
  roche:      { name: 'Roche',             at: [6.9300,46.3608] },
  aigle:      { name: 'Aigle Gare',        at: [6.9706,46.3178], hub: true },
  noville:    { name: 'Noville',           at: [6.9000,46.3820] },
  bouveret:   { name: 'Le Bouveret',       at: [6.8590,46.3830] },
  gingolph:   { name: 'Saint-Gingolph',    at: [6.8050,46.3920] },
  glion:      { name: 'Glion',             at: [6.9255,46.4325] },
  caux:       { name: 'Caux',              at: [6.9370,46.4330] },
  naye:       { name: 'Rochers-de-Naye',   at: [6.9765,46.4316] },
  fontaney:   { name: 'Fontaney',          at: [7.0000,46.3340] },
  leysin:     { name: 'Leysin',            at: [7.0115,46.3420] },
};

export const VIEW = { center: [6.912, 46.392], zoom: 11.4, pitch: 58, bearing: 18 };
