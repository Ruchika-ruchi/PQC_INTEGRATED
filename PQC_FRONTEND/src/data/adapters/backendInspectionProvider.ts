import type {
  BackendEngineReport,
  BackendErrorResponse,
  BackendFeatureMeasurement,
  BackendFileMetadata,
  BackendFilesResponse,
  BackendInspectionHistoryItem,
  BackendInspectionHistoryResponse,
  BackendInspectionStatusResponse,
  BackendInspectionSubmissionResponse,
  BackendMeasurementsResponse,
  BackendReportResponse,
} from '../../types/backendApi';
import type {
  ApiErrorCode,
  ApiResult,
  BackendArtifactLink,
  InspectionAnnotatedImage,
  InspectionFeatureCoordinate,
  InspectionFeatureResult,
  InspectionHistoryRecord,
  InspectionJob,
  InspectionProfileMode,
  InspectionResult,
  OverallVerdict,
  PaginatedHistoryResult,
  PartImageFile,
  StepReferenceFile,
} from '../../types/inspection';
import { validateStepFileContent } from '../../utils/inspectionValidation';
import type { InspectionDataProvider } from '../providers/inspectionProvider';

const ACTIVE_STEP_STORAGE_KEY = 'pqc_active_step_reference_v1';
const DEFAULT_SUBMIT_TIMEOUT_MS = 120_000;
const DEFAULT_READ_TIMEOUT_MS = 20_000;

/**
 * Resolves the configured backend base URL without silently hiding misconfigurations
 * in production builds.
 */
export function resolveBackendBaseUrl(): { url: string; error?: string } {
  const raw = (import.meta.env.VITE_INSPECTION_API_BASE_URL ?? '').trim();
  if (!raw) {
    if (import.meta.env.DEV) {
      return { url: 'http://127.0.0.1:8000' };
    }
    return {
      url: '',
      error:
        'VITE_INSPECTION_API_BASE_URL is not configured. Set it in your environment before deploying.',
    };
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: '',
        error: `Invalid VITE_INSPECTION_API_BASE_URL protocol "${parsed.protocol}". Expected http: or https:.`,
      };
    }
    return { url: raw.replace(/\/+$/, '') };
  } catch {
    return {
      url: '',
      error: `Malformed VITE_INSPECTION_API_BASE_URL "${raw}".`,
    };
  }
}

/**
 * Maps only backend-supported verdict strings.
 * When result_status is null or absent, returns undefined rather than fabricating a verdict.
 */
export function mapBackendVerdict(
  resultStatus?: string | null,
): OverallVerdict | undefined {
  if (!resultStatus || typeof resultStatus !== 'string') {
    return undefined;
  }
  const normalized = resultStatus.trim().toUpperCase();
  if (normalized === 'PERFECT') return 'PERFECT';
  if (normalized === 'MISMATCH') return 'MISMATCH';
  if (normalized === 'NOT CONFIRMED' || normalized === 'NOT_CONFIRMED') {
    return 'NOT CONFIRMED';
  }
  return undefined;
}

function finiteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function buildFeatureCoordinate(
  x: unknown,
  y: unknown,
  radius: unknown,
  imageDims?: [number, number],
): InspectionFeatureCoordinate | undefined {
  const nx = finiteNumber(x);
  const ny = finiteNumber(y);
  if (nx === null || ny === null) return undefined;
  const nr = finiteNumber(radius) ?? undefined;

  if (
    imageDims &&
    imageDims[0] > 0 &&
    imageDims[1] > 0 &&
    nx >= 0 &&
    ny >= 0 &&
    nx <= imageDims[0] &&
    ny <= imageDims[1]
  ) {
    return {
      x: Number(((nx / imageDims[0]) * 100).toFixed(3)),
      y: Number(((ny / imageDims[1]) * 100).toFixed(3)),
      radius: nr,
      unit: 'percent',
    };
  }

  return {
    x: nx,
    y: ny,
    radius: nr,
    unit: 'px',
  };
}

/**
 * Maps a typed drawing-mode FeatureMeasurement from `/measurements` or submission payload.
 * Preserves engine status verbatim, reads `measured.size` (with `measured.d` fallback),
 * and keeps `diameterDeviationMm` strictly separate from `positionDeviationMm`.
 */
