import { getMachine, type Machine } from './machine-guides';
import {
  BUILTIN_MATERIALS,
  DEFAULT_CUT_SETTINGS,
  materialForSettings,
  selectMaterial,
  type CutSettings,
} from './cut-settings';
import { libraryMaterials, readMaterialLibrary } from './material-library';
import { newDesign, newElement, renderStickerDesign, type StickerDesign } from './sticker-design';
import {
  appendSticker,
  newStickerProject,
  validateStickerProject,
  type StickerProject,
} from './stickers';
import { readLocalSetting } from './storage';

export type SetupProgress = { phase: 'download' | 'unpack'; done: number; total: number };
export type SetupStatus = {
  engine: boolean;
  key: boolean;
  /** False when no desktop keyring could keep the key for next time. */
  keySaved: boolean;
  bluetooth: 'on' | 'off' | 'missing';
  quick: 'on' | 'off' | 'unavailable';
  progress: SetupProgress | null;
};
export type SetupApi = {
  status: () => Promise<SetupStatus>;
  /** Refused unless the user agreed to go on after reading about Cricut's terms. */
  getEngine: (agreed: boolean) => Promise<SetupStatus>;
  cancelEngine: () => Promise<void>;
  signIn: (agreed: boolean) => Promise<SetupStatus>;
  turnOnBluetooth: () => Promise<SetupStatus>;
  speedUp: () => Promise<SetupStatus>;
  onChanged: (callback: () => void) => () => void;
  onProgress: (callback: (progress: SetupProgress | null) => void) => () => void;
};

export const SETUP_STEPS = ['engine', 'account', 'speed', 'connect'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The step to show next. Everything before it is done or was skipped. */
export function nextSetupStep(
  status: SetupStatus,
  { skippedSpeed = false, connected = false } = {},
): SetupStep | 'done' {
  if (!status.engine) return 'engine';
  if (!status.key) return 'account';
  if (status.quick === 'off' && !skippedSpeed) return 'speed';
  return connected ? 'done' : 'connect';
}

/** Electron puts its own words in front of every error from the main process. */
export function setupError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
}

/** Keep a matching material. Otherwise pick the one a new user of this machine needs. */
export function settingsForMachine(settings: CutSettings, machine: Machine): Partial<CutSettings> {
  const family = getMachine(machine).machineFamily;
  const current = materialForSettings(settings).machineId;
  const joy = getMachine('joy-2').machineFamily;
  if (current === family || (machine !== 'joy-2' && current !== joy)) return {};
  if (machine !== 'joy-2') return { ...DEFAULT_CUT_SETTINGS, cutProfile: undefined };
  let materials = BUILTIN_MATERIALS;
  try {
    materials = libraryMaterials(readMaterialLibrary());
  } catch {
    // Built-in materials remain available when the saved library cannot be read.
  }
  return selectMaterial(materials.find((p) => p.id === 'joy-2-smart-vinyl')!);
}

const PREFERRED = 'skarix-preferred-machine';
export function preferJoy2() {
  try {
    localStorage.setItem(PREFERRED, 'joy-2');
  } catch {}
}
/** New projects start with the machine that was set up on this computer. */
export function withPreferredMachine(project: StickerProject): StickerProject {
  let preferred: string | null = null;
  try {
    preferred = readLocalSetting(PREFERRED);
  } catch {}
  return preferred === 'joy-2' ? forJoy2(project) : project;
}
function forJoy2(project: StickerProject): StickerProject {
  return validateStickerProject({
    ...project,
    machine: 'joy-2',
    settings: { ...project.settings, ...settingsForMachine(project.settings, 'joy-2') },
  });
}

/** A small heart has curves and sharp corners, enough to judge depth and peeling. */
export function testCutDesign(): StickerDesign {
  const design = newDesign(25, 25);
  const heart = (name: string, operation: 'print' | 'cut') => ({
    ...newElement('shape', design),
    name,
    shape: 'heart' as const,
    operation,
    fill: '#e5738a',
    // The curves reach slightly past the shape's own box.
    x: 1,
    y: 1,
    width: 23,
    height: 23,
  });
  // The printed heart only makes the design visible in the editor.
  design.elements = [heart('Heart', 'print'), heart('Cut line', 'cut')];
  return design;
}
export async function createTestCut(render = renderStickerDesign): Promise<StickerProject> {
  const design = testCutDesign();
  const id = crypto.randomUUID();
  const project = {
    ...newStickerProject(),
    name: 'Joy 2 test cut',
    artwork: [{ id, name: 'Heart', image: await render(design), design }],
  };
  return forJoy2(appendSticker(project, id, { width: 25, height: 25 }));
}
