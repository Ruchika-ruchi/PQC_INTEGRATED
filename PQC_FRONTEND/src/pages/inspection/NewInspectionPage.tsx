import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileBox,
  Info,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAppTranslation } from '../../i18n/LanguageContext';
import { inspectionProvider } from '../../data/providers/inspectionProvider';
import { createDemoInspectionResult } from '../../mocks/demoInspectionData';
import type {
  InspectionJob,
  InspectionResult,
  PartImageFile,
  StepReferenceFile,
  StepUploadStatus,
} from '../../types/inspection';
import {
  formatBytes,
  validateStepFile,
} from '../../utils/inspectionValidation';
import { InspectionResultsView } from '../../components/results/InspectionResultsView';
import { PartCapturePanel } from '../../components/inspection/PartCapturePanel';

type WorkflowStage = 1 | 2 | 3;

export const NewInspectionPage: React.FC = () => {
  const { t, effectiveReducedMotion } = useAppTranslation();
  const [stage, setStage] = useState<WorkflowStage>(1);

  const [selectedStepFile, setSelectedStepFile] = useState<File | null>(null);
  const [stepReference, setStepReference] = useState<StepReferenceFile | null>(
    () => inspectionProvider.getStoredStepReference(),
  );
  const [stepStatus, setStepStatus] = useState<StepUploadStatus>(() => {
    const stored = inspectionProvider.getStoredStepReference();
    if (!stored) return 'idle';
    return stored.requiresReattach ? 'error' : 'success';
  });
  const [stepError, setStepError] = useState<string | null>(() => {
    const stored = inspectionProvider.getStoredStepReference();
    if (stored?.requiresReattach) {
      return `Previously selected STEP file "${stored.fileName}" is no longer in browser memory after reload. Re-select it to run drawing comparison, or remove it to run image-only (auto) inspection.`;
    }
    return null;
  });
  const [isDraggingStep, setIsDraggingStep] = useState(false);
  const [stageUnlockHint, setStageUnlockHint] = useState<string | null>(null);
  const stepInputRef = useRef<HTMLInputElement | null>(null);
  const capturePanelRef = useRef<HTMLDivElement | null>(null);
  const stepPanelRef = useRef<HTMLElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const [partImage, setPartImage] = useState<PartImageFile | null>(null);

  const [job, setJob] = useState<InspectionJob | null>(null);
  const [demoResult, setDemoResult] = useState<InspectionResult | null>(null);
  const [stage3Loading, setStage3Loading] = useState(false);
  const [stage3Error, setStage3Error] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
      uploadAbortRef.current?.abort();
      submitAbortRef.current?.abort();
    };
  }, []);

  const scrollToCapturePanel = () => {
    capturePanelRef.current?.scrollIntoView({
      behavior: effectiveReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  const scrollToStepPanel = () => {
    stepPanelRef.current?.scrollIntoView({
      behavior: effectiveReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  const handleStepFileSelection = (file: File | undefined) => {
    if (!file) return;
    setStepError(null);
    setStageUnlockHint(null);
    setStepStatus('validating');
    const check = validateStepFile(file);
    if (!check.valid) {
      setSelectedStepFile(null);
      setStepReference(null);
      inspectionProvider.clearStoredStepReference();
      setStepStatus('error');
      if (check.reasonCode === 'DXF_NOT_SUPPORTED') {
        setStepError(t.inspection.stage1ErrorDxf);
      } else if (check.reasonCode === 'EMPTY_FILE') {
        setStepError(t.inspection.stage1ErrorEmpty);
      } else if (check.reasonCode === 'FILE_TOO_LARGE') {
        setStepError(t.inspection.stage1ErrorTooLarge);
      } else {
        setStepError(t.inspection.stage1ErrorFormat);
      }
      return;
    }

    setSelectedStepFile(file);
    setStepReference(null);
    setStepStatus('selected');
  };

  const runStepUpload = async (fileToUpload: File) => {
    setStepError(null);
    setStepStatus('uploading');

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      const res = await inspectionProvider.uploadStepModel(
        fileToUpload,
        controller.signal,
      );
      if (!res.ok || !res.data) {
        if (res.errorCode === 'UPLOAD_CANCELLED') {
          setStepStatus('cancelled');
          return;
        }
        setStepStatus('error');
        setStepError(res.errorMessage || t.inspection.stage1ErrorGeneric);
        return;
      }

      setStepReference(res.data);
      setStepStatus('success');
      setStageUnlockHint(null);

      autoAdvanceTimerRef.current = window.setTimeout(() => {
        setStage(2);
        window.scrollTo({
          top: 0,
          behavior: effectiveReducedMotion ? 'auto' : 'smooth',
        });
      }, 450);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStepStatus('cancelled');
      } else {
        setStepStatus('error');
        setStepError(t.inspection.stage1ErrorGeneric);
      }
    }
  };

  const handleUploadStep = async () => {
    if (!selectedStepFile) return;
    await runStepUpload(selectedStepFile);
  };

  const handleLoadSampleStep = async (autoUpload = true) => {
    const sampleContent =
      'ISO-10303-21;\nHEADER;\nFILE_NAME("circular_housing_demo.step");\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
    const sampleFile = new File([sampleContent], 'circular_housing_demo.step', {
      type: 'application/step',
    });
    handleStepFileSelection(sampleFile);
    if (autoUpload) {
      await runStepUpload(sampleFile);
    }
  };

  const handleCancelStepUpload = () => {
    uploadAbortRef.current?.abort();
    setStepStatus('cancelled');
  };

  const handleRemoveStepFile = () => {
    if (autoAdvanceTimerRef.current) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    setSelectedStepFile(null);
    setStepReference(null);
    inspectionProvider.clearStoredStepReference();
    setStepError(null);
    setStageUnlockHint(null);
    setStepStatus('idle');
    if (stepInputRef.current) {
      stepInputRef.current.value = '';
    }
  };

  const hasValidStagedStep =
    Boolean(stepReference) &&
    !stepReference?.requiresReattach &&
    !stepReference?.isPlaceholder &&
    inspectionProvider.hasStagedStepFile();

  const resolveEffectiveStepReference = (): StepReferenceFile =>
    hasValidStagedStep && stepReference
      ? stepReference
      : {
          id: 'no-step-auto-mode',
          fileName: 'None (auto image-only profile)',
          fileSizeBytes: 0,
          extension: '.step',
          uploadedAt: new Date().toISOString(),
          uploadMode: 'staged',
          partLabel: 'Auto Image-Only Inspection',
          isPlaceholder: true,
        };

  const handleContinueToInspection = async () => {
    if (!partImage || stage3Loading) return;
    if (stepReference?.requiresReattach) {
      setStepError(
        `Re-attach "${stepReference.fileName}" or remove it before running inspection.`,
      );
      scrollToStepPanel();
      return;
    }

    setStage(3);
    setDemoResult(null);
    setStage3Error(null);
    setStage3Loading(true);
    window.scrollTo({
      top: 0,
      behavior: effectiveReducedMotion ? 'auto' : 'smooth',
    });

    const controller = new AbortController();
    submitAbortRef.current = controller;

    const res = await inspectionProvider.submitInspectionJob(
      resolveEffectiveStepReference(),
      partImage,
      controller.signal,
    );
    setStage3Loading(false);
    if (res.ok && res.data) {
      setJob(res.data);
    } else if (res.errorCode !== 'UPLOAD_CANCELLED') {
      setStage3Error(res.errorMessage || 'Backend inspection failed.');
    }
  };

  const handleCancelInspection = () => {
    submitAbortRef.current?.abort();
    setStage3Loading(false);
    setStage3Error('Inspection request cancelled.');
  };

  const handleLoadDemoResult = () => {
    const demo = createDemoInspectionResult(
      resolveEffectiveStepReference(),
      partImage ?? undefined,
    );
    setDemoResult(demo);
  };

  const handleResetAll = () => {
    submitAbortRef.current?.abort();
    handleRemoveStepFile();
    if (partImage?.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(partImage.previewUrl);
    }
    setPartImage(null);
    setJob(null);
    setDemoResult(null);
    setStage3Loading(false);
    setStage3Error(null);
    setStage(1);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#17232D]">
              {t.inspection.pageHeading}
            </h1>
            <p className="mt-1 text-sm text-[#455563]">
              {t.inspection.pageSupport}
            </p>
          </div>

          <ol className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <li>
              <button
                type="button"
                onClick={() => {
                  setStageUnlockHint(null);
                  if (stage === 1) {
                    scrollToStepPanel();
                  } else {
                    setStage(1);
                  }
                }}
                className={`rounded-md border px-3 py-1.5 whitespace-nowrap transition-colors ${
                  stage === 1
                    ? 'border-[#087E8B] bg-[#087E8B] text-white'
                    : hasValidStagedStep
                      ? 'border-[#16A36A]/40 bg-[#16A36A]/10 text-[#16A36A] hover:bg-[#16A36A]/15'
                      : 'border-[#DCE3E8] bg-[#F2F5F7] text-[#647586]'
                }`}
              >
                {t.inspection.stage1Indicator}
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => {
                  if (hasValidStagedStep) {
                    setStageUnlockHint(null);
                    setStage(2);
                  } else {
                    setStageUnlockHint(t.inspection.stage1UnlockNotice);
                    scrollToStepPanel();
                  }
                }}
                className={`rounded-md border px-3 py-1.5 whitespace-nowrap transition-colors ${
                  stage === 2
                    ? 'border-[#087E8B] bg-[#087E8B] text-white'
                    : partImage
                      ? 'border-[#16A36A]/40 bg-[#16A36A]/10 text-[#16A36A] hover:bg-[#16A36A]/15'
                      : hasValidStagedStep
                        ? 'border-[#087E8B]/40 bg-[#087E8B]/8 text-[#087E8B] hover:bg-[#087E8B]/15'
                        : 'border-[#DCE3E8] bg-[#F2F5F7] text-[#647586] hover:border-[#087E8B]/50 hover:text-[#17232D]'
                }`}
              >
                {t.inspection.stage2Indicator}
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => {
                  if (partImage) {
                    setStageUnlockHint(null);
                    setStage(3);
                  }
                }}
                className={`rounded-md border px-3 py-1.5 whitespace-nowrap transition-colors ${
                  stage === 3
                    ? 'border-[#087E8B] bg-[#087E8B] text-white'
                    : partImage
                      ? 'border-[#087E8B]/40 bg-[#087E8B]/8 text-[#087E8B] hover:bg-[#087E8B]/15'
                      : 'border-[#DCE3E8] bg-[#F2F5F7] text-[#647586]'
                }`}
              >
                {t.inspection.stage3Indicator}
              </button>
            </li>
          </ol>
        </div>

        {/* Transparent Inspection Mode Banner */}
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#DCE3E8] bg-[#F2F5F7] px-3.5 py-2 text-xs text-[#455563]">
          <Info className="h-4 w-4 shrink-0 text-[#087E8B]" aria-hidden="true" />
          <span>
            Active inspection mode:{' '}
            <strong className="font-semibold text-[#17232D]">
              {hasValidStagedStep
                ? `DRAWING mode (comparing against staged STEP file "${stepReference?.fileName}")`
                : 'AUTO mode (image-only feature detection in pixels — attach a .step file below for CAD comparison)'}
            </strong>
          </span>
        </div>
      </section>

      <AnimatePresence mode="wait">
        {stage === 1 && (
          <motion.div
            key="stage-1"
            initial={effectiveReducedMotion ? false : { opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={effectiveReducedMotion ? undefined : { opacity: 0, x: -18 }}
            transition={
              effectiveReducedMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }
            }
            className="mx-auto max-w-4xl space-y-6"
          >
            <div ref={capturePanelRef} className="scroll-mt-6">
              <PartCapturePanel
                variant="quick"
                headingId="quick-capture-heading"
                stepReference={hasValidStagedStep ? stepReference : null}
                partImage={partImage}
                onPartImageChange={setPartImage}
                onRequestScrollToStep={scrollToStepPanel}
                onContinueToInspection={handleContinueToInspection}
              />
            </div>

            <section
              ref={stepPanelRef}
              id="step-upload-panel"
              aria-labelledby="stage1-heading"
              className="scroll-mt-6 rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6 sm:p-8"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2
                    id="stage1-heading"
                    className="font-display text-xl font-bold text-[#17232D]"
                  >
                    {t.inspection.stage1Heading}
                  </h2>
                  <p className="mt-1 text-xs font-medium text-[#087E8B]">
                    {t.inspection.stage1ConditionalNote}
                  </p>
                  <p className="mt-0.5 text-xs text-[#647586]">
                    {t.inspection.stage1FormatNote}
                  </p>
                </div>
              </div>

              {hasValidStagedStep && stepReference && !selectedStepFile ? (
                <div className="mt-5 flex flex-col gap-4 rounded-xl border border-[#16A36A]/35 bg-[#16A36A]/8 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className="h-5 w-5 shrink-0 mt-0.5 text-[#16A36A]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-semibold text-[#17232D]">
                        Staged STEP Reference:{' '}
                        <span className="font-mono">{stepReference.fileName}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-[#455563]">
                        Validated and staged locally ({formatBytes(stepReference.fileSizeBytes)}). It will be uploaded with your part photo to run in drawing comparison mode.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={scrollToCapturePanel}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#087E8B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#066875]"
                    >
                      <span>Back to Camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveStepFile}
                      className="inline-flex items-center gap-1 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#DC5454] hover:border-[#DC5454]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.inspection.stage1RemoveBtn}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingStep(true);
                  }}
                  onDragLeave={() => setIsDraggingStep(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingStep(false);
                    handleStepFileSelection(e.dataTransfer.files?.[0]);
                  }}
                  className={`mt-5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                    isDraggingStep
                      ? 'border-[#087E8B] bg-[#087E8B]/5'
                      : 'border-[#DCE3E8] bg-[#F2F5F7]'
                  }`}
                >
                  <div className="rounded-lg bg-[#FFFFFF] p-3 border border-[#DCE3E8] text-[#087E8B]">
                    <FileBox className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <p className="mt-4 max-w-md text-sm text-[#455563]">
                    {t.inspection.stage1DropPrompt}
                  </p>
                  <input
                    ref={stepInputRef}
                    id="step-file-input"
                    type="file"
                    accept=".step,.stp"
                    className="hidden"
                    onChange={(e) => handleStepFileSelection(e.target.files?.[0])}
                  />
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => stepInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-md border border-[#087E8B] bg-[#FFFFFF] px-4 py-2 text-sm font-semibold text-[#087E8B] hover:bg-[#087E8B] hover:text-white transition-colors"
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      <span>{t.inspection.stage1ChooseFile}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLoadSampleStep(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#455563] hover:border-[#087E8B] hover:text-[#087E8B] transition-colors"
                    >
                      <FileBox className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.inspection.stage1SampleBtn}</span>
                    </button>
                  </div>
                </div>
              )}

              {stageUnlockHint && (
                <div
                  role="status"
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5A12A]/45 bg-[#E5A12A]/12 px-4 py-3 text-xs sm:text-sm text-[#94620B]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle
                      className="h-4 w-4 shrink-0 mt-0.5 text-[#E5A12A]"
                      aria-hidden="true"
                    />
                    <span>{stageUnlockHint}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLoadSampleStep(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#087E8B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#066875] transition-colors whitespace-nowrap"
                  >
                    <span>{t.inspection.stage1UnlockQuickBtn}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {stepError && (
                <div
                  role="alert"
                  className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-[#DC5454]/40 bg-[#DC5454]/8 px-4 py-3 text-xs sm:text-sm text-[#DC5454]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{stepError}</span>
                  </div>
                  {stepReference?.requiresReattach && (
                    <button
                      type="button"
                      onClick={handleRemoveStepFile}
                      className="shrink-0 rounded border border-[#DC5454]/50 bg-white px-2.5 py-1 text-xs font-medium text-[#DC5454] hover:bg-[#DC5454] hover:text-white"
                    >
                      Clear Stale Reference
                    </button>
                  )}
                </div>
              )}

              {selectedStepFile && (
                <div className="mt-5 rounded-lg border border-[#DCE3E8] bg-[#E9EFF2] p-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs text-[#647586]">
                        {t.inspection.stage1SelectedLabel}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-sm font-semibold text-[#17232D]">
                        {selectedStepFile.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[#647586] tabular-nums">
                        {t.inspection.stage1SizeLabel}:{' '}
                        {formatBytes(selectedStepFile.size)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {stepStatus === 'uploading' ? (
                        <button
                          type="button"
                          onClick={handleCancelStepUpload}
                          className="rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#DC5454] hover:border-[#DC5454]"
                        >
                          {t.inspection.stage1CancelBtn}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => stepInputRef.current?.click()}
                            className="rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#455563] hover:text-[#17232D]"
                          >
                            {t.inspection.stage1ReplaceBtn}
                          </button>
                          <button
                            type="button"
                            onClick={handleRemoveStepFile}
                            className="inline-flex items-center gap-1 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#DC5454] hover:border-[#DC5454]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.inspection.stage1RemoveBtn}</span>
                          </button>
                          {stepStatus !== 'success' && (
                            <button
                              type="button"
                              onClick={handleUploadStep}
                              className="inline-flex items-center gap-2 rounded-md bg-[#087E8B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#066875] transition-colors"
                            >
                              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Stage STEP File</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {stepStatus === 'uploading' && (
                    <div className="mt-4 space-y-2">
                      <div className="flex items-center gap-2.5 text-xs font-medium text-[#087E8B]">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Validating and staging STEP file locally...</span>
                      </div>
                    </div>
                  )}

                  {stepStatus === 'success' && (
                    <motion.div
                      role="status"
                      initial={effectiveReducedMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22 }}
                      className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#16A36A]/40 bg-[#16A36A]/10 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#16A36A]"
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>STEP file validated and staged for drawing-mode inspection.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStage(2)}
                        className="inline-flex items-center gap-1 rounded bg-[#16A36A] px-2.5 py-1 text-xs font-semibold text-white shrink-0 hover:bg-[#128a58] transition-colors"
                      >
                        <span>Next</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </motion.div>
                  )}
                </div>
              )}
            </section>
          </motion.div>
        )}

        {stage === 2 && hasValidStagedStep && stepReference && (
          <motion.div
            key="stage-2"
            initial={effectiveReducedMotion ? false : { opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={effectiveReducedMotion ? undefined : { opacity: 0, x: -18 }}
            transition={
              effectiveReducedMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }
            }
          >
            <PartCapturePanel
              variant="stage2"
              headingId="stage2-heading"
              stepReference={stepReference}
              partImage={partImage}
              onPartImageChange={setPartImage}
              onBackToStep={() => setStage(1)}
              onContinueToInspection={handleContinueToInspection}
            />
          </motion.div>
        )}

        {stage === 3 && partImage && (
          <motion.div
            key="stage-3"
            initial={effectiveReducedMotion ? false : { opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={effectiveReducedMotion ? undefined : { opacity: 0, x: -18 }}
            transition={
              effectiveReducedMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }
            }
            className="space-y-6"
          >
            <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#17232D]">
                    {t.inspection.stage3Heading}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#647586]">
                    <span className="font-mono text-[#17232D]">
                      {hasValidStagedStep
                        ? stepReference?.fileName
                        : 'None (auto image-only profile)'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#17232D]">
                      {partImage.fileName}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={stage3Loading}
                    onClick={() => setStage(hasValidStagedStep ? 2 : 1)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE3E8] bg-[#F2F5F7] px-3.5 py-2 text-xs font-medium text-[#17232D] hover:border-[#087E8B] disabled:opacity-50"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.inspection.stage3BackToImageBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#455563] hover:text-[#17232D]"
                  >
                    {t.inspection.stage3StartAnotherBtn}
                  </button>
                </div>
              </div>

              {stage3Loading ? (
                <div className="mt-8 space-y-3">
                  <div className="flex items-center justify-between gap-3 max-w-md">
                    <div className="flex items-center gap-3 text-sm font-medium text-[#087E8B]">
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      <span>
                        Running PartVision inspection ({hasValidStagedStep ? 'drawing' : 'auto'} profile)...
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCancelInspection}
                      className="rounded border border-[#DC5454]/40 bg-white px-2.5 py-1 text-xs font-medium text-[#DC5454] hover:bg-[#DC5454] hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="relative h-1.5 max-w-md overflow-hidden rounded-full bg-[#DCE3E8]">
                    <motion.div
                      initial={{ x: '-45%' }}
                      animate={
                        effectiveReducedMotion
                          ? { x: '0%' }
                          : { x: ['-45%', '145%'] }
                      }
                      transition={
                        effectiveReducedMotion
                          ? { duration: 0 }
                          : { duration: 1.15, repeat: Infinity, ease: 'easeInOut' }
                      }
                      className="h-full w-2/5 rounded-full bg-[#087E8B]"
                    />
                  </div>
                </div>
              ) : !(job?.result ?? demoResult) ? (
                <div className="mt-6 rounded-xl border border-[#DCE3E8] bg-[#F2F5F7] p-6">
                  <h3 className="font-display text-base font-semibold text-[#17232D]">
                    {t.inspection.stage3AwaitingTitle}
                  </h3>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#455563]">
                    {t.inspection.stage3AwaitingBody}
                  </p>
                  {stage3Error && (
                    <p className="mt-2 text-xs font-medium text-[#DC5454]">
                      Error: {stage3Error}
                    </p>
                  )}

                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleContinueToInspection}
                      className="inline-flex items-center gap-2 rounded-md bg-[#087E8B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#066875] transition-colors"
                    >
                      <span>Retry Backend Inspection</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadDemoResult}
                      className="inline-flex items-center gap-2 rounded-md border border-[#087E8B] bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#087E8B] hover:bg-[#087E8B] hover:text-white transition-colors"
                    >
                      <span>{t.inspection.stage3LoadDemoBtn}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            {(job?.result ?? demoResult) && (
              <InspectionResultsView result={(job?.result ?? demoResult)!} />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
