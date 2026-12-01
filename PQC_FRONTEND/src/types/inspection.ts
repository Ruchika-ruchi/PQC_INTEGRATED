export type LanguageCode = 'en' | 'kn' | 'hi';

export type CoreFeatureStatus =
  | 'OK'
  | 'DETECTED'
  | 'DEVIATES'
  | 'MISSING'
  | 'NOT MEASURED';

export type FeatureStatus = CoreFeatureStatus | 'UNKNOWN' | (string & {});

export type OverallVerdict = 'PERFECT' | 'NOT CONFIRMED' | 'MISMATCH';

export type MeasurementUnit = 'mm' | 'px';

export type InspectionProfileMode = 'auto' | 'inspect' | 'drawing';

export type StepUploadStatus =
  | 'idle'
  | 'selected'
  | 'validating'
  | 'uploading'
  | 'success'
  | 'error'
  | 'cancelled';

export type CameraPermissionState =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'busy'
  | 'insecure_context'
  | 'error';

export type InspectionProcessingState =
  | 'idle'
  | 'ready'
  | 'processing'
  | 'awaiting_backend'
  | 'completed'
  | 'partial'
  | 'error';

export interface StepReferenceFile {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  extension: '.step' | '.stp';
  uploadedAt: string;
  uploadMode: 'staged' | 'backend' | 'mock';
  partLabel?: string;
  /** True when only metadata was restored from localStorage and the raw File must be re-selected before running drawing mode. */
  requiresReattach?: boolean;
  /** True when representing an auto photo-only run with no STEP file attached. */
  isPlaceholder?: boolean;
}

export interface PartImageFile {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: 'image/jpeg' | 'image/png';
  source: 'camera' | 'upload';
  previewUrl: string;
  capturedAt: string;
  width?: number;
  height?: number;
  rawFile?: File;
}

export interface InspectionFeatureCoordinate {
  x: number;
  y: number;
  radius?: number;
  unit?: 'percent' | 'px';
}

export interface InspectionFeatureResult {
  id: string;
  markerId?: string;
  name: string;
  featureType: string;
  status: FeatureStatus;
  /** Explicit unit of nominal/measured/deviation values ('mm' for calibrated/CAD measurements, 'px' for uncalibrated image measurements). */
  measurementUnit?: MeasurementUnit;
  nominalMm?: number | null;
  measuredMm?: number | null;
  /** Primary deviation value kept for backwards compatibility; equals diameterDeviationMm when available. */
  deviationMm?: number | null;
  /** Diameter / size deviation in mm (never mixed with position deviation). */
  diameterDeviationMm?: number | null;
  /** Center position deviation in mm (never mixed with diameter deviation). */
  positionDeviationMm?: number | null;
  dimensionalToleranceMm?: number | null;
  detectionToleranceMm?: number | null;
  measurementUncertaintyMm?: number | null;
  rmsMm?: number | null;
  maxExcessMm?: number | null;
  maxShortfallMm?: number | null;
  fractionOut?: number | null;
  edgeFound?: number | null;
  dimensionCheck?: string | null;
  detected?: boolean | null;
  guardBandCantVerify?: boolean;
  position?: InspectionFeatureCoordinate;
  measurementMethod?: string;
  notes?: string;
}

export interface ToleranceConfig {
  default_mm?: number;
  detect_position_mm?: number;
  detect_size_mm?: number;
}

export interface InspectionAnnotatedImage {
  label: string;
  imageUrl: string;
  kind: 'annotated' | 'original' | 'alignment_overlay';
  width?: number;
  height?: number;
}

export interface BackendArtifactLink {
  fileId: string;
  kind:
    | 'SOURCE_IMAGE'
    | 'SOURCE_DRAWING'
    | 'ANNOTATED_IMAGE'
    | 'REPORT_JSON'
    | 'MEASUREMENTS_CSV'
    | 'DEBUG_IMAGE';
  fileName: string;
  mediaType?: string | null;
  sizeBytes?: number | null;
  downloadUrl: string;
}

export interface InspectionReport {
  reportId: string;
  generatedAt: string;
  exportFormats: Array<'csv' | 'json'>;
  inspectorNote?: string;
}

export interface InspectionResult {
  inspectionId: string;
  jobId: string;
  partName: string;
  stepReference: StepReferenceFile;
  partImage?: PartImageFile;
  /** Undefined when backend returns result_status: null (e.g. uncalibrated photo-only run). */
  verdict?: OverallVerdict;
  backendStatus?: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  executionProfile?: InspectionProfileMode;
  errorCode?: string | null;
  errorMessage?: string | null;
  isDemoData: boolean;
  inspectedAt: string;
  processingDurationMs?: number;
  imageDimensionsPx?: [number, number];
  measurementUnit?: MeasurementUnit;
  totalMeasurements?: number;
  measurementsTruncated?: boolean;
  features: InspectionFeatureResult[];
  annotatedImages: InspectionAnnotatedImage[];
  backendArtifacts?: BackendArtifactLink[];
  report?: InspectionReport;
  tolerance?: ToleranceConfig;
  guardBandNote?: string;
  softWallNote?: string;
  warnings?: string[];
}

export interface InspectionJob {
  jobId: string;
  state: InspectionProcessingState;
  stepReference: StepReferenceFile;
  partImage: PartImageFile;
  createdAt: string;
  progressPercent?: number;
  message?: string;
  result?: InspectionResult;
  errorMessage?: string;
}

export interface InspectionHistoryRecord {
  inspectionId: string;
  partName: string;
  stepFileName: string;
  inspectedAt: string;
  verdict?: OverallVerdict;
  backendStatus?: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  errorMessage?: string | null;
  featureCount: number;
  isDemoData: boolean;
  /** Present when full inspection details have been hydrated; undefined on lightweight summary rows until opened. */
  result?: InspectionResult;
}

export interface PaginatedHistoryResult {
  records: InspectionHistoryRecord[];
  total: number;
  limit: number;
  offset: number;
}

export type ApiErrorCode =
  | 'INVALID_FORMAT'
  | 'FILE_TOO_LARGE'
  | 'UPLOAD_CANCELLED'
  | 'UPLOAD_FAILED'
  | 'BACKEND_PENDING'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE'
  | 'MISCONFIGURED_BACKEND'
  | 'UNKNOWN_ERROR';

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  errorCode?: ApiErrorCode;
  errorMessage?: string;
  httpStatus?: number;
  isMockResponse?: boolean;
}

export interface OperatorPreferences {
  operatorName: string;
  stationLabel: string;
  units: 'mm';
  reducedMotionOverride: boolean;
}
