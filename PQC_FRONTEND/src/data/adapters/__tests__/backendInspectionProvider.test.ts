import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BackendInspectionProvider,
  extractFeaturesFromEngineReport,
  mapBackendInspectionToResult,
  mapBackendVerdict,
  mapDrawingMeasurementToFeature,
} from '../backendInspectionProvider.ts';
import { validateStepFileContent } from '../../../utils/inspectionValidation.ts';

// Minimal localStorage stub for Node test runtime
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

test('mapBackendVerdict preserves supported verdicts and never invents one from null', () => {
  assert.equal(mapBackendVerdict(null), undefined);
  assert.equal(mapBackendVerdict(undefined), undefined);
  assert.equal(mapBackendVerdict('ENGINE_RESULT'), undefined);
  assert.equal(mapBackendVerdict('PASS'), undefined);
  assert.equal(mapBackendVerdict('PERFECT'), 'PERFECT');
  assert.equal(mapBackendVerdict('MISMATCH'), 'MISMATCH');
  assert.equal(mapBackendVerdict('NOT CONFIRMED'), 'NOT CONFIRMED');
});

test('mapDrawingMeasurementToFeature reads measured.size and separates diameter vs position deviation', () => {
  const mapped = mapDrawingMeasurementToFeature(
    {
      feature_id: 'H1',
      kind: 'hole',
      status: 'OK',
      dimension_check: 'PASS',
      detected: true,
      nominal: { x: 100, y: 200, d: 12.0 },
      measured: { x: 100.12, y: 199.95, size: 12.04 },
      diameter_dev_mm: 0.04,
      position_dev_mm: 0.13,
      rms_mm: 0.015,
      fraction_out: 0,
    },
    0,
    [1000, 1000],
  );

  assert.equal(mapped.measurementUnit, 'mm');
  assert.equal(mapped.nominalMm, 12.0);
  assert.equal(mapped.measuredMm, 12.04);
  assert.equal(mapped.diameterDeviationMm, 0.04);
  assert.equal(mapped.positionDeviationMm, 0.13);
  assert.equal(mapped.position?.unit, 'percent');
  assert.equal(mapped.position?.x, 10.012);
  assert.equal(mapped.position?.y, 19.995);
});

test('extractFeaturesFromEngineReport preserves px units, combines holes + generic openings + notches, and never fabricates OK', () => {
  const features = extractFeaturesFromEngineReport({
    image_size_wh: [1000, 1000],
    outer_rim_fit: { x: 500, y: 500, r: 250, d: 500.5, std: 0.4 },
    bore: { x: 500, y: 500, r: 70, d: 140.2, std: 0.2 },
    bolt_circle: { fit_x: 500, fit_y: 500, fit_R: 200, fit_d: 400.0, fit_std: 0.1 },
    holes: [
      { n: 1, x: 700, y: 500, r: 12, d: 24.4, R: 200, ang: 0, type: 'standard', quality_ok: true },
      { n: 2, x: 300, y: 500, r: 12, d: 24.1, R: 200, ang: 180, type: 'standard', quality_ok: false },
    ],
    holes_generic: [
      // Duplicate of H1 (should be deduplicated)
      { n: 'H1', x: 700.5, y: 500.2, d: 24.4, contains_origin: false },
      // Center bore (contains_origin: true, should be deduplicated)
      { n: 'H2', x: 500, y: 500, d: 140.2, contains_origin: true },
      // Distinct extra opening (must be preserved)
      { n: 'G3', x: 500, y: 350, d: 18.5, shape: 'round', contains_origin: false },
    ],
    notches: [{ name: 'N1', mid: 45, span: 12, max_depth: 15.2 }],
  });

  const rim = features.find((f) => f.id === 'OUTER-RIM');
  assert.equal(rim?.status, 'DETECTED');
  assert.equal(rim?.measurementUnit, 'px');
  assert.equal(rim?.measuredMm, 500.5);

  const h2 = features.find((f) => f.id === 'HOLE-2');
  assert.equal(h2?.status, 'UNKNOWN');

  const extraOpening = features.find((f) => f.id === 'GENERIC-G3');
  assert.ok(extraOpening, 'Non-duplicate generic opening should be preserved');
  assert.equal(extraOpening?.measuredMm, 18.5);

  const notch = features.find((f) => f.id === 'NOTCH-N1');
  assert.ok(notch, 'Rim notch should be preserved');
  assert.equal(notch?.measuredMm, 15.2);
});

test('validateStepFileContent rejects invalid STEP body even with .step extension', async () => {
  const fakeStep = new Blob(['NOT A REAL STEP FILE'], { type: 'application/step' });
  const bad = await validateStepFileContent(fakeStep, 'fake.step');
  assert.equal(bad.valid, false);
  assert.equal(bad.reasonCode, 'INVALID_STEP_CONTENT');

  const validStep = new Blob(['ISO-10303-21;\nHEADER;\nENDSEC;\n'], { type: 'application/step' });
  const good = await validateStepFileContent(validStep, 'real.step');
  assert.equal(good.valid, true);
});

test('STEP file reload state is marked requiresReattach when in-memory File is absent', async () => {
  store.clear();
  const provider = new BackendInspectionProvider();
  const validFile = new File(['ISO-10303-21;\nHEADER;\nENDSEC;\n'], 'part.step', {
    type: 'application/step',
  });
  const res = await provider.uploadStepModel(validFile);
  assert.equal(res.ok, true);
  assert.equal(res.data?.uploadMode, 'staged');
  assert.equal(res.data?.requiresReattach, false);

  // Simulate a fresh page reload with a new provider instance reading localStorage
  const reloadedProvider = new BackendInspectionProvider();
  const restored = reloadedProvider.getStoredStepReference();
  assert.equal(restored?.fileName, 'part.step');
  assert.equal(restored?.requiresReattach, true);
});

test('mapBackendInspectionToResult exposes warnings, notes, artifacts, and real filenames', () => {
  const result = mapBackendInspectionToResult({
    inspectionId: '11111111-1111-1111-1111-111111111111',
    status: 'COMPLETED',
    resultStatus: null,
    profile: 'auto',
    createdAt: '2026-12-01T00:00:00Z',
    completedAt: '2026-12-01T00:00:05Z',
    measurements: [],
    report: {
      warnings: ['Low contrast near rim'],
      notes: ['6 reflections ignored'],
      holes: [{ n: 1, x: 100, y: 100, r: 10, d: 20, quality_ok: true }],
    },
    files: [
      {
        file_id: 'f1',
        kind: 'SOURCE_IMAGE',
        original_filename: 'flange_photo.jpg',
        media_type: 'image/jpeg',
        size_bytes: 1234,
        created_at: '2026-12-01T00:00:00Z',
        content_url: '/api/v1/inspections/11111111-1111-1111-1111-111111111111/files/f1/content',
      },
      {
        file_id: 'f2',
        kind: 'MEASUREMENTS_CSV',
        original_filename: 'inspection_measurements.csv',
        media_type: 'text/csv',
        size_bytes: 456,
        created_at: '2026-12-01T00:00:05Z',
        content_url: '/api/v1/inspections/11111111-1111-1111-1111-111111111111/files/f2/content',
      },
    ],
    baseUrl: 'http://127.0.0.1:8000',
  });

  assert.equal(result.verdict, undefined);
  assert.equal(result.partName, 'flange_photo.jpg');
  assert.equal(result.measurementUnit, 'px');
  assert.deepEqual(result.warnings, ['Low contrast near rim', '6 reflections ignored']);
  assert.equal(result.backendArtifacts?.length, 2);
});

