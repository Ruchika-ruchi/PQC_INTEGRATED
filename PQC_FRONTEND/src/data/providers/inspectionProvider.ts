import { BackendInspectionProvider } from '../adapters/backendInspectionProvider';
import type {
  ApiResult,
  InspectionHistoryRecord,
  InspectionJob,
  InspectionResult,
  PaginatedHistoryResult,
  PartImageFile,
  StepReferenceFile,
} from '../../types/inspection';

/**
 * Replaceable Data Provider Boundary for the PartVision backend.
 */
export interface InspectionDataProvider {
  getStoredStepReference(): StepReferenceFile | null;
  saveStoredStepReference(stepRef: StepReferenceFile): void;
  clearStoredStepReference(): void;
  hasStagedStepFile(): boolean;
  uploadStepModel(
    file: File,
    signal?: AbortSignal,
  ): Promise<ApiResult<StepReferenceFile>>;
  submitInspectionJob(
    stepRef: StepReferenceFile,
    partImage: PartImageFile,
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionJob>>;
  getInspectionSummaryCount(signal?: AbortSignal): Promise<ApiResult<number>>;
  listHistoryPage(
    options?: { limit?: number; offset?: number; resultStatus?: string },
    signal?: AbortSignal,
  ): Promise<ApiResult<PaginatedHistoryResult>>;
  getInspectionDetail(
    inspectionId: string,
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionResult>>;
  listHistoryRecords(
    signal?: AbortSignal,
  ): Promise<ApiResult<InspectionHistoryRecord[]>>;
}

export const inspectionProvider: InspectionDataProvider =
  new BackendInspectionProvider();
