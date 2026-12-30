import { createRoot } from 'react-dom/client';
import PrintCutWorkflow from '../src/components/PrintCutWorkflow';
import { DISCONNECTED_CUTTER, type CutterState } from '../src/lib/cutter';
import { newDesign, newElement } from '../src/lib/sticker-design';
import { appendSticker, newStickerProject } from '../src/lib/stickers';

async function waitFor(test: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error(message);
}

export async function run() {
  const design = newDesign(40, 40);
  design.elements = [
    { ...newElement('line', design), operation: 'cut' },
    { ...newElement('shape', design), shape: 'diamond', operation: 'cut' },
  ];
  const initial = newStickerProject();
  initial.machine = 'joy-2';
  initial.settings.cutMaterial = 'joy-2-smart-vinyl';
  initial.artwork = [{ id: 'tag', name: 'Tag', image: '', design }];
  const project = appendSticker(initial, 'tag');
  const original = window.skarix;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const connected: CutterState = {
    ...DISCONNECTED_CUTTER,
    supported: true,
    machine: project.machine,
    transport: 'ble',
    encrypted: true,
    status: 'connected',
    capabilities: { ...DISCONNECTED_CUTTER.capabilities, cut: true },
  };
  const unexpected = async () => {
    throw Error('Unexpected cutter action');
  };
  const jobs: [string, number, boolean][] = [];
  let connection = '',
    resumed = false;
  window.skarix = {
    platform: 'win32',
    cutter: {
      state: async () => ({ ...DISCONNECTED_CUTTER, supported: true }),
      onState: () => () => {},
      keyStatus: async () => ({ available: true }),
      connectSaved: async (transport, machine) => {
        connection = `${machine}/${transport}`;
        return connected;
      },
      cutSheet: async (...args) => {
        jobs.push(args);
        return {
          ...connected,
          status: 'cutting',
          phase: 'paused',
          message: 'Insert the Joy blade.',
        };
      },
      resume: async () => {
        resumed = true;
        return { ...connected, status: 'cutting', phase: 'cutting' };
      },
      connect: unexpected,
      disconnect: unexpected,
      forgetKey: unexpected,
      home: unexpected,
      cancel: unexpected,
      pause: unexpected,
    },
  };
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const ready = () => host.querySelector<HTMLInputElement>('.cutter-test input[type="checkbox"]');
  try {
    root.render(
      <PrintCutWorkflow
        kind="stickers"
        machine={project.machine}
        count={1}
        generated
        generatedInput={{ kind: 'stickers', project }}
        paper={project.settings.paper}
        jobKey="joy"
        prepareLabel="Prepare"
        onPrepare={unexpected}
        cutSettings={project.settings}
        onCutSettingsChange={unexpected}
      />,
    );
    await waitFor(() => ready()?.disabled === false, 'Joy 2 connection missing');
    const transport = host.querySelector<HTMLSelectElement>(
      '[aria-label="Cutter connection type"]',
    );
    if (connection !== 'joy-2/ble' || transport?.value !== 'ble' || transport.options.length !== 1)
      throw Error('Joy 2 requires Bluetooth LE');
    if (
      host.querySelectorAll('.joy-preview svg path').length !== 2 ||
      !button('Start job')?.disabled
    )
      throw Error('Joy 2 must preview both paths and require confirmation');
    ready()!.click();
    await waitFor(
      () => button('Start job')?.disabled === false,
      'Confirmation did not enable start',
    );
    const operation = host.querySelector('option[value="mixed"]')!.closest('select')!;
    operation.value = 'mixed';
    operation.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(
      () => !ready()?.checked && button('Start job')?.disabled,
      'Changing operations must clear readiness',
    );
    const paths = host.querySelectorAll('.joy-preview svg path');
    if (paths[0].getAttribute('stroke') === paths[1].getAttribute('stroke') || jobs.length)
      throw Error('Mixed preview must distinguish tools before dispatch');
    ready()!.click();
    await waitFor(() => button('Start job')?.disabled === false, 'Mixed job not ready');
    button('Start job')!.click();
    await waitFor(
      () => button('Resume')?.disabled === false && operation.disabled,
      'Tool change must lock the job and offer Resume',
    );
    const [text, index, confirmed] = jobs[0];
    const job = JSON.parse(text);
    if (
      jobs.length !== 1 ||
      index !== 0 ||
      !confirmed ||
      job.kind !== 'skarix-matless-job' ||
      job.machine !== 'joy-2' ||
      job.registrationMode !== 'none' ||
      job.contours.length !== 2 ||
      job.contours[0].closed ||
      job.contours[0].tool !== 'pen' ||
      !job.contours[1].closed ||
      job.contours[1].tool !== 'blade'
    )
      throw Error('Unexpected matless draw and cut job');
    button('Resume')!.click();
    await waitFor(() => resumed && button('Pause'), 'Tool change did not resume');
    return [
      'PASS Joy 2 previews, confirms and sends a mixed matless job over BLE and resumes after a tool change',
    ];
  } finally {
    root.unmount();
    host.remove();
    window.skarix = original;
  }
}
