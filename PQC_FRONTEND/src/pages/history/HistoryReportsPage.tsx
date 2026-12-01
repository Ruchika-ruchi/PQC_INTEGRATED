import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileBarChart2,
  FolderOpen,
  Loader2,
  Printer,
  Search,
} from 'lucide-react';
import { useAppTranslation } from '../../i18n/LanguageContext';
import { inspectionProvider } from '../../data/providers/inspectionProvider';
import { createDemoHistoryRecords } from '../../mocks/demoInspectionData';
import type {
  InspectionHistoryRecord,
  InspectionResult,
} from '../../types/inspection';
import {
  buildInspectionCsvReport,
  filterHistoryRecords,
} from '../../utils/inspectionValidation';
import { VerdictIndicator } from '../../components/ui/StatusBadge';
import { InspectionResultsView } from '../../components/results/InspectionResultsView';

type ActiveTab = 'history' | 'analysis' | 'reports';
type DeviationMetric = 'diameter' | 'position';

const PAGE_SIZE = 15;

export const HistoryReportsPage: React.FC = () => {
  const { t, effectiveReducedMotion } = useAppTranslation();
  const [activeTab, setActiveTab] = useState<ActiveTab>('history');
  const [records, setRecords] = useState<InspectionHistoryRecord[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [pageOffset, setPageOffset] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, InspectionResult>>({});
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [deviationMetric, setDeviationMetric] = useState<DeviationMetric>('diameter');

  const fetchPage = useCallback((offset: number) => {
    setLoadingList(true);
    setListError(null);
    inspectionProvider
      .listHistoryPage({ limit: PAGE_SIZE, offset })
      .then((res) => {
        setLoadingList(false);
        if (!res.ok || !res.data) {
          setListError(res.errorMessage || 'Failed to load inspection history from backend.');
          setRecords([]);
          setTotalRecords(0);
          return;
        }
        setRecords(res.data.records);
        setTotalRecords(res.data.total);
        if (res.data.records.length > 0) {
          setSelectedRecordId((prev) =>
            prev && res.data!.records.some((r) => r.inspectionId === prev)
              ? prev
              : res.data!.records[0].inspectionId,
          );
        } else {
          setSelectedRecordId(null);
        }
      });
  }, []);

  useEffect(() => {
    fetchPage(pageOffset);
  }, [fetchPage, pageOffset]);

  // Hydrate full inspection details on demand when selectedRecordId changes
  useEffect(() => {
    if (!selectedRecordId) return;
    const summaryRow = records.find((r) => r.inspectionId === selectedRecordId);
    if (summaryRow?.result) {
      setDetailCache((prev) => ({
        ...prev,
        [selectedRecordId]: summaryRow.result!,
      }));
      return;
    }
    if (detailCache[selectedRecordId]) return;

    let active = true;
    setLoadingDetail(true);
    setDetailError(null);
    inspectionProvider.getInspectionDetail(selectedRecordId).then((res) => {
      if (!active) return;
      setLoadingDetail(false);
      if (res.ok && res.data) {
        setDetailCache((prev) => ({
          ...prev,
          [selectedRecordId]: res.data!,
        }));
      } else {
        setDetailError(res.errorMessage || 'Could not load inspection details.');
      }
    });

    return () => {
      active = false;
    };
  }, [selectedRecordId, records, detailCache]);

  const filteredRecords = useMemo(
    () =>
      filterHistoryRecords(records, {
        searchQuery,
        verdictFilter,
        dateFrom,
        dateTo,
      }),
    [records, searchQuery, verdictFilter, dateFrom, dateTo],
  );

  const activeSelectedId =
    selectedRecordId &&
    filteredRecords.some((r) => r.inspectionId === selectedRecordId)
      ? selectedRecordId
      : filteredRecords[0]?.inspectionId ?? null;

  const selectedDetail: InspectionResult | null = activeSelectedId
    ? detailCache[activeSelectedId] ??
      records.find((r) => r.inspectionId === activeSelectedId)?.result ??
      null
    : null;

  const chartData = useMemo(() => {
    if (!selectedDetail) return [];
    return selectedDetail.features
      .map((f) => {
        const val =
          deviationMetric === 'diameter'
            ? f.diameterDeviationMm ?? f.deviationMm
            : f.positionDeviationMm;
        return {
          name: f.markerId || f.id,
          fullName: f.name,
          deviation: val !== null && val !== undefined ? Number(val.toFixed(4)) : null,
          status: f.status,
        };
      })
      .filter((d): d is typeof d & { deviation: number } => d.deviation !== null);
  }, [selectedDetail, deviationMetric]);

  const handleLoadDemo = () => {
    const demo = createDemoHistoryRecords();
    setListError(null);
    setRecords(demo);
    setTotalRecords(demo.length);
    if (demo.length > 0) {
      setSelectedRecordId(demo[0].inspectionId);
    }
  };

  const downloadFile = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#17232D]">
              {t.history.title}
            </h1>
            <p className="mt-1 text-sm text-[#455563]">
              {t.history.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="History and Reports sections"
              className="inline-flex rounded-lg bg-[#E9EFF2] p-1"
            >
              {(
                [
                  { id: 'history', label: t.history.tabHistory },
                  { id: 'analysis', label: t.history.tabAnalysis },
                  { id: 'reports', label: t.history.tabReports },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'text-[#17232D]'
                      : 'text-[#455563] hover:text-[#17232D]'
                  }`}
                >
                  {activeTab === tab.id && (
                    <motion.span
                      layoutId={
                        effectiveReducedMotion ? undefined : 'history-tab-pill'
                      }
                      transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-[#FFFFFF] shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {listError && (
        <section
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DC5454]/40 bg-[#DC5454]/8 p-5 text-xs sm:text-sm text-[#DC5454]"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{listError}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchPage(pageOffset)}
            className="rounded-md bg-[#DC5454] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
          >
            Retry
          </button>
        </section>
      )}

      {loadingList ? (
        <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-10 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#087E8B]" />
          <p className="mt-2 text-xs text-[#647586]">Loading inspection history...</p>
        </section>
      ) : records.length === 0 && !listError ? (
        <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-8 sm:p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-[#E9EFF2] text-[#647586]">
            <FolderOpen className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-lg font-semibold text-[#17232D]">
            {t.history.emptyTitle}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-[#647586]">
            {t.history.emptyBody}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/app/inspect"
              className="rounded-md bg-[#087E8B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#066875] transition-colors"
            >
              {t.history.startFirstBtn}
            </Link>
            <button
              type="button"
              onClick={handleLoadDemo}
              className="rounded-md border border-[#DCE3E8] bg-[#F2F5F7] px-4 py-2.5 text-xs font-semibold text-[#17232D] hover:border-[#087E8B] hover:text-[#087E8B] transition-colors"
            >
              {t.history.loadDemoBtn}
            </button>
          </div>
        </section>
      ) : records.length > 0 ? (
        <AnimatePresence mode="wait">
          {activeTab === 'history' && (
            <motion.div
              key="tab-history"
              initial={effectiveReducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={effectiveReducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={
                effectiveReducedMotion ? { duration: 0 } : { duration: 0.2 }
              }
              className="space-y-6"
            >
              <section className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-5 space-y-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="relative md:col-span-5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#647586]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label={t.history.searchPlaceholder}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t.history.searchPlaceholder}
                      className="w-full rounded-md border border-[#DCE3E8] bg-[#F2F5F7] py-2 pl-9 pr-3 text-xs text-[#17232D] focus:border-[#087E8B] focus:bg-[#FFFFFF] focus:outline-none"
                    />
                  </div>

                  <div className="md:col-span-3">
                    <select
                      aria-label={t.history.allVerdicts}
                      value={verdictFilter}
                      onChange={(e) => setVerdictFilter(e.target.value)}
                      className="w-full rounded-md border border-[#DCE3E8] bg-[#F2F5F7] px-3 py-2 text-xs text-[#17232D] focus:border-[#087E8B] focus:outline-none"
                    >
                      <option value="ALL">{t.history.allVerdicts}</option>
                      <option value="PERFECT">{t.verdicts.PERFECT}</option>
                      <option value="NOT CONFIRMED">
                        {t.verdicts['NOT CONFIRMED']}
                      </option>
                      <option value="MISMATCH">{t.verdicts.MISMATCH}</option>
                      <option value="FAILED">Failed Inspections</option>
                    </select>
                  </div>

                  <div className="md:col-span-2">
                    <input
                      type="date"
                      aria-label={t.history.dateFrom}
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-md border border-[#DCE3E8] bg-[#F2F5F7] px-2.5 py-2 text-xs text-[#17232D] focus:border-[#087E8B] focus:outline-none"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <input
                      type="date"
                      aria-label={t.history.dateTo}
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-md border border-[#DCE3E8] bg-[#F2F5F7] px-2.5 py-2 text-xs text-[#17232D] focus:border-[#087E8B] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE3E8] text-[#647586]">
                        <th className="py-2.5 pr-3 font-medium">ID</th>
                        <th className="py-2.5 px-3 font-medium">
                          {t.results.partLabel}
                        </th>
                        <th className="py-2.5 px-3 font-medium">
                          {t.results.stepFileLabel}
                        </th>
                        <th className="py-2.5 px-3 font-medium">Status / Verdict</th>
                        <th className="py-2.5 pl-3 text-right font-medium" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3E8]">
                      {filteredRecords.map((rec) => {
                        const isSelected = activeSelectedId === rec.inspectionId;
                        return (
                          <tr
                            key={rec.inspectionId}
                            className={
                              isSelected ? 'bg-[#087E8B]/8' : 'hover:bg-[#F2F5F7]'
                            }
                          >
                            <td className="py-3 pr-3 font-mono tabular-nums text-[#17232D]">
                              {rec.inspectionId.slice(0, 12)}…
                              {rec.isDemoData && (
                                <span className="ml-2 text-[10px] font-semibold text-[#3985D6]">
                                  DEMO DATA
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-medium text-[#17232D]">
                              {rec.partName}
                            </td>
                            <td className="py-3 px-3 font-mono text-[#455563]">
                              {rec.stepFileName}
                            </td>
                            <td className="py-3 px-3">
                              {rec.backendStatus === 'FAILED' ? (
                                <span className="inline-flex items-center rounded border border-[#DC5454]/40 bg-[#DC5454]/10 px-2 py-0.5 text-[11px] font-semibold text-[#DC5454]">
                                  FAILED
                                </span>
                              ) : (
                                <VerdictIndicator verdict={rec.verdict} />
                              )}
                            </td>
                            <td className="py-3 pl-3 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedRecordId(rec.inspectionId)
                                }
                                className="rounded border border-[#DCE3E8] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#087E8B] hover:border-[#087E8B]"
                              >
                                {t.history.openDetailsBtn}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {totalRecords > PAGE_SIZE && (
                  <div className="flex items-center justify-between border-t border-[#DCE3E8] pt-3 text-xs text-[#647586]">
                    <span>
                      Showing {pageOffset + 1}–{Math.min(pageOffset + PAGE_SIZE, totalRecords)} of {totalRecords} inspections
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={pageOffset === 0}
                        onClick={() => setPageOffset((o) => Math.max(0, o - PAGE_SIZE))}
                        className="inline-flex items-center gap-1 rounded border border-[#DCE3E8] bg-[#FFFFFF] px-2.5 py-1 font-medium text-[#17232D] disabled:opacity-40 hover:border-[#087E8B]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={pageOffset + PAGE_SIZE >= totalRecords}
                        onClick={() => setPageOffset((o) => o + PAGE_SIZE)}
                        className="inline-flex items-center gap-1 rounded border border-[#DCE3E8] bg-[#FFFFFF] px-2.5 py-1 font-medium text-[#17232D] disabled:opacity-40 hover:border-[#087E8B]"
                      >
                        <span>Next</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {loadingDetail && (
                <div className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-8 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#087E8B]" />
                  <p className="mt-2 text-xs text-[#647586]">Loading inspection measurements and report...</p>
                </div>
              )}

              {detailError && (
                <div className="rounded-xl border border-[#DC5454]/40 bg-[#DC5454]/8 p-4 text-xs text-[#DC5454]">
                  {detailError}
                </div>
              )}

              {!loadingDetail && selectedDetail && (
                <InspectionResultsView result={selectedDetail} />
              )}
            </motion.div>
          )}

          {activeTab === 'analysis' && (
            <motion.section
              key="tab-analysis"
              initial={effectiveReducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={effectiveReducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={
                effectiveReducedMotion ? { duration: 0 } : { duration: 0.2 }
              }
              className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6"
            >
              {selectedDetail && chartData.length > 0 ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-[#17232D]">
                        {deviationMetric === 'diameter'
                          ? 'Diameter Deviation Breakdown (mm)'
                          : 'Center Position Deviation Breakdown (mm)'}
                      </h2>
                      <p className="mt-1 text-xs text-[#647586]">
                        {selectedDetail.partName} ({selectedDetail.inspectionId})
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="inline-flex rounded-md bg-[#E9EFF2] p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setDeviationMetric('diameter')}
                          className={`rounded px-2.5 py-1 font-medium ${
                            deviationMetric === 'diameter'
                              ? 'bg-white text-[#17232D] shadow-xs'
                              : 'text-[#455563]'
                          }`}
                        >
                          Diameter Dev
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeviationMetric('position')}
                          className={`rounded px-2.5 py-1 font-medium ${
                            deviationMetric === 'position'
                              ? 'bg-white text-[#17232D] shadow-xs'
                              : 'text-[#455563]'
                          }`}
                        >
                          Position Dev
                        </button>
                      </div>
                      <VerdictIndicator verdict={selectedDetail.verdict} />
                    </div>
                  </div>

                  <div className="mt-6 h-[340px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={chartData}
                        margin={{ top: 16, right: 24, left: 8, bottom: 16 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#DCE3E8" />
                        <XAxis
                          dataKey="name"
                          tick={{ fontSize: 12, fill: '#455563' }}
                        />
                        <YAxis
                          tick={{ fontSize: 12, fill: '#455563' }}
                          unit=" mm"
                        />
                        <Tooltip
                          formatter={(val: unknown) => [
                            `${val} mm`,
                            deviationMetric === 'diameter'
                              ? 'Diameter Deviation'
                              : 'Position Deviation',
                          ]}
                        />
                        <ReferenceLine y={0} stroke="#17232D" />
                        <Bar dataKey="deviation" radius={[4, 4, 0, 0]}>
                          {chartData.map((entry) => (
                            <Cell
                              key={entry.name}
                              fill={
                                entry.status === 'OK'
                                  ? '#16A36A'
                                  : entry.status === 'DETECTED'
                                    ? '#A4B83D'
                                    : '#DC5454'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ) : (
                <div className="py-10 text-center">
                  <FileBarChart2
                    className="mx-auto h-8 w-8 text-[#8495A5]"
                    aria-hidden="true"
                  />
                  <h2 className="mt-3 font-display text-base font-semibold text-[#17232D]">
                    {t.history.analysisEmptyTitle}
                  </h2>
                  <p className="mt-1 text-sm text-[#647586]">
                    {t.history.analysisEmptyBody}
                  </p>
                </div>
              )}
            </motion.section>
          )}

          {activeTab === 'reports' && (
            <motion.section
              key="tab-reports"
              initial={effectiveReducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={effectiveReducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={
                effectiveReducedMotion ? { duration: 0 } : { duration: 0.2 }
              }
              className="rounded-xl border border-[#DCE3E8] bg-[#FFFFFF] p-6 space-y-4"
            >
              {filteredRecords.map((rec) => {
                const detail = detailCache[rec.inspectionId] ?? rec.result;
                const csvArtifact = detail?.backendArtifacts?.find(
                  (a) => a.kind === 'MEASUREMENTS_CSV',
                );
                const jsonArtifact = detail?.backendArtifacts?.find(
                  (a) => a.kind === 'REPORT_JSON',
                );
                return (
                  <div
                    key={rec.inspectionId}
                    className="flex flex-col gap-4 rounded-lg border border-[#DCE3E8] bg-[#F2F5F7] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#17232D]">
                          {rec.inspectionId}
                        </span>
                        <span className="text-sm font-medium text-[#17232D]">
                          {rec.partName}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#647586] font-mono">
                        {rec.stepFileName}
                      </p>
                    </div>

                    <div className="no-print flex flex-wrap items-center gap-2">
                      {csvArtifact && (
                        <a
                          href={csvArtifact.downloadUrl}
                          download={csvArtifact.fileName}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#087E8B]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#087E8B] hover:bg-[#087E8B] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Backend CSV</span>
                        </a>
                      )}
                      {jsonArtifact && (
                        <a
                          href={jsonArtifact.downloadUrl}
                          download={jsonArtifact.fileName}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#087E8B]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#087E8B] hover:bg-[#087E8B] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Backend Report JSON</span>
                        </a>
                      )}
                      {detail && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              downloadFile(
                                buildInspectionCsvReport(detail),
                                'text/csv;charset=utf-8',
                                `${rec.inspectionId}_report.csv`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#17232D] hover:border-[#087E8B] hover:text-[#087E8B]"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.results.exportCsv}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadFile(
                                JSON.stringify(detail, null, 2),
                                'application/json;charset=utf-8',
                                `${rec.inspectionId}_report.json`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#17232D] hover:border-[#087E8B] hover:text-[#087E8B]"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.results.exportJson}</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE3E8] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#17232D] hover:border-[#087E8B] hover:text-[#087E8B]"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.results.printReport}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </motion.section>
          )}
        </AnimatePresence>
      ) : null}
    </div>
  );
};
