import type {
  InspectionFeatureResult,
  InspectionHistoryRecord,
  InspectionResult,
  MeasurementUnit,
} from '../types/inspection';

export const MAX_STEP_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export interface FileValidationResult {
  valid: boolean;
  extension?: string;
  reasonCode?:
    | 'EMPTY_FILE'
    | 'DXF_NOT_SUPPORTED'
    | 'UNSUPPORTED_STEP_FORMAT'
    | 'INVALID_STEP_CONTENT'
    | 'UNSUPPORTED_IMAGE_FORMAT'
    | 'FILE_TOO_LARGE';
}

export function getFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot === -1 || lastDot === trimmed.length - 1) {
    return '';
  }
  return trimmed.slice(lastDot);
}

export function validateStepFile(file: {
  name: string;
  size: number;
}): FileValidationResult {
  if (file.size <= 0) {
    return { valid: false, reasonCode: 'EMPTY_FILE' };
  }
  const ext = getFileExtension(file.name);
  if (ext === '.dxf') {
    return { valid: false, extension: ext, reasonCode: 'DXF_NOT_SUPPORTED' };
  }
  if (ext !== '.step' && ext !== '.stp') {
    return {
      valid: false,
      extension: ext,
      reasonCode: 'UNSUPPORTED_STEP_FORMAT',
    };
  }
  if (file.size > MAX_STEP_FILE_BYTES) {
    return { valid: false, extension: ext, reasonCode: 'FILE_TOO_LARGE' };
  }
  return { valid: true, extension: ext };
}

/**
 * Validates that a STEP/STP file actually begins with an ISO-10303-21 header
 * rather than trusting the filename extension alone.
 */
export async function validateStepFileContent(
  file: Blob,
  fileName: string,
): Promise<FileValidationResult> {
  const metaCheck = validateStepFile({ name: fileName, size: file.size });
  if (!metaCheck.valid) {
    return metaCheck;
  }

  try {
    const headerSlice = file.slice(0, 512);
    const headerText =
      typeof headerSlice.text === 'function'
        ? await headerSlice.text()
        : await new Response(headerSlice).text();
    const normalized = headerText.replace(/^\uFEFF/, '').trimStart();
    if (!normalized.startsWith('ISO-10303-21')) {
      return {
        valid: false,
        extension: metaCheck.extension,
        reasonCode: 'INVALID_STEP_CONTENT',
      };
    }
  } catch {
    return {
      valid: false,
      extension: metaCheck.extension,
      reasonCode: 'INVALID_STEP_CONTENT',
    };
  }

  return metaCheck;
}

export function validatePartImageFile(file: {
  name: string;
  size: number;
  type?: string;
}): FileValidationResult {
  if (file.size <= 0) {
    return { valid: false, reasonCode: 'EMPTY_FILE' };
  }
  const ext = getFileExtension(file.name);
  const validExt = ext === '.jpg' || ext === '.jpeg' || ext === '.png';
  const validMime =
    !file.type ||
    file.type === 'image/jpeg' ||
    file.type === 'image/jpg' ||
    file.type === 'image/png';

  if (!validExt || !validMime) {
    return {
      valid: false,
      extension: ext,
      reasonCode: 'UNSUPPORTED_IMAGE_FORMAT',
    };
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    return { valid: false, extension: ext, reasonCode: 'FILE_TOO_LARGE' };
  }
  return { valid: true, extension: ext };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMeasurementValue(
  value?: number | null,
  unit: MeasurementUnit = 'mm',
  signed = false,
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '—';
  }
  const decimals = unit === 'px' ? 2 : 3;
  const fixed = value.toFixed(decimals);
  if (signed && value > 0) {
    return `+${fixed} ${unit}`;
  }
  return `${fixed} ${unit}`;
}

export function formatMm(value?: number | null, signed = false): string {
  return formatMeasurementValue(value, 'mm', signed);
}

