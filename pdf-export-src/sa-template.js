// SA Residential Tenancy "Inspection Sheet" (Consumer and Business Services, July 2024).
// Sections and items in the same order as the paper form. Every section ends with
// OTHER plus a FURTHER COMMENTS row, which the export adds itself.

const ROOM = ['BUILT-INS', 'FLOOR/COVERING', 'BLINDS/CURTAINS', 'WALLS/DOORS',
  'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES'];
const OUTBUILDING = ['FLOOR', 'WALLS/DOORS', 'WINDOWS/SCREENS', 'SHELVES',
  'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES'];

export const CONDITION_CODES = {
  C: 'Clean', D: 'Dirty', F: 'Fair', G: 'Good',
  B: 'Broken/Damaged', S: 'Scratched/Marked', N: 'Not working',
};

const raw = [
  ['kitchen', 'KITCHEN', ['STOVE TOP', 'GRILLER', 'OVEN', 'SINK/DISPOSAL UNIT', 'CUPBOARDS/DRAWERS',
    'BENCH TOPS', 'EXHAUST FAN/VENT', 'FLOOR/COVERING', 'BLINDS/CURTAINS', 'WALLS/DOORS',
    'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES', 'DISH WASHER']],
  ['bathroom', 'BATHROOM', ['BATH/SPA', 'BASIN/VANITY', 'SHOWER RECESS', 'SHOWER SCREEN/CURTAIN',
    'MIRROR', 'TOWEL RAIL/SOAP HOLDER', 'EXHAUST FAN/VENT', 'FLOOR/COVERING', 'BLINDS/CURTAINS',
    'WALLS/DOORS', 'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES',
    'SHOWER HEAD/ROSE']],
  ['toilet', 'TOILET', ['BOWL', 'SEAT', 'CISTERN', 'EXHAUST FAN/VENT', 'FLOOR/COVERING',
    'BLINDS/CURTAINS', 'WALLS/DOORS', 'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS',
    'POWERPOINTS/SWITCHES']],
  ['laundry', 'LAUNDRY', ['TROUGH', 'CUPBOARD/S', 'EXHAUST FAN/VENT', 'FLOOR/COVERING',
    'BLINDS/CURTAINS', 'WALLS/DOORS', 'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS',
    'POWERPOINTS/SWITCHES']],
  ['bedroom1', 'BEDROOM 1', ROOM],
  ['ensuite', 'ENSUITE', ['BASIN/VANITY/MIRROR', 'SHOWER RECESS', 'SHOWER SCREEN/CURTAIN',
    'TOWEL RAIL/SOAP HOLDER', 'TOILET BOWL', 'TOILET SEAT', 'CISTERN', 'EXHAUST FAN/VENT',
    'FLOOR/COVERING', 'BLINDS/CURTAINS', 'WALLS/DOORS', 'WINDOWS/SCREENS', 'SHOWER HEAD/ROSE',
    'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES']],
  ['bedroom2', 'BEDROOM 2', ROOM],
  ['bedroom3', 'BEDROOM 3', ROOM],
  ['lounge', 'LOUNGE ROOM', ['HEATING SYSTEM', 'FLOOR/COVERING', 'BLINDS/CURTAINS', 'WALLS/DOORS',
    'WINDOWS/SCREENS', 'CEILING/LIGHT FITTINGS', 'POWERPOINTS/SWITCHES']],
  ['other1', 'OTHER ROOM 1', ROOM],
  ['other2', 'OTHER ROOM 2', ROOM],
  ['exterior', 'EXTERIOR', ['LETTERBOX', 'EXTERNAL AWNINGS', 'SECURITY/SCREEN DOORS',
    'CONCRETE FOOTPATHS', 'GARDEN (FRONT)', 'LAWN (FRONT)', 'GARDEN (BACK)', 'LAWN (BACK)',
    'GARDEN HOSE/FITTINGS', 'WATERING SYSTEM', 'DRIVEWAY', 'TELEVISION ANTENNA', 'WATER SOFTENER',
    'CLOTHESLINE', 'GARBAGE BIN', 'GUTTERS']],
  ['garage', 'GARAGE/CARPORT', OUTBUILDING],
  ['shed', 'SHED', OUTBUILDING],
  ['general', 'GENERAL', ['SMOKE DETECTORS', 'SECURITY SYSTEM', 'REMOTE CONTROLS', 'ROLLER SHUTTERS']],
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const SA_TEMPLATE = raw.map(([id, name, items]) => ({
  id,
  name,
  items: [...items, 'OTHER'].map((n) => ({ id: `${id}.${slug(n)}`, name: n })),
}));

const emptySide = () => ({ l: [], t: [], comment: '', photos: [] });

/** A blank report built from the template, in the shape buildInspectionPdf expects. */
export function blankReport() {
  const sig = () => ({ name: '', image: null, date: '' });
  return {
    address: '', postcode: '',
    commencement: { date: '', waterReadingKL: '', keysProvided: '', manualsProvided: false,
      brochureProvided: false, landlordSignature: sig(), tenantSignature: sig() },
    termination: { date: '', waterReadingKL: '', landlordSignature: sig(), tenantSignature: sig() },
    sections: SA_TEMPLATE.map((s) => ({
      id: s.id, name: s.name,
      items: s.items.map((i) => ({ ...i, commencement: emptySide(), termination: emptySide() })),
      furtherComments: { commencement: '', termination: '' },
    })),
  };
}