export function mapDrawingMeasurementToFeature(
  m: BackendFeatureMeasurement,
  idx: number,
  imageDims?: [number, number],
): InspectionFeatureResult {
  const nominalMm = finiteNumber(m.nominal?.d);
  const measuredMm = finiteNumber(m.measured?.size ?? m.measured?.d);
  const diameterDeviationMm = finiteNumber(m.diameter_dev_mm);
  const positionDeviationMm = finiteNumber(m.position_dev_mm);
  const rmsMm = finiteNumber(m.rms_mm);
  const maxExcessMm = finiteNumber(m.max_excess_mm);
  const maxShortfallMm = finiteNumber(m.max_shortfall_mm);
  const fractionOut = finiteNumber(m.fraction_out);
  const edgeFound = finiteNumber(m.edge_found);

  const noteParts: string[] = [];
  if (m.note) noteParts.push(m.note);
  if (m.dimension_check) noteParts.push(`Check: ${m.dimension_check}`);
  if (positionDeviationMm !== null) {
    noteParts.push(
      `Pos dev: ${positionDeviationMm >= 0 ? '+' : ''}${positionDeviationMm.toFixed(3)} mm`,
    );
  }
  if (rmsMm !== null) noteParts.push(`RMS: ${rmsMm.toFixed(3)} mm`);
  if (fractionOut !== null && fractionOut > 0) {
    noteParts.push(`Out: ${(fractionOut * 100).toFixed(1)}%`);
  }

  return {
    id: m.feature_id || `FEAT-${idx + 1}`,
    markerId: m.feature_id || `${idx + 1}`,
    name: m.feature_id || `Feature ${idx + 1}`,
    featureType: m.kind || m.shape || 'feature',
    status: m.status || 'UNKNOWN',
    measurementUnit: 'mm',
    nominalMm,
    measuredMm,
    deviationMm: diameterDeviationMm,
    diameterDeviationMm,
    positionDeviationMm,
    rmsMm,
    maxExcessMm,
    maxShortfallMm,
    fractionOut,
    edgeFound,
    dimensionCheck: m.dimension_check ?? null,
    detected: m.detected ?? null,
    position: buildFeatureCoordinate(
      m.measured?.x ?? m.nominal?.x,
      m.measured?.y ?? m.nominal?.y,
      measuredMm !== null ? measuredMm / 2 : undefined,
      imageDims,
    ),
    notes: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
  };
}

/**
 * Extracts all detected features from an uncalibrated/auto engine report in pixel units (`px`),
 * combining outer rim, center bore, bolt circle, bolt-circle holes, non-duplicate generic holes,
 * off-circle holes, and rim notches without fabricating `OK` or `DEVIATES` statuses.
 */