export function summarizeFeatureStatuses(
  features: InspectionFeatureResult[],
): Record<string, number> {
  const counts: Record<string, number> = {
    OK: 0,
    DETECTED: 0,
    DEVIATES: 0,
    MISSING: 0,
    'NOT MEASURED': 0,
  };
  for (const feature of features) {
    const key = feature.status || 'UNKNOWN';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function isWithinGuardBandUncertainty(
  feature: Pick<
    InspectionFeatureResult,
    'deviationMm' | 'dimensionalToleranceMm' | 'measurementUncertaintyMm' | 'guardBandCantVerify'
  >,
): boolean {
  if (feature.guardBandCantVerify) return true;
  if (
    feature.deviationMm === null ||
    feature.deviationMm === undefined ||
    feature.dimensionalToleranceMm === null ||
    feature.dimensionalToleranceMm === undefined ||
    feature.measurementUncertaintyMm === null ||
    feature.measurementUncertaintyMm === undefined
  ) {
    return false;
  }
  return (
    Math.abs(Math.abs(feature.deviationMm) - feature.dimensionalToleranceMm) <=
    feature.measurementUncertaintyMm
  );
}

export function computeDefaultDetectionTolerances(nominalSizeMm: number): {
  detect_position_mm: number;
  detect_size_mm: number;
} {
  const half = Math.max(0, nominalSizeMm) / 2;
  return {
    detect_position_mm: Number(Math.max(1.0, half).toFixed(3)),
    detect_size_mm: Number(Math.max(1.5, half).toFixed(3)),
  };
}

export function filterHistoryRecords(
  records: InspectionHistoryRecord[],
  options: {
    searchQuery?: string;
    verdictFilter?: string;
    dateFrom?: string;
    dateTo?: string;
  },
): InspectionHistoryRecord[] {
  const query = (options.searchQuery ?? '').trim().toLowerCase();
  const verdict = options.verdictFilter ?? 'ALL';
  const fromTime = options.dateFrom ? Date.parse(options.dateFrom) : NaN;
  const toTime = options.dateTo
    ? Date.parse(`${options.dateTo}T23:59:59.999Z`)
    : NaN;

  return records.filter((rec) => {
    if (query) {
      const hay =
        `${rec.inspectionId} ${rec.partName} ${rec.stepFileName} ${rec.backendStatus ?? ''}`.toLowerCase();
      if (!hay.includes(query)) {
        return false;
      }
    }
    if (verdict !== 'ALL') {
      if (verdict === 'FAILED') {
        if (rec.backendStatus !== 'FAILED') return false;
      } else if (rec.verdict !== verdict) {
        return false;
      }
    }
    const recTime = Date.parse(rec.inspectedAt);
    if (!Number.isNaN(fromTime) && (Number.isNaN(recTime) || recTime < fromTime)) {
      return false;
    }
    if (!Number.isNaN(toTime) && (Number.isNaN(recTime) || recTime > toTime)) {
      return false;
    }
    return true;
  });
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildInspectionCsvReport(result: InspectionResult): string {
  const headers = [
    'Inspection ID',
    'Part Name',
    'STEP Reference',
    'Overall Verdict',
    'Feature ID',
    'Feature Name',
    'Feature Type',
    'Status',
    'Unit',
    'Nominal',
    'Measured',
    'Diameter Deviation (mm)',
    'Position Deviation (mm)',
    'Dimensional Tolerance (mm)',
    'Measurement Uncertainty (mm)',
    'Notes',
  ];

  const rows = result.features.map((f) => {
    const unit = f.measurementUnit ?? result.measurementUnit ?? 'mm';
    const decimals = unit === 'px' ? 2 : 3;
    const diaDev = f.diameterDeviationMm ?? f.deviationMm;
    return [
      result.inspectionId,
      result.partName,
      result.stepReference.fileName,
      result.verdict ?? 'Not available',
      f.id,
      f.name,
      f.featureType,
      f.status,
      unit,
      f.nominalMm != null ? f.nominalMm.toFixed(decimals) : '',
      f.measuredMm != null ? f.measuredMm.toFixed(decimals) : '',
      diaDev != null ? diaDev.toFixed(3) : '',
      f.positionDeviationMm != null ? f.positionDeviationMm.toFixed(3) : '',
      f.dimensionalToleranceMm != null ? f.dimensionalToleranceMm.toFixed(3) : '',
      f.measurementUncertaintyMm != null
        ? f.measurementUncertaintyMm.toFixed(3)
        : '',
      f.notes ?? '',
    ];
  });

  return [headers, ...rows]
    .map((row) => row.map((cell) => escapeCsvCell(String(cell))).join(','))
    .join('\n');
}
