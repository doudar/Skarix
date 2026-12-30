import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import PrintCutWorkflow from '../src/components/PrintCutWorkflow';
import { DISCONNECTED_CUTTER, type CutterState } from '../src/lib/cutter';
import { newDesign, newElement } from '../src/lib/sticker-design';
import { appendSticker, newStickerProject } from '../src/lib/stickers';

async function waitFor(test: () => unknown, message: string) {
  for (let i = 0; i < 250; i++) {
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
    capabilities: { ...DISCONNECTED_CUTTER.capabilities, cut: true, registrationScan: true },
  };
  const unexpected = async () => {
    throw Error('Unexpected cutter action');
  };
  const jobs: [string, number, boolean][] = [];
  let notify: (state: CutterState) => void = unexpected;
  let connection = '',
    resumed = false;
  window.skarix = {
    platform: 'win32',
    cutter: {
      state: async () => ({ ...DISCONNECTED_CUTTER, supported: true }),
      onState: (callback) => {
        notify = callback;
        return () => {
          notify = unexpected;
        };
      },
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
    if (!button('Print Then Cut')?.matches(':disabled')) throw Error('Active job must lock modes');
    notify(connected);
    await waitFor(() => !button('Print Then Cut')?.matches(':disabled'), 'Mode stayed locked');

    function Stickers() {
      const [value, setValue] = useState(() => {
        const p = newStickerProject();
        const canvas = document.createElement('canvas');
        canvas.getContext('2d')!.fillRect(0, 0, 70, 145);
        p.machine = 'joy-2';
        Object.assign(p.settings, {
          cutMaterial: 'joy-2-smart-vinyl',
          areaWidth: 100,
          width: 70,
          height: 145,
        });
        p.artwork = [{ id: 'a', name: 'Label', image: canvas.toDataURL() }];
        p.items = ['a', 'a'];
        return p;
      });
      return (
        <PrintCutWorkflow
          kind="stickers"
          machine={value.machine}
          count={value.items.length}
          generated
          generatedInput={{ kind: 'stickers', project: value }}
          paper={value.settings.paper}
          jobKey="joy-print"
          prepareLabel="Prepare"
          onPrepare={unexpected}
          cutSettings={value.settings}
          onCutSettingsChange={(patch) =>
            setValue({ ...value, settings: { ...value.settings, ...patch } })
          }
        />
      );
    }
    root.render(<Stickers />);
    await waitFor(
      () =>
        host.querySelector('option[value="cut"]')?.closest('select')?.value === 'cut' &&
        button('Print Then Cut'),
      'New project not ready',
    );
    button('Print Then Cut')!.click();
    await waitFor(
      () => button('Prepare print sheets')?.disabled === false,
      'Cannot prepare Joy 2 sheets',
    );
    button('Prepare print sheets')!.click();
    const mat = () => host.querySelector<HTMLSelectElement>('[aria-label="Mat to cut"]');
    await waitFor(() => {
      const issue = host.querySelector('.generated-print-panel > [role="alert"]');
      if (issue) throw Error(issue.textContent || 'Failed to prepare printed halves');
      return mat()?.options.length === 2;
    }, 'Expected two numbered printed halves');
    await waitFor(
      () =>
        host.querySelector<HTMLCanvasElement>('.pdf-page-preview canvas')?.style.visibility ===
          'visible' || host.querySelector('.pdf-preview-status.error-box'),
      'PDF preview missing',
    );
    const previewError = host.querySelector('.pdf-preview-status.error-box');
    if (previewError) throw Error('Preview failed: ' + previewError.textContent);
    if (
      !button('Print sheets…') ||
      !button('Cut mat')?.disabled ||
      !mat()!.options[1].text.includes('PDF page 1 · right half')
    )
      throw Error('Unexpected print or mat selection');
    const checks = () =>
      host.querySelectorAll<HTMLInputElement>('.cutter-test input[type="checkbox"]');
    async function confirmMat() {
      checks()[0].click();
      await waitFor(() => !checks()[1].disabled, 'Material confirmation unavailable');
      checks()[1].click();
      await waitFor(() => button('Cut mat')?.disabled === false, 'Mat not ready');
    }
    await confirmMat();
    mat()!.value = '1';
    mat()!.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(
      () => !checks()[0].checked && !checks()[1].checked && button('Cut mat')?.disabled,
      'Changing halves must reset confirmation',
    );
    await confirmMat();
    notify({ ...connected, capabilities: { ...connected.capabilities, registrationScan: false } });
    await waitFor(() => button('Cut mat')?.disabled, 'A scan is required to cut printed halves');
    notify(connected);
    await waitFor(() => button('Cut mat')?.disabled === false, 'Cannot send confirmed mat');
    button('Cut mat')!.click();
    await waitFor(() => jobs.length === 2, 'Missing Joy 2 mat job');
    const [printed, matIndex, matReady] = jobs[1];
    const printedJob = JSON.parse(printed);
    if (
      matIndex !== 1 ||
      !matReady ||
      printedJob.origin !== 'piece-top-left' ||
      printedJob.sheets[matIndex].half !== 'right' ||
      printedJob.registrationMode !== 'generated' ||
      printedJob.cutSettings.material !== 'joy-2-sticker-paper' ||
      printedJob.cutSettings.passes !== 2
    )
      throw Error('Incorrect printed half or material settings');
    return [
      'PASS Joy 2 previews, confirms and sends a mixed matless job over BLE and resumes after a tool change',
      'PASS Joy 2 previews a paired PDF, resets confirmation per mat and sends the selected printed half only with scan support',
    ];
  } finally {
    root.unmount();
    host.remove();
    window.skarix = original;
  }
}