export function extractFeaturesFromEngineReport(
  report?: BackendEngineReport | null,
): InspectionFeatureResult[] {
  if (!report || typeof report !== 'object') return [];
  const extracted: InspectionFeatureResult[] = [];
  const dims = Array.isArray(report.image_size_wh) && report.image_size_wh.length === 2
    ? (report.image_size_wh as [number, number])
    : undefined;

  if (report.outer_rim_fit && finiteNumber(report.outer_rim_fit.d) !== null) {
    const rimD = finiteNumber(report.outer_rim_fit.d)!;
    const rimStd = finiteNumber(report.outer_rim_fit.std);
    extracted.push({
      id: 'OUTER-RIM',
      markerId: 'RIM',
      name: 'Outer Rim Diameter',
      featureType: 'outer_diameter',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: Number(rimD.toFixed(2)),
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(
        report.outer_rim_fit.x,
        report.outer_rim_fit.y,
        report.outer_rim_fit.r,
        dims,
      ),
      notes: rimStd !== null ? `Fit std: ${rimStd.toFixed(3)} px` : undefined,
    });
  }

  if (report.bore && finiteNumber(report.bore.d) !== null) {
    const boreD = finiteNumber(report.bore.d)!;
    const boreStd = finiteNumber(report.bore.std);
    extracted.push({
      id: 'CENTER-BORE',
      markerId: 'BORE',
      name: 'Center Bore Diameter',
      featureType: 'bore',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: Number(boreD.toFixed(2)),
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(
        report.bore.x,
        report.bore.y,
        report.bore.r,
        dims,
      ),
      notes: boreStd !== null ? `Fit std: ${boreStd.toFixed(3)} px` : undefined,
    });
  }

  if (report.bolt_circle && finiteNumber(report.bolt_circle.fit_d) !== null) {
    const bcD = finiteNumber(report.bolt_circle.fit_d)!;
    const bcStd = finiteNumber(report.bolt_circle.fit_std);
    extracted.push({
      id: 'BOLT-CIRCLE',
      markerId: 'BCD',
      name: 'Bolt Circle Diameter',
      featureType: 'bolt_circle',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: Number(bcD.toFixed(2)),
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(
        report.bolt_circle.fit_x,
        report.bolt_circle.fit_y,
        report.bolt_circle.fit_R,
        dims,
      ),
      notes: bcStd !== null ? `Fit std: ${bcStd.toFixed(3)} px` : undefined,
    });
  }

  const boltHoles = Array.isArray(report.holes) ? report.holes : [];
  boltHoles.forEach((h, idx) => {
    const num = h.n ?? idx + 1;
    const dia = finiteNumber(h.d);
    const noteParts: string[] = [];
    if (finiteNumber(h.R) !== null) {
      noteParts.push(`R=${h.R!.toFixed(1)} px`);
    }
    if (finiteNumber(h.ang) !== null) {
      noteParts.push(`angle=${h.ang!.toFixed(1)}°`);
    }
    if (h.quality_ok === false) {
      noteParts.push('Low edge-fit quality');
    }

    extracted.push({
      id: `HOLE-${num}`,
      markerId: `H${num}`,
      name: `Bolt-Circle Hole #${num} (${h.type || h.shape || 'round'})`,
      featureType: String(h.type || 'bolt_circle_hole'),
      status: h.quality_ok === false ? 'UNKNOWN' : 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: dia !== null ? Number(dia.toFixed(2)) : null,
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(h.x, h.y, h.r, dims),
      notes: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    });
  });

  // Merge non-duplicate generic openings (e.g., center bore / extra openings not already in boltHoles)
  const genericHoles = Array.isArray(report.holes_generic)
    ? report.holes_generic
    : [];
  genericHoles.forEach((gh, idx) => {
    const gx = finiteNumber(gh.x);
    const gy = finiteNumber(gh.y);
    const isCenterBore = gh.contains_origin === true;
    const overlapsBoltHole =
      gx !== null &&
      gy !== null &&
      boltHoles.some((bh) => {
        const bx = finiteNumber(bh.x);
        const by = finiteNumber(bh.y);
        return bx !== null && by !== null && Math.hypot(gx - bx, gy - by) < 8;
      });
    if (isCenterBore || overlapsBoltHole) return;

    const labelId = String(gh.n ?? `G${idx + 1}`);
    const dia = finiteNumber(gh.d ?? gh.eq_d);
    extracted.push({
      id: `GENERIC-${labelId}`,
      markerId: labelId,
      name: `Generic Opening ${labelId} (${gh.shape || 'round'})`,
      featureType: 'generic_hole',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: dia !== null ? Number(dia.toFixed(2)) : null,
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(
        gx,
        gy,
        dia !== null ? dia / 2 : undefined,
        dims,
      ),
      notes: gh.source || undefined,
    });
  });

  // Off-circle holes
  const offCircle = Array.isArray(report.off_circle_holes)
    ? report.off_circle_holes
    : [];
  offCircle.forEach((oh, idx) => {
    const labelId = String(oh.n ?? `OC${idx + 1}`);
    const dia = finiteNumber(oh.d ?? (finiteNumber(oh.r) !== null ? oh.r! * 2 : null));
    extracted.push({
      id: `OFFCIRCLE-${labelId}`,
      markerId: labelId,
      name: `Off-Circle Hole ${labelId}`,
      featureType: 'off_circle_hole',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: dia !== null ? Number(dia.toFixed(2)) : null,
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      position: buildFeatureCoordinate(oh.x, oh.y, oh.r, dims),
      notes: oh.reason || undefined,
    });
  });

  // Rim notches
  const notches = Array.isArray(report.notches) ? report.notches : [];
  notches.forEach((notch, idx) => {
    const labelId = notch.name || `N${idx + 1}`;
    const depth = finiteNumber(notch.max_depth);
    const noteParts: string[] = [];
    if (finiteNumber(notch.mid) !== null) {
      noteParts.push(`mid=${notch.mid!.toFixed(1)}°`);
    }
    if (finiteNumber(notch.span) !== null) {
      noteParts.push(`span=${notch.span!.toFixed(1)}°`);
    }
    extracted.push({
      id: `NOTCH-${labelId}`,
      markerId: labelId,
      name: `Rim Notch ${labelId}`,
      featureType: 'notch',
      status: 'DETECTED',
      measurementUnit: 'px',
      nominalMm: null,
      measuredMm: depth !== null ? Number(depth.toFixed(2)) : null,
      deviationMm: null,
      diameterDeviationMm: null,
      positionDeviationMm: null,
      notes: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    });
  });

  return extracted;
}

export function extractWarningsAndNotes(
  report?: BackendEngineReport | null,
  truncated = false,
  totalMeasurements = 0,
): string[] {
  const combined: string[] = [];
  if (report && Array.isArray(report.warnings)) {
    for (const w of report.warnings) {
      if (typeof w === 'string' && w.trim()) combined.push(w.trim());
    }
  }
  if (report && Array.isArray(report.notes)) {
    for (const n of report.notes) {
      if (typeof n === 'string' && n.trim()) combined.push(n.trim());
    }
  }
  if (
    report?.blob_census &&
    typeof report.blob_census.count === 'number' &&
    Array.isArray(report.holes) &&
    report.blob_census.count !== report.holes.length
  ) {
    combined.push(
      `Hole count note: blob census detected ${report.blob_census.count} openings while bolt-circle filter retained ${report.holes.length} holes.`,
    );
  }
  if (truncated) {
    combined.push(
      `Measurement list was truncated by the server (showing subset of ${totalMeasurements} total measurements).`,
    );
  }
  return combined;
}

