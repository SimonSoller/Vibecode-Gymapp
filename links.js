// Links from an exercise to pages that show how it is done. Pure.

const WIKI = 'https://musclewiki.com/de-de';

export const normalizeName = (name) => name.normalize().toLowerCase().trim().replace(/\s+/g, ' ');

// Exercise names per page, as spelled by MuscleWiki (including "parralel").
const PAGES = {
  'machine-leg-press': ['beinpresse (maschine)', 'beinpresse'],
  'machine-single-leg-leg-press': ['einbeiniges beinpressen'],
  'machine-crunch': ['crunch (maschine)', 'crunch (machine)'],
  'glute-ham-raise': ['glute ham raise'],
  'machine-assisted-pull-up': ['klimmzug (unterstützt)', 'klimmzug mit unterstützung'],
  'machine-reverse-fly': ['reverse fliegende'],
  'machine-seated-cable-row': ['kabelrudern', 'seated cable row - v grip (cable)', 'seated cable row - bar grip'],
  'machine-plate-loaded-incline-chest-press': ['schräge brustpresse (maschine)', 'schräge brustpresse (gewichtsblock)'],
  'machine-chest-press': ['brustpresse (maschine)', 'chest press (machine)'],
  'machine-front-military-press': ['schulterdrücken (maschine)'],
  'machine-overhand-overhead-press': ['seated shoulder press (machine)'],
  'dumbbell-overhead-press': ['overhead press (dumbbell)'],
  'dumbbell-lateral-raise': ['seitheben (kh)'],
  'dumbbell-single-leg-calf-raise': ['wadenheben einbeinig'],
  'machine-standing-calf-raises': ['wadenheben stehend'],
  'machine-seated-calf-raises': ['seated calf raise'],
  'machine-45-degree-back-extension': ['hyperextension'],
  'machine-pec-fly': ['fliegende (maschine)', 'butterfly (pec deck)'],
  'machine-glute-kickback': ['kick nach hinten (gerät)'],
  'machine-hip-abduction': ['hüftabduktion'],
  'machine-hip-adduction': ['hüftadduktion'],
  'machine-pulldown': ['latzug (kabel)', 'lat pulldown (cable)'],
  'machine-hamstring-curl': ['liegendes beinbeugen (maschine)', 'lying leg curl (machine)'],
  'machine-plate-loaded-row': ['iso-lateral row (machine)', 'rudern sitzend (maschine)'],
  'cable-bar-pushdown': ['triceps pushdown'],
  'parralel-bar-dips': ['triceps dip'],
  'ez-bar-curl': ['ez bar biceps curl'],
  'dumbbell-curl': ['bizepscurl'],
  'machine-hack-squat': ['squat (machine)'],
  'barbell-squat': ['kniebeuge'],
  'dumbbell-romanian-deadlift': ['romanian deadlift (dumbbell)'],
  'push-up': ['liegestütz'],
  'forearm-plank': ['unterarmstütz'],
};

export const SLUGS = new Map(Object.entries(PAGES).flatMap(([slug, names]) => names.map((name) => [name, slug])));

/** The page of exactly this exercise, or the start page: unknown names are not guessed. */
export function muscleWikiUrl(name) {
  const slug = SLUGS.get(normalizeName(name));
  return slug ? `${WIKI}/exercise/${slug}` : WIKI;
}

export const videoUrl = (name) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} Ausführung`)}`;
