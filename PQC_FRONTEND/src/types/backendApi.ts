export type BackendInspectionStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type BackendFileKind =
  | 'SOURCE_IMAGE'
  | 'SOURCE_DRAWING'
  | 'ANNOTATED_IMAGE'
  | 'REPORT_JSON'
  | 'MEASUREMENTS_CSV'
  | 'DEBUG_IMAGE';

export interface BackendFileMetadata {
  file_id: string;
  kind: BackendFileKind;
  original_filename: string | null;
  media_type: string | null;
  size_bytes: number | null;
  created_at: string;
  content_url: string | null;
}

export interface BackendFilesResponse {
  files: BackendFileMetadata[];
}

export interface BackendFeatureNominal {
  x?: number | null;
  y?: number | null;
  d?: number | null;
}

export interface BackendFeatureMeasured {
  x?: number | null;
  y?: number | null;
  size?: number | null;
  d?: number | null;
}

export interface BackendFeatureMeasurement {
  feature_id: string;
  kind?: string | null;
  status: string;
  dimension_check?: string | null;
  detected?: boolean | null;
  nominal?: BackendFeatureNominal | null;
  measured?: BackendFeatureMeasured | null;
  position_dev_mm?: number | null;
  diameter_dev_mm?: number | null;
  rms_mm?: number | null;
  max_excess_mm?: number | null;
  max_shortfall_mm?: number | null;
  fraction_out?: number | null;
  edge_found?: number | null;
  shape?: string | null;
  note?: string | null;
}

export interface BackendMeasurementsResponse {
  inspection_id: string;
  measurements: BackendFeatureMeasurement[];
  total: number;
  limit: number;
  offset: number;
}

export interface BackendReportResponse {
  inspection_id: string;
  report: BackendEngineReport;
}

export interface BackendEngineReport {
  image_size_wh?: [number, number];
  profile?: string;
  detection_scale?: number | null;
  px_per_mm?: number | null;
  mm_per_px?: number | null;
  outer_rim_fit?: {
    x?: number;
    y?: number;
    r?: number;
    d?: number;
    std?: number;
  } | null;
  bore?: {
    x?: number;
    y?: number;
    r?: number;
    d?: number;
    std?: number;
  } | null;
  bolt_circle?: {
    fit_x?: number;
    fit_y?: number;
    fit_R?: number;
    fit_d?: number;
    mean_R?: number;
    fit_std?: number;
  } | null;
  holes?: Array<{
    n?: number | string;
    x?: number;
    y?: number;
    r?: number;
    d?: number;
    R?: number;
    ang?: number;
    type?: string;
    shape?: string;
    quality_ok?: boolean;
    fit_std?: number;
  }>;
  holes_generic?: Array<{
    n?: number | string;
    x?: number;
    y?: number;
    d?: number;
    eq_d?: number;
    R?: number;
    ang?: number;
    shape?: string;
    source?: string;
    contains_origin?: boolean;
    fit?: { std?: number };
  }>;
  off_circle_holes?: Array<{
    n?: number | string;
    x?: number;
    y?: number;
    r?: number;
    d?: number;
    R?: number;
    ang?: number;
    dev_pct?: number;
    reason?: string;
  }>;
  notches?: Array<{
    name?: string;
    start?: number;
    end?: number;
    span?: number;
    mid?: number;
    max_depth?: number;
  }>;
  blob_census?: {
    count?: number;
    matched?: number;
  } | null;
  warnings?: string[];
  notes?: string[];
  source_files?: {
    image?: string;
    drawing?: string;
  };
  [key: string]: unknown;
}

export interface BackendInspectionSubmissionResponse {
  inspection_id: string;
  status: 'COMPLETED';
  profile?: string | null;
  result_status?: string | null;
  summary: Record<string, unknown>;
  report?: BackendEngineReport | null;
  measurements: BackendFeatureMeasurement[];
  total_measurements: number;
  measurements_truncated: boolean;
  files: BackendFileMetadata[];
  status_url: string;
  report_url: string;
  measurements_url: string;
  files_url: string;
  created_at: string;
  started_at: string;
  completed_at: string;
}

export interface BackendInspectionStatusResponse {
  inspection_id: string;
  status: BackendInspectionStatus;
  result_status?: string | null;
  profile?: string | null;
  summary?: Record<string, unknown> | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  error_code?: string | null;
  error_message?: string | null;
}

export interface BackendInspectionHistoryItem {
  inspection_id: string;
  status: BackendInspectionStatus;
  result_status?: string | null;
  profile?: string | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  summary?: Record<string, unknown> | null;
}

export interface BackendInspectionHistoryResponse {
  inspections: BackendInspectionHistoryItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface BackendErrorResponse {
  error_code: string;
  message: string;
  details?: Array<{
    location?: Array<string | number> | null;
    error_code: string;
    message: string;
  }> | null;
}