export function buildAnnotatedImagesAndArtifacts(
  files: BackendFileMetadata[],
  baseUrl: string,
): {
  annotatedImages: InspectionAnnotatedImage[];
  artifacts: BackendArtifactLink[];
} {
  const annotatedImages: InspectionAnnotatedImage[] = [];
  const artifacts: BackendArtifactLink[] = [];

  for (const f of files) {
    if (!f.content_url) continue;
    const fullUrl = f.content_url.startsWith('http')
      ? f.content_url
      : `${baseUrl}${f.content_url}`;

    artifacts.push({
      fileId: f.file_id,
      kind: f.kind,
      fileName: f.original_filename || `${f.kind.toLowerCase()}`,
      mediaType: f.media_type,
      sizeBytes: f.size_bytes,
      downloadUrl: fullUrl,
    });
  }

  const annotatedMeta = files.find((f) => f.kind === 'ANNOTATED_IMAGE');
  if (annotatedMeta?.content_url) {
    annotatedImages.push({
      label: 'Annotated Inspection Overlay',
      imageUrl: `${baseUrl}${annotatedMeta.content_url}`,
      kind: 'annotated',
    });
  }

  const debugMeta = files.find((f) => f.kind === 'DEBUG_IMAGE');
  if (debugMeta?.content_url) {
    annotatedImages.push({
      label: 'Alignment / Debug Overlay',
      imageUrl: `${baseUrl}${debugMeta.content_url}`,
      kind: 'alignment_overlay',
    });
  }

  const sourceMeta = files.find((f) => f.kind === 'SOURCE_IMAGE');
  if (sourceMeta?.content_url) {
    annotatedImages.push({
      label: 'Captured Part Image',
      imageUrl: `${baseUrl}${sourceMeta.content_url}`,
      kind: 'original',
    });
  }

  return { annotatedImages, artifacts };
}

/**
 * Unified mapping function used identically by both live inspection submission
 * and History detail loading so both screens always agree.
 */
export function mapBackendInspectionToResult(params: {
  inspectionId: string;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  resultStatus?: string | null;
  profile?: string | null;
  createdAt: string;
  completedAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  measurements: BackendFeatureMeasurement[];
  totalMeasurements?: number;
  measurementsTruncated?: boolean;
  report?: BackendEngineReport | null;
  files: BackendFileMetadata[];
  baseUrl: string;
  stepRef?: StepReferenceFile;
  partImage?: PartImageFile;
}): InspectionResult {
  const { annotatedImages, artifacts } = buildAnnotatedImagesAndArtifacts(
    params.files,
    params.baseUrl,
  );

  const dims =
    params.report &&
    Array.isArray(params.report.image_size_wh) &&
    params.report.image_size_wh.length === 2
      ? (params.report.image_size_wh as [number, number])
      : undefined;

  const hasDrawingMeasurements = params.measurements.length > 0;
  const features = hasDrawingMeasurements
    ? params.measurements.map((m, idx) =>
        mapDrawingMeasurementToFeature(m, idx, dims),
      )
    : extractFeaturesFromEngineReport(params.report);

  const measurementUnit = hasDrawingMeasurements
    ? 'mm'
    : features.length > 0
      ? 'px'
      : undefined;

  const sourceDrawingFile = params.files.find(
    (f) => f.kind === 'SOURCE_DRAWING',
  );
  const sourceImageFile = params.files.find((f) => f.kind === 'SOURCE_IMAGE');

  const resolvedStepRef: StepReferenceFile =
    params.stepRef && !params.stepRef.isPlaceholder
      ? params.stepRef
      : sourceDrawingFile
        ? {
            id: sourceDrawingFile.file_id,
            fileName:
              sourceDrawingFile.original_filename ||
              params.report?.source_files?.drawing ||
              'drawing_reference.step',
            fileSizeBytes: sourceDrawingFile.size_bytes ?? 0,
            extension: sourceDrawingFile.original_filename
              ?.toLowerCase()
              .endsWith('.stp')
              ? '.stp'
              : '.step',
            uploadedAt: sourceDrawingFile.created_at,
            uploadMode: 'backend',
            partLabel: (
              sourceDrawingFile.original_filename || 'Drawing Reference'
            ).replace(/\.(step|stp|dxf|json)$/i, ''),
          }
        : {
            id: `no-step-${params.inspectionId}`,
            fileName: 'None (auto image-only profile)',
            fileSizeBytes: 0,
            extension: '.step',
            uploadedAt: params.createdAt,
            uploadMode: 'backend',
            isPlaceholder: true,
          };

  const partName =
    sourceImageFile?.original_filename ||
    params.partImage?.fileName ||
    params.report?.source_files?.image ||
    resolvedStepRef.partLabel ||
    `Inspection ${params.inspectionId.slice(0, 8)}`;

  const totalMeasurements =
    typeof params.totalMeasurements === 'number'
      ? params.totalMeasurements
      : features.length;
  const truncated = Boolean(params.measurementsTruncated);

  const warnings = extractWarningsAndNotes(
    params.report,
    truncated,
    totalMeasurements,
  );
  if (params.status === 'FAILED' && params.errorMessage) {
    warnings.unshift(
      `Inspection failed${params.errorCode ? ` (${params.errorCode})` : ''}: ${params.errorMessage}`,
    );
  }

  const normalizedProfile: InspectionProfileMode =
    params.profile === 'drawing' ||
    params.profile === 'inspect' ||
    params.profile === 'auto'
      ? params.profile
      : sourceDrawingFile
        ? 'drawing'
        : 'auto';

  return {
    inspectionId: params.inspectionId,
    jobId: params.inspectionId,
    partName,
    stepReference: resolvedStepRef,
    partImage: params.partImage,
    verdict: mapBackendVerdict(params.resultStatus),
    backendStatus: params.status,
    executionProfile: normalizedProfile,
    errorCode: params.errorCode ?? null,
    errorMessage: params.errorMessage ?? null,
    isDemoData: false,
    inspectedAt: params.completedAt || params.createdAt,
    imageDimensionsPx: dims,
    measurementUnit,
    totalMeasurements,
    measurementsTruncated: truncated,
    features,
    annotatedImages,
    backendArtifacts: artifacts,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

function mapHttpStatusToApiError(
  status: number,
  backendError?: BackendErrorResponse | null,
): { errorCode: ApiErrorCode; errorMessage: string } {
  const rawCode = backendError?.error_code ?? '';
  const detailMsg = backendError?.details?.[0]?.message;
  const baseMessage =
    detailMsg ||
    backendError?.message ||
    `Backend request failed with HTTP ${status}.`;

  if (status === 413 || rawCode === 'PAYLOAD_TOO_LARGE') {
    return { errorCode: 'FILE_TOO_LARGE', errorMessage: baseMessage };
  }
  if (status === 429 || rawCode === 'SERVER_BUSY' || rawCode === 'RATE_LIMITED') {
    return { errorCode: 'RATE_LIMITED', errorMessage: baseMessage };
  }
  if (status === 503 || rawCode === 'DEPENDENCY_UNAVAILABLE') {
    return { errorCode: 'SERVICE_UNAVAILABLE', errorMessage: baseMessage };
  }
  if (status === 504 || rawCode === 'PROCESSING_TIMEOUT') {
    return { errorCode: 'TIMEOUT', errorMessage: baseMessage };
  }
  if (status === 404 || rawCode === 'NOT_FOUND') {
    return { errorCode: 'NOT_FOUND', errorMessage: baseMessage };
  }
  if (status === 400 || status === 422) {
    return { errorCode: 'INVALID_FORMAT', errorMessage: baseMessage };
  }
  return { errorCode: 'UPLOAD_FAILED', errorMessage: baseMessage };
}

async function fetchJsonSafely<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<{
  ok: boolean;
  status: number;
  data?: T;
  errorCode?: ApiErrorCode;
  errorMessage?: string;
}> {
  const { timeoutMs = DEFAULT_READ_TIMEOUT_MS, signal: externalSignal, ...rest } = init;
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      return {
        ok: false,
        status: 0,
        errorCode: 'UPLOAD_CANCELLED',
        errorMessage: 'Request was cancelled.',
      };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      ...rest,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const rawText = await response.text();

    if (!response.ok) {
      let parsedError: BackendErrorResponse | null = null;
      if (contentType.includes('application/json') && rawText) {
        try {
          parsedError = JSON.parse(rawText) as BackendErrorResponse;
        } catch {
          parsedError = null;
        }
      }
      const mapped = mapHttpStatusToApiError(response.status, parsedError);
      return {
        ok: false,
        status: response.status,
        errorCode: mapped.errorCode,
        errorMessage: mapped.errorMessage,
      };
    }

    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: response.status,
        errorCode: 'INVALID_RESPONSE',
        errorMessage: `Expected JSON response from backend but received "${contentType || 'unknown'}".`,
      };
    }

    try {
      const parsed = JSON.parse(rawText) as T;
      return { ok: true, status: response.status, data: parsed };
    } catch {
      return {
        ok: false,
        status: response.status,
        errorCode: 'INVALID_RESPONSE',
        errorMessage: 'Backend returned malformed JSON.',
      };
    }
  } catch (err: unknown) {
    if (timedOut) {
      return {
        ok: false,
        status: 504,
        errorCode: 'TIMEOUT',
        errorMessage: `Backend request timed out after ${Math.round(timeoutMs / 1000)}s.`,
      };
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 0,
        errorCode: 'UPLOAD_CANCELLED',
        errorMessage: 'Request was cancelled.',
      };
    }
    return {
      ok: false,
      status: 0,
      errorCode: 'NETWORK_ERROR',
      errorMessage:
        err instanceof Error
          ? `Network error contacting backend: ${err.message}`
          : 'Network error contacting backend.',
    };
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export class BackendInspectionProvider implements InspectionDataProvider {
  private stagedStepFile: File | null = null;
  private activeSubmissionKey: string | null = null;
  private activeSubmissionPromise: Promise<ApiResult<InspectionJob>> | null = null;

  getStoredStepReference(): StepReferenceFile | null {
    try {
      const raw = window.localStorage.getItem(ACTIVE_STEP_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StepReferenceFile | null;
      if (parsed && typeof parsed.fileName === 'string' && parsed.fileName.length > 0) {
        // After a browser reload, in-memory File is gone—mark explicitly so UI does not pretend it is still attached.
        if (!this.stagedStepFile && !parsed.isPlaceholder) {
          return {
            ...parsed,
            requiresReattach: true,
          };
        }
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  saveStoredStepReference(stepRef: StepReferenceFile): void {
    try {
      window.localStorage.setItem(ACTIVE_STEP_STORAGE_KEY, JSON.stringify(stepRef));
    } catch {
      // Ignore storage quota errors
    }
  }

  clearStoredStepReference(): void {
    this.stagedStepFile = null;
    try {
      window.localStorage.removeItem(ACTIVE_STEP_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  hasStagedStepFile(): boolean {
    return this.stagedStepFile !== null;
  }

  /**
   * Validates the STEP file header (`ISO-10303-21`) and stages the File in memory
   * for the upcoming inspection submission. Does not falsely report a remote upload.
   */
  async uploadStepModel(
    file: File,
    signal?: AbortSignal,
  ): Promise<ApiResult<StepReferenceFile>> {
    const check = await validateStepFileContent(file, file.name);
    if (!check.valid) {
      return {
        ok: false,
        errorCode:
          check.reasonCode === 'FILE_TOO_LARGE'
            ? 'FILE_TOO_LARGE'
            : 'INVALID_FORMAT',
        errorMessage:
          check.reasonCode === 'INVALID_STEP_CONTENT'
            ? 'File does not contain a valid ISO-10303-21 STEP header.'
            : check.reasonCode,
      };
    }

    if (signal?.aborted) {
      return {
        ok: false,
        errorCode: 'UPLOAD_CANCELLED',
        errorMessage: 'STEP staging cancelled by user.',
      };
    }

    this.stagedStepFile = file;
    const ext = check.extension === '.stp' ? '.stp' : '.step';
    const stepData: StepReferenceFile = {
      id: `step-${Date.now()}`,
      fileName: file.name,
      fileSizeBytes: file.size,
      extension: ext,
      uploadedAt: new Date().toISOString(),
      uploadMode: 'staged',
      partLabel: file.name.replace(/\.(step|stp)$/i, ''),
      requiresReattach: false,
      isPlaceholder: false,
    };
    this.saveStoredStepReference(stepData);
    return { ok: true, data: stepData };
  }

  async submitInspectionJob(
    stepRef: StepReferenceFile,
    partImage: PartImageFile,
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionJob>> {
    const resolved = resolveBackendBaseUrl();
    if (!resolved.url) {
      return {
        ok: false,
        errorCode: 'MISCONFIGURED_BACKEND',
        errorMessage: resolved.error,
      };
    }

    if (stepRef.requiresReattach && !this.stagedStepFile) {
      return {
        ok: false,
        errorCode: 'INVALID_FORMAT',
        errorMessage: `STEP file "${stepRef.fileName}" needs to be re-attached after page reload before running drawing comparison.`,
      };
    }

    // Deduplicate concurrent identical submissions
    const dedupKey = `${partImage.id}:${this.stagedStepFile?.name ?? 'auto'}`;
    if (this.activeSubmissionPromise && this.activeSubmissionKey === dedupKey) {
      return this.activeSubmissionPromise;
    }

    const executeSubmission = async (): Promise<ApiResult<InspectionJob>> => {
      let imageBlob: Blob;
      if (partImage.rawFile) {
        imageBlob = partImage.rawFile;
      } else {
        const fetched = await fetch(partImage.previewUrl);
        imageBlob = await fetched.blob();
      }

      const formData = new FormData();
      formData.append('image', imageBlob, partImage.fileName);

      const useDrawingProfile =
        this.stagedStepFile !== null && !stepRef.isPlaceholder;
      const selectedProfile: InspectionProfileMode = useDrawingProfile
        ? 'drawing'
        : 'auto';

      if (useDrawingProfile && this.stagedStepFile) {
        formData.append(
          'drawing',
          this.stagedStepFile,
          this.stagedStepFile.name,
        );
      }
      formData.append('options', JSON.stringify({ profile: selectedProfile }));

      // Submit with one automatic retry on HTTP 429/503 capacity contention
      let response =
        await fetchJsonSafely<BackendInspectionSubmissionResponse>(
          `${resolved.url}/api/v1/inspections`,
          {
            method: 'POST',
            body: formData,
            signal,
            timeoutMs: DEFAULT_SUBMIT_TIMEOUT_MS,
          },
        );

      if (
        !response.ok &&
        (response.errorCode === 'RATE_LIMITED' ||
          response.errorCode === 'SERVICE_UNAVAILABLE') &&
        !signal?.aborted
      ) {
        await new Promise((r) => window.setTimeout(r, 1200));
        response =
          await fetchJsonSafely<BackendInspectionSubmissionResponse>(
            `${resolved.url}/api/v1/inspections`,
            {
              method: 'POST',
              body: formData,
              signal,
              timeoutMs: DEFAULT_SUBMIT_TIMEOUT_MS,
            },
          );
      }

      if (!response.ok || !response.data) {
        return {
          ok: false,
          errorCode: response.errorCode ?? 'UPLOAD_FAILED',
          errorMessage: response.errorMessage,
          httpStatus: response.status,
        };
      }

      const payload = response.data;
      let measurements = Array.isArray(payload.measurements)
        ? payload.measurements
        : [];

      // If backend truncated measurements in the submission envelope, fetch the full set via measurements_url
      if (payload.measurements_truncated && payload.measurements_url) {
        const fullMeasRes =
          await fetchJsonSafely<BackendMeasurementsResponse>(
            `${resolved.url}${payload.measurements_url}?limit=${Math.max(100, payload.total_measurements)}&offset=0`,
            { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
          );
        if (fullMeasRes.ok && Array.isArray(fullMeasRes.data?.measurements)) {
          measurements = fullMeasRes.data.measurements;
        }
      }

      const result = mapBackendInspectionToResult({
        inspectionId: String(payload.inspection_id),
        status: payload.status,
        resultStatus: payload.result_status,
        profile: payload.profile ?? selectedProfile,
        createdAt: payload.created_at,
        completedAt: payload.completed_at,
        measurements,
        totalMeasurements: payload.total_measurements,
        measurementsTruncated:
          payload.measurements_truncated &&
          measurements.length < payload.total_measurements,
        report: payload.report,
        files: Array.isArray(payload.files) ? payload.files : [],
        baseUrl: resolved.url,
        stepRef: useDrawingProfile ? stepRef : undefined,
        partImage,
      });

      return {
        ok: true,
        data: {
          jobId: String(payload.inspection_id),
          state: 'completed',
          stepReference: result.stepReference,
          partImage,
          createdAt: payload.created_at,
          progressPercent: 100,
          message: `Completed in ${selectedProfile.toUpperCase()} profile.`,
          result,
        },
      };
    };

    this.activeSubmissionKey = dedupKey;
    this.activeSubmissionPromise = executeSubmission().finally(() => {
      if (this.activeSubmissionKey === dedupKey) {
        this.activeSubmissionKey = null;
        this.activeSubmissionPromise = null;
      }
    });

    return this.activeSubmissionPromise;
  }

  /**
   * Lightweight endpoint used by Dashboard to get total count without fetching
   * reports or files for every inspection.
   */
  async getInspectionSummaryCount(
    signal?: AbortSignal,
  ): Promise<ApiResult<number>> {
    const resolved = resolveBackendBaseUrl();
    if (!resolved.url) {
      return {
        ok: false,
        errorCode: 'MISCONFIGURED_BACKEND',
        errorMessage: resolved.error,
      };
    }

    const res = await fetchJsonSafely<BackendInspectionHistoryResponse>(
      `${resolved.url}/api/v1/inspections?limit=1&offset=0`,
      { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
    );

    if (!res.ok || !res.data) {
      return {
        ok: false,
        errorCode: res.errorCode ?? 'UNKNOWN_ERROR',
        errorMessage: res.errorMessage,
        httpStatus: res.status,
      };
    }

    return { ok: true, data: res.data.total };
  }

  /**
   * Fetches a paginated list of inspections (including COMPLETED, FAILED, and PROCESSING)
   * using lightweight list metadata + `/files` only, without downloading large reports up front.
   */
  async listHistoryPage(
    options: { limit?: number; offset?: number; resultStatus?: string } = {},
    signal?: AbortSignal,
  ): Promise<ApiResult<PaginatedHistoryResult>> {
    const resolved = resolveBackendBaseUrl();
    if (!resolved.url) {
      return {
        ok: false,
        errorCode: 'MISCONFIGURED_BACKEND',
        errorMessage: resolved.error,
      };
    }

    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    const offset = Math.max(0, options.offset ?? 0);
    const query = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    if (options.resultStatus && options.resultStatus !== 'ALL') {
      query.set('result_status', options.resultStatus);
    }

    const listRes = await fetchJsonSafely<BackendInspectionHistoryResponse>(
      `${resolved.url}/api/v1/inspections?${query.toString()}`,
      { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
    );

    if (!listRes.ok || !listRes.data) {
      return {
        ok: false,
        errorCode: listRes.errorCode ?? 'UNKNOWN_ERROR',
        errorMessage: listRes.errorMessage,
        httpStatus: listRes.status,
      };
    }

    const items: BackendInspectionHistoryItem[] = Array.isArray(
      listRes.data.inspections,
    )
      ? listRes.data.inspections
      : [];

    const records: InspectionHistoryRecord[] = await Promise.all(
      items.map(async (item) => {
        const id = String(item.inspection_id);
        const filesRes = await fetchJsonSafely<BackendFilesResponse>(
          `${resolved.url}/api/v1/inspections/${id}/files`,
          { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
        );
        const files =
          filesRes.ok && Array.isArray(filesRes.data?.files)
            ? filesRes.data.files
            : [];

        const sourceImage = files.find((f) => f.kind === 'SOURCE_IMAGE');
        const sourceDrawing = files.find((f) => f.kind === 'SOURCE_DRAWING');

        const partName =
          sourceImage?.original_filename || `Inspection ${id.slice(0, 8)}`;
        const stepFileName =
          sourceDrawing?.original_filename ||
          `None (${item.profile || 'auto'} mode)`;

        const summaryCount =
          typeof item.summary?.total_measurements === 'number'
            ? item.summary.total_measurements
            : typeof item.summary?.holes_count === 'number'
              ? item.summary.holes_count
              : 0;

        return {
          inspectionId: id,
          partName,
          stepFileName,
          inspectedAt: item.completed_at || item.created_at,
          verdict: mapBackendVerdict(item.result_status),
          backendStatus: item.status,
          featureCount: summaryCount,
          isDemoData: false,
        };
      }),
    );

    return {
      ok: true,
      data: {
        records,
        total: listRes.data.total,
        limit: listRes.data.limit,
        offset: listRes.data.offset,
      },
    };
  }

  /**
   * Hydrates the full InspectionResult for a single inspection on demand
   * using `/status`, `/files`, `/measurements`, and `/report` via the exact same
   * mapping pipeline as live inspection submission.
   */
  async getInspectionDetail(
    inspectionId: string,
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionResult>> {
    const resolved = resolveBackendBaseUrl();
    if (!resolved.url) {
      return {
        ok: false,
        errorCode: 'MISCONFIGURED_BACKEND',
        errorMessage: resolved.error,
      };
    }

    const statusRes = await fetchJsonSafely<BackendInspectionStatusResponse>(
      `${resolved.url}/api/v1/inspections/${inspectionId}`,
      { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
    );

    if (!statusRes.ok || !statusRes.data) {
      return {
        ok: false,
        errorCode: statusRes.errorCode ?? 'UNKNOWN_ERROR',
        errorMessage: statusRes.errorMessage,
        httpStatus: statusRes.status,
      };
    }

    const statusPayload = statusRes.data;

    const filesRes = await fetchJsonSafely<BackendFilesResponse>(
      `${resolved.url}/api/v1/inspections/${inspectionId}/files`,
      { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
    );
    const files =
      filesRes.ok && Array.isArray(filesRes.data?.files)
        ? filesRes.data.files
        : [];

    if (statusPayload.status !== 'COMPLETED') {
      const result = mapBackendInspectionToResult({
        inspectionId: String(statusPayload.inspection_id),
        status: statusPayload.status,
        resultStatus: statusPayload.result_status,
        profile: statusPayload.profile,
        createdAt: statusPayload.created_at,
        completedAt: statusPayload.completed_at,
        errorCode: statusPayload.error_code,
        errorMessage: statusPayload.error_message,
        measurements: [],
        report: null,
        files,
        baseUrl: resolved.url,
      });
      return { ok: true, data: result };
    }

    const [measurementsRes, reportRes] = await Promise.all([
      fetchJsonSafely<BackendMeasurementsResponse>(
        `${resolved.url}/api/v1/inspections/${inspectionId}/measurements?limit=200&offset=0`,
        { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
      ),
      fetchJsonSafely<BackendReportResponse>(
        `${resolved.url}/api/v1/inspections/${inspectionId}/report`,
        { signal, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
      ),
    ]);

    const measurements =
      measurementsRes.ok && Array.isArray(measurementsRes.data?.measurements)
        ? measurementsRes.data.measurements
        : [];
    const totalMeasurements =
      measurementsRes.ok && typeof measurementsRes.data?.total === 'number'
        ? measurementsRes.data.total
        : measurements.length;
    const truncated = totalMeasurements > measurements.length;

    const reportObj =
      reportRes.ok && reportRes.data && typeof reportRes.data.report === 'object'
        ? reportRes.data.report
        : null;

    const result = mapBackendInspectionToResult({
      inspectionId: String(statusPayload.inspection_id),
      status: statusPayload.status,
      resultStatus: statusPayload.result_status,
      profile: statusPayload.profile,
      createdAt: statusPayload.created_at,
      completedAt: statusPayload.completed_at,
      measurements,
      totalMeasurements,
      measurementsTruncated: truncated,
      report: reportObj,
      files,
      baseUrl: resolved.url,
    });

    return { ok: true, data: result };
  }

  async listHistoryRecords(
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionHistoryRecord[]>> {
    const pageRes = await this.listHistoryPage({ limit: 25, offset: 0 }, signal);
    if (!pageRes.ok || !pageRes.data) {
      return {
        ok: false,
        errorCode: pageRes.errorCode ?? 'UNKNOWN_ERROR',
        errorMessage: pageRes.errorMessage,
        httpStatus: pageRes.httpStatus,
      };
    }
    return { ok: true, data: pageRes.data.records };
  }
}

