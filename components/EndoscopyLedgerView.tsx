import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Layers,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  Stethoscope,
  Trash2,
  User,
  Users,
  X,
  CheckCircle2,
  Clock,
  AlertCircle,
  Edit3
} from 'lucide-react';
import { EndoscopyRecord } from '../types';
import { formatProcedureDisplay } from '../constants';
import { useAuth } from '../contexts/AuthContext';
import { downloadCSV, downloadExcel } from '../services/exportService';
import { exportDoctorProcedureSummaryPDF } from '../services/pdfService';

interface EndoscopyLedgerViewProps {
  records: EndoscopyRecord[];
  loading: boolean;
  canManageRecords: boolean;
  isAdmin: boolean;
  onOpenNewReport: () => void;
  onEditRecord: (record: EndoscopyRecord) => void;
  onPrintRecord: (record: EndoscopyRecord) => void;
  onShareRecord: (record: EndoscopyRecord) => void;
  onDeleteRecord: (recordId: string) => void;
}

type GroupMode = 'chronological' | 'patient' | 'month' | 'doctor';
type ProcedureCategory = 'all' | 'upper_gi' | 'colonoscopy' | 'sigmoidoscopy' | 'bronchoscopy';
type StatusFilter = 'all' | 'with_media' | 'dispatched' | 'pending_diagnosis';
type TimeWindow = 'all' | 'this_month' | 'last_month' | 'last_90' | 'custom';

const classifyProcedure = (proc?: string): Exclude<ProcedureCategory, 'all'> | 'other' => {
  const p = (proc || '').toLowerCase();
  if (p.includes('bronch') || p.includes('lung') || p.includes('pulmon')) return 'bronchoscopy';
  if (p.includes('sigmo')) return 'sigmoidoscopy';
  if (p.includes('colon') || p.includes('recto') || p.includes('lower')) return 'colonoscopy';
  if (
    p.includes('egd') ||
    p.includes('esophag') ||
    p.includes('gastros') ||
    p.includes('duoden') ||
    p.includes('band') ||
    p.includes('endoscop') ||
    p.includes('ercp')
  ) {
    return 'upper_gi';
  }
  return 'other';
};

const getProcedureShortTag = (proc?: string): string => {
  const cat = classifyProcedure(proc);
  switch (cat) {
    case 'upper_gi':
      return 'Upper GI';
    case 'colonoscopy':
      return 'Colonoscopy';
    case 'sigmoidoscopy':
      return 'Sigmoidoscopy';
    case 'bronchoscopy':
      return 'Bronchoscopy';
    default:
      return 'Procedure';
  }
};

const extractFindingsPreview = (r: EndoscopyRecord): string => {
  if (r.diagnosis && r.diagnosis.trim()) return r.diagnosis.trim();
  const candidates = [
    r.findings,
    r.esophagusFindings,
    r.stomachFindings,
    r.vocalCordsFindings,
    r.bronchialTreeFindings,
    r.colonFindings,
    r.rectumFindings,
    r.indications
  ];
  const first = candidates.find((c) => c && c.trim().length > 0);
  return first ? first.trim() : '';
};

const getMonthKey = (dateStr?: string): string => {
  if (!dateStr || dateStr.length < 7) return 'Undated';
  return dateStr.slice(0, 7); // YYYY-MM
};

const formatMonthLabel = (monthKey: string): string => {
  if (monthKey === 'Undated') return 'Undated Entries';
  const [y, m] = monthKey.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (isNaN(d.getTime())) return monthKey;
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

export const EndoscopyLedgerView: React.FC<EndoscopyLedgerViewProps> = ({
  records,
  loading,
  canManageRecords,
  isAdmin,
  onOpenNewReport,
  onEditRecord,
  onPrintRecord,
  onShareRecord,
  onDeleteRecord
}) => {
  const { currentUser } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupMode] = useState<GroupMode>('chronological');
  const [categoryFilter, setCategoryFilter] = useState<ProcedureCategory>('all');
  const [doctorFilter, setDoctorFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [isExportingMatrixPdf, setIsExportingMatrixPdf] = useState(false);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const availableYears = useMemo(() => {
    const yrs = new Set<string>([String(new Date().getFullYear())]);
    records.forEach((r) => {
      if (r.date && r.date.length >= 4) {
        const y = r.date.slice(0, 4);
        if (/^\d{4}$/.test(y)) yrs.add(y);
      }
    });
    return Array.from(yrs).sort((a, b) => Number(b) - Number(a));
  }, [records]);

  // Map MRN -> all chronological visits for patient history tracking
  const visitsByMrn = useMemo(() => {
    const map = new Map<string, EndoscopyRecord[]>();
    records.forEach((r) => {
      const key = (r.regNo || 'UNKNOWN').trim().toUpperCase();
      const arr = map.get(key) || [];
      arr.push(r);
      map.set(key, arr);
    });
    map.forEach((arr, key) => {
      arr.sort((a, b) => {
        const dCmp = (b.date || '').localeCompare(a.date || '');
        if (dCmp !== 0) return dCmp;
        return (parseInt(b.serialNo || '0', 10) || 0) - (parseInt(a.serialNo || '0', 10) || 0);
      });
      map.set(key, arr);
    });
    return map;
  }, [records]);

  const doctorsList = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      if (r.doctor && r.doctor.trim()) set.add(r.doctor.trim());
    });
    return Array.from(set).sort();
  }, [records]);

  const duplicateSerialSet = useMemo(() => {
    const counts = new Map<string, number>();
    records.forEach((r) => {
      const s = r.serialNo?.trim().padStart(3, '0');
      if (s) counts.set(s, (counts.get(s) || 0) + 1);
    });
    const dups = new Set<string>();
    counts.forEach((cnt, s) => {
      if (cnt > 1) dups.add(s);
    });
    return dups;
  }, [records]);

  const dateBounds = useMemo(() => {
    const now = new Date();
    const toISO = (d: Date) => d.toISOString().split('T')[0];

    if (timeWindow === 'this_month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { start: toISO(start), end: toISO(end) };
    }
    if (timeWindow === 'last_month') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: toISO(start), end: toISO(end) };
    }
    if (timeWindow === 'last_90') {
      const start = new Date(now);
      start.setDate(start.getDate() - 90);
      return { start: toISO(start), end: toISO(now) };
    }
    if (timeWindow === 'custom') {
      return { start: customStartDate, end: customEndDate };
    }
    return { start: '', end: '' };
  }, [timeWindow, customStartDate, customEndDate]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return records
      .filter((r) => {
        if (q) {
          const haystack = [
            r.serialNo,
            r.regNo,
            r.name,
            r.doctor,
            r.procedure,
            r.referringPhysician,
            r.diagnosis,
            r.findings,
            r.indications,
            r.icdCodes,
            r.cptCodes,
            r.createdBy
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }

        if (categoryFilter !== 'all' && classifyProcedure(r.procedure) !== categoryFilter) {
          return false;
        }

        if (doctorFilter !== 'all' && r.doctor !== doctorFilter) {
          return false;
        }

        if (statusFilter === 'with_media' && !(r.images && r.images.length > 0)) {
          return false;
        }
        if (statusFilter === 'dispatched' && !(r.dispatchHistory && r.dispatchHistory.length > 0)) {
          return false;
        }
        if (statusFilter === 'pending_diagnosis' && r.diagnosis && r.diagnosis.trim().length > 0) {
          return false;
        }

        if (yearFilter !== 'all' && (!r.date || !r.date.startsWith(yearFilter))) {
          return false;
        }

        if (dateBounds.start && (!r.date || r.date < dateBounds.start)) return false;
        if (dateBounds.end && (!r.date || r.date > dateBounds.end)) return false;

        return true;
      })
      .sort((a, b) => {
        const dateCmp = (b.date || '').localeCompare(a.date || '');
        if (dateCmp !== 0) return dateCmp;
        const sA = parseInt(a.serialNo || '0', 10) || 0;
        const sB = parseInt(b.serialNo || '0', 10) || 0;
        return sB - sA;
      });
  }, [records, searchQuery, categoryFilter, doctorFilter, statusFilter, yearFilter, dateBounds]);

  // Ledger summary metrics computed strictly from live filteredRecords
  const ledgerMetrics = useMemo(() => {
    const uniqueMrns = new Set<string>();
    const mrnCounts = new Map<string, number>();
    let withMedia = 0;
    let withDiagnosis = 0;
    let dispatched = 0;

    filteredRecords.forEach((r) => {
      const mrn = (r.regNo || '').trim().toUpperCase();
      if (mrn) {
        uniqueMrns.add(mrn);
        mrnCounts.set(mrn, (mrnCounts.get(mrn) || 0) + 1);
      }
      if (r.images && r.images.length > 0) withMedia++;
      if (r.diagnosis && r.diagnosis.trim().length > 0) withDiagnosis++;
      if (r.dispatchHistory && r.dispatchHistory.length > 0) dispatched++;
    });

    let repeatPatients = 0;
    mrnCounts.forEach((cnt) => {
      if (cnt > 1) repeatPatients++;
    });

    const completionRate =
      filteredRecords.length > 0 ? Math.round((withDiagnosis / filteredRecords.length) * 100) : 0;

    return {
      totalEntries: filteredRecords.length,
      uniquePatients: uniqueMrns.size,
      repeatPatients,
      withMedia,
      withDiagnosis,
      completionRate,
      dispatched
    };
  }, [filteredRecords]);

  // Group records according to selected groupMode
  const groupedSections = useMemo(() => {
    if (groupMode === 'chronological') {
      return [
        {
          key: 'all',
          title: 'Chronological Procedure Register',
          subtitle: 'Sequential clinical ledger ordered by date and serial number',
          items: filteredRecords
        }
      ];
    }

    const groups = new Map<string, { title: string; subtitle: string; items: EndoscopyRecord[] }>();

    filteredRecords.forEach((r) => {
      let key = '';
      let title = '';
      let subtitle = '';

      if (groupMode === 'patient') {
        const mrn = (r.regNo || 'UNSPECIFIED').trim().toUpperCase();
        key = `patient_${mrn}`;
        title = r.name || 'Unnamed Patient';
        subtitle = `MRN ${mrn}${r.age || r.gender ? ` • ${[r.age ? `${r.age}y` : '', r.gender].filter(Boolean).join(' / ')}` : ''}`;
      } else if (groupMode === 'month') {
        const mKey = getMonthKey(r.date);
        key = `month_${mKey}`;
        title = formatMonthLabel(mKey);
        subtitle = mKey;
      } else if (groupMode === 'doctor') {
        const doc = (r.doctor || 'Unassigned Physician').trim();
        key = `doc_${doc}`;
        title = doc;
        subtitle = 'Attending Endoscopist Ledger';
      }

      const existing = groups.get(key);
      if (existing) {
        existing.items.push(r);
      } else {
        groups.set(key, { title, subtitle, items: [r] });
      }
    });

    const result = Array.from(groups.entries()).map(([key, g]) => ({ key, ...g }));
    if (groupMode === 'month') {
      result.sort((a, b) => b.subtitle.localeCompare(a.subtitle));
    } else if (groupMode === 'patient' || groupMode === 'doctor') {
      result.sort((a, b) => b.items.length - a.items.length);
    }
    return result;
  }, [filteredRecords, groupMode]);

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedRecordId) || null,
    [records, selectedRecordId]
  );

  const selectedPatientTimeline = useMemo(() => {
    if (!selectedRecord?.regNo) return [];
    return visitsByMrn.get(selectedRecord.regNo.trim().toUpperCase()) || [];
  }, [selectedRecord, visitsByMrn]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    categoryFilter !== 'all' ||
    doctorFilter !== 'all' ||
    statusFilter !== 'all' ||
    yearFilter !== 'all' ||
    timeWindow !== 'all';

  const resetAllFilters = () => {
    setSearchQuery('');
    setCategoryFilter('all');
    setDoctorFilter('all');
    setStatusFilter('all');
    setYearFilter('all');
    setTimeWindow('all');
    setCustomStartDate('');
    setCustomEndDate('');
  };

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportLedger = (format: 'csv' | 'excel') => {
    const headers = [
      'Ledger S.No',
      'Date',
      'Time',
      'MRN / Reg No',
      'Patient Name',
      'Age',
      'Gender',
      'Procedure',
      'Endoscopist',
      'Referring Physician',
      'Indications',
      'Diagnosis / Impression',
      'ICD Codes',
      'CPT Codes',
      'Media Count',
      'Dispatch Count',
      'Logged By'
    ];
    const rows = filteredRecords.map((r) => [
      r.serialNo || '',
      r.date || '',
      r.time || '',
      r.regNo || '',
      r.name || '',
      r.age || '',
      r.gender || '',
      formatProcedureDisplay(r.procedure),
      r.doctor || '',
      r.referringPhysician || '',
      r.indications || '',
      r.diagnosis || extractFindingsPreview(r) || '',
      r.icdCodes || '',
      r.cptCodes || '',
      r.images?.length || 0,
      r.dispatchHistory?.length || 0,
      r.createdBy || 'Staff'
    ]);

    if (format === 'csv') {
      downloadCSV('endoscopy_clinical_ledger', headers, rows);
    } else {
      downloadExcel('endoscopy_clinical_ledger', headers, rows);
    }
  };

  const handleExportDoctorProcedurePDF = async () => {
    if (filteredRecords.length === 0 || isExportingMatrixPdf) return;
    setIsExportingMatrixPdf(true);
    try {
      const periodLabel =
        yearFilter !== 'all'
          ? `Year ${yearFilter}`
          : timeWindow === 'this_month'
            ? 'This Month'
            : timeWindow === 'last_month'
              ? 'Last Month'
              : timeWindow === 'last_90'
                ? 'Last 90 Days'
                : timeWindow === 'custom' && (customStartDate || customEndDate)
                  ? `${customStartDate || 'Start'} to ${customEndDate || 'Present'}`
                  : 'All Recorded Years';

      await exportDoctorProcedureSummaryPDF(filteredRecords, {
        generatedBy: currentUser?.displayName || currentUser?.email || 'Endoscopy Staff',
        periodLabel,
        filtersLabel: categoryFilter !== 'all' ? `Category: ${categoryFilter.toUpperCase()}` : 'All Categories'
      });
    } finally {
      setIsExportingMatrixPdf(false);
    }
  };

  // Build anatomical sections dynamically for selected record
  const structuredAnatomicalSections = useMemo(() => {
    if (!selectedRecord) return [];
    const candidatePairs: { label: string; value?: string }[] = [
      { label: 'Vocal Cords & Larynx', value: selectedRecord.vocalCordsFindings },
      { label: 'Trachea & Carina', value: selectedRecord.tracheaFindings },
      { label: 'Bronchial Tree', value: selectedRecord.bronchialTreeFindings },
      { label: 'BAL & Biopsy Findings', value: selectedRecord.balBiopsyFindings },
      { label: 'Esophagus', value: selectedRecord.esophagusFindings },
      { label: 'Stomach', value: selectedRecord.stomachFindings },
      { label: 'Antrum', value: selectedRecord.antrumFindings },
      { label: 'Duodenum / Bulb', value: selectedRecord.duodenumFindings || selectedRecord.duodenumBulbFindings },
      { label: 'Duodenum 2nd Part', value: selectedRecord.duodenum2ndPartFindings },
      { label: 'Rectum', value: selectedRecord.rectumFindings },
      { label: 'Sigmoid Colon', value: selectedRecord.sigmoidColonFindings },
      { label: 'Descending Colon', value: selectedRecord.descendingColonFindings },
      { label: 'Transverse Colon', value: selectedRecord.transverseColonFindings },
      { label: 'Ascending Colon', value: selectedRecord.ascendingColonFindings },
      { label: 'Caecum', value: selectedRecord.caecumFindings },
      { label: 'Colon Summary', value: selectedRecord.colonFindings },
      { label: 'General Findings', value: selectedRecord.findings }
    ];
    return candidatePairs.filter((s) => s.value && s.value.trim().length > 0);
  }, [selectedRecord]);

  return (
    <div className="space-y-4">
      {/* 1. Header & 4-Column Executive Ledger Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
              <BookOpen className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Endoscopy Clinical Ledger
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Chronological procedure register, patient visit ledger & structured report archive
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportDoctorProcedurePDF}
              disabled={filteredRecords.length === 0 || isExportingMatrixPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
              title="Download Doctor vs Procedure Count summary PDF (no patient history)"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>{isExportingMatrixPdf ? 'Generating...' : 'Dr vs Procedure PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportLedger('csv')}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportLedger('excel')}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Excel</span>
            </button>
            {canManageRecords && (
              <button
                type="button"
                onClick={onOpenNewReport}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>New Procedure Entry</span>
              </button>
            )}
          </div>
        </div>

        {/* Hairline 4-Column Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 bg-slate-50/40 dark:bg-slate-900/50">
          <div className="px-5 py-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Ledger Entries
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                {ledgerMetrics.totalEntries}
              </span>
              <span className="text-[11px] font-semibold text-slate-500 font-mono tabular-nums">
                of {records.length} total
              </span>
            </div>
          </div>

          <div className="px-5 py-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Unique Patients (MRNs)
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                {ledgerMetrics.uniquePatients}
              </span>
              <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 font-mono tabular-nums">
                {ledgerMetrics.repeatPatients} repeat visit{ledgerMetrics.repeatPatients === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <div className="px-5 py-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Clinical Completeness
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                {ledgerMetrics.completionRate}%
              </span>
              <span className="text-[11px] font-semibold text-slate-500 font-mono tabular-nums">
                {ledgerMetrics.withMedia} w/ media
              </span>
            </div>
          </div>

          <div className="px-5 py-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Dispatched Reports
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                {ledgerMetrics.dispatched}
              </span>
              <span className="text-[11px] font-semibold text-slate-500 font-mono tabular-nums">
                {Math.max(0, ledgerMetrics.totalEntries - ledgerMetrics.dispatched)} unshared
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Filter, Search & Ledger Grouping Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-2xs">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ledger by S.No, MRN, patient, physician, diagnosis, or ICD/CPT..."
              className="w-full pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:border-red-500 focus:bg-white transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Grouping Mode Segmented Switcher */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
            {(
              [
                { id: 'chronological', label: 'Chronological', icon: Layers },
                { id: 'patient', label: 'By Patient (MRN)', icon: Users },
                { id: 'month', label: 'By Month', icon: Calendar },
                { id: 'doctor', label: 'By Physician', icon: Stethoscope }
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const isActive = groupMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setGroupMode(mode.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 shadow-2xs border border-slate-200/80 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Secondary Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            <Filter className="w-3.5 h-3.5" />
            <span>Filters:</span>
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as ProcedureCategory)}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="all">All Procedure Categories</option>
            <option value="upper_gi">Upper GI (EGD / Banding / ERCP)</option>
            <option value="colonoscopy">Colonoscopy</option>
            <option value="sigmoidoscopy">Flexible Sigmoidoscopy</option>
            <option value="bronchoscopy">Flexible Bronchoscopy</option>
          </select>

          <select
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="all">All Endoscopists ({doctorsList.length})</option>
            {doctorsList.map((doc) => (
              <option key={doc} value={doc}>
                {doc}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="with_media">With Captured Media</option>
            <option value="dispatched">Dispatched (WhatsApp / Email)</option>
            <option value="pending_diagnosis">Missing Diagnosis</option>
          </select>

          <select
            value={yearFilter}
            onChange={(e) => {
              setYearFilter(e.target.value);
              if (e.target.value !== 'all') setTimeWindow('all');
            }}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="all">All Years</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                Year {yr}
              </option>
            ))}
          </select>

          <select
            value={timeWindow}
            onChange={(e) => {
              setTimeWindow(e.target.value as TimeWindow);
              if (e.target.value !== 'all') setYearFilter('all');
            }}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="all">All Time</option>
            <option value="this_month">This Month</option>
            <option value="last_month">Last Month</option>
            <option value="last_90">Last 90 Days</option>
            <option value="custom">Custom Date Range</option>
          </select>

          {timeWindow === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
              />
              <span className="text-slate-400 text-xs">to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
              />
            </div>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      </div>

      {/* 3. Master-Detail Clinical Ledger Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT: Running Clinical Ledger Table(s) */}
        <div
          className={`${
            selectedRecord ? 'xl:col-span-7' : 'xl:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xs transition-all`}
        >
          {loading ? (
            <div className="p-12 text-center text-xs font-semibold text-slate-400">
              Loading Clinical Procedure Ledger...
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                No ledger entries match the current filters
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                >
                  Clear all filters
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {groupedSections.map((group) => {
                const isCollapsed = !!collapsedGroups[group.key];
                const showGroupHeader = groupMode !== 'chronological';

                return (
                  <div key={group.key}>
                    {showGroupHeader && (
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapse(group.key)}
                        className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100/80 dark:hover:bg-slate-800 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <span className="text-xs font-black text-slate-900 dark:text-slate-100 uppercase tracking-tight">
                              {group.title}
                            </span>
                            <span className="ml-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {group.subtitle}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <span className="font-bold">
                            {group.items.length} {group.items.length === 1 ? 'entry' : 'entries'}
                          </span>
                        </div>
                      </button>
                    )}

                    {!isCollapsed && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                              <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">S.No</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Patient & MRN</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Procedure & Physician</th>
                              {!selectedRecord && (
                                <th className="py-2.5 px-3 whitespace-nowrap">Impression / Findings</th>
                              )}
                              <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                              <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                            {group.items.map((rec) => {
                              const isSelected = selectedRecord?.id === rec.id;
                              const mrnKey = (rec.regNo || '').trim().toUpperCase();
                              const patientVisits = mrnKey ? visitsByMrn.get(mrnKey)?.length || 1 : 1;
                              const mediaCount = rec.images?.length || 0;
                              const dispatchCount = rec.dispatchHistory?.length || 0;
                              const previewText = extractFindingsPreview(rec);
                              const paddedSerial = rec.serialNo?.trim().padStart(3, '0') || '';
                              const isDupSerial = paddedSerial ? duplicateSerialSet.has(paddedSerial) : false;

                              return (
                                <tr
                                  key={rec.id}
                                  onClick={() => setSelectedRecordId(isSelected ? null : rec.id)}
                                  className={`cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-red-50/70 dark:bg-red-950/20'
                                      : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                                  }`}
                                >
                                  {/* S.No */}
                                  <td className="py-3 pl-4 pr-3 align-top whitespace-nowrap">
                                    <div className="font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200">
                                      #{rec.serialNo || '—'}
                                    </div>
                                    {isDupSerial && (
                                      <div className="text-[9px] font-bold text-amber-600 uppercase">
                                        Dup S.No
                                      </div>
                                    )}
                                  </td>

                                  {/* Date & Time */}
                                  <td className="py-3 px-3 align-top whitespace-nowrap font-mono tabular-nums">
                                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                                      {rec.date || '—'}
                                    </div>
                                    {rec.time && (
                                      <div className="text-[10px] text-slate-400">{rec.time}</div>
                                    )}
                                  </td>

                                  {/* Patient & MRN */}
                                  <td className="py-3 px-3 align-top min-w-[170px]">
                                    <div className="font-bold text-slate-900 dark:text-slate-100 uppercase leading-snug">
                                      {rec.name || 'Unnamed'}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-500">
                                      <span>MRN {rec.regNo || '—'}</span>
                                      {rec.age || rec.gender ? (
                                        <span>
                                          • {[rec.age ? `${rec.age}y` : '', rec.gender].filter(Boolean).join('/')}
                                        </span>
                                      ) : null}
                                      {patientVisits > 1 && (
                                        <span className="text-teal-700 dark:text-teal-400 font-bold">
                                          • {patientVisits} visits
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* Procedure & Physician */}
                                  <td className="py-3 px-3 align-top min-w-[180px]">
                                    <div className="font-bold text-slate-800 dark:text-slate-200 leading-snug">
                                      {formatProcedureDisplay(rec.procedure)}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                                      <span className="font-semibold text-slate-600 dark:text-slate-400">
                                        {rec.doctor || 'Unassigned'}
                                      </span>
                                      <span>•</span>
                                      <span className="uppercase tracking-wide text-[9px] font-bold text-slate-400">
                                        {getProcedureShortTag(rec.procedure)}
                                      </span>
                                    </div>
                                  </td>

                                  {/* Findings / Diagnosis */}
                                  {!selectedRecord && (
                                    <td className="py-3 px-3 align-top max-w-[260px]">
                                      {previewText ? (
                                        <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                                          {previewText}
                                        </p>
                                      ) : (
                                        <span className="text-[10px] italic text-slate-400">
                                          Pending diagnosis entry
                                        </span>
                                      )}
                                    </td>
                                  )}

                                  {/* Status */}
                                  <td className="py-3 px-3 align-top whitespace-nowrap">
                                    <div className="flex flex-col gap-1 text-[10px] font-mono tabular-nums">
                                      <div className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                                        <Camera className={`w-3 h-3 ${mediaCount > 0 ? 'text-teal-600' : 'text-slate-300'}`} />
                                        <span>{mediaCount} img{mediaCount === 1 ? '' : 's'}</span>
                                      </div>
                                      <div className="inline-flex items-center gap-1">
                                        {dispatchCount > 0 ? (
                                          <>
                                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                              Sent ({dispatchCount})
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            <Clock className="w-3 h-3 text-slate-300" />
                                            <span className="text-slate-400">Not shared</span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </td>

                                  {/* Actions */}
                                  <td
                                    className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedRecordId(isSelected ? null : rec.id)}
                                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                          isSelected
                                            ? 'bg-red-600 text-white'
                                            : 'text-slate-400 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                                        }`}
                                        title="Inspect in Ledger Drawer"
                                      >
                                        <FileText className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onPrintRecord(rec)}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition-colors cursor-pointer"
                                        title="Print / Download PDF"
                                      >
                                        <Printer className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onShareRecord(rec)}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer"
                                        title="Share Report"
                                      >
                                        <Share2 className="w-3.5 h-3.5" />
                                      </button>
                                      {canManageRecords && (
                                        <button
                                          type="button"
                                          onClick={() => onEditRecord(rec)}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors cursor-pointer"
                                          title="Edit in Report Studio"
                                        >
                                          <Edit3 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => onDeleteRecord(rec.id)}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                                          title="Delete Entry"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT: Clinical Ledger Inspector & Patient Timeline Drawer */}
        {selectedRecord && (
          <aside className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm xl:sticky xl:top-4">
            {/* Inspector Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/40">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums font-bold uppercase text-slate-500">
                  <span>Ledger Entry #{selectedRecord.serialNo || '—'}</span>
                  <span>•</span>
                  <span>MRN {selectedRecord.regNo || '—'}</span>
                </div>
                <h3 className="mt-1 text-base font-black text-slate-900 dark:text-slate-100 uppercase tracking-tight truncate">
                  {selectedRecord.name}
                </h3>
                <div className="mt-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {formatProcedureDisplay(selectedRecord.procedure)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecordId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                title="Close Inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Inspector Body */}
            <div className="p-5 space-y-5 max-h-[72vh] overflow-y-auto">
              {/* Quick Metadata Grid */}
              <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Procedure Date & Time
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">
                    {selectedRecord.date || '—'} {selectedRecord.time ? `at ${selectedRecord.time}` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Demographics
                  </div>
                  <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">
                    {[
                      selectedRecord.age ? `${selectedRecord.age} Years` : '',
                      selectedRecord.gender || ''
                    ]
                      .filter(Boolean)
                      .join(' • ') || 'Not specified'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Attending Endoscopist
                  </div>
                  <div className="mt-0.5 font-bold text-slate-800 dark:text-slate-200">
                    {selectedRecord.doctor || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Referring Physician
                  </div>
                  <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">
                    {selectedRecord.referringPhysician || 'Self / Outpatient'}
                  </div>
                </div>
              </div>

              {/* Longitudinal Patient Procedure Timeline (if multiple visits exist for this MRN) */}
              {selectedPatientTimeline.length > 1 && (
                <div className="pb-4 border-b border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                      <History className="w-3.5 h-3.5" />
                      <span>Patient Procedure History ({selectedPatientTimeline.length} visits)</span>
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {selectedPatientTimeline.map((visit) => {
                      const isCurrent = visit.id === selectedRecord.id;
                      return (
                        <button
                          key={visit.id}
                          type="button"
                          onClick={() => setSelectedRecordId(visit.id)}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-red-50/70 dark:bg-red-950/25 font-bold text-red-700 dark:text-red-300'
                              : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-mono tabular-nums text-[11px] mr-2">
                              {visit.date}
                            </span>
                            <span className="truncate">{formatProcedureDisplay(visit.procedure)}</span>
                          </div>
                          <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                            #{visit.serialNo || '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Indications & Sedation */}
              {(selectedRecord.indications || selectedRecord.medications || selectedRecord.instruments) && (
                <div className="space-y-2 pb-4 border-b border-slate-100 dark:border-slate-800 text-xs">
                  {selectedRecord.indications && (
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Indications:
                      </span>
                      <p className="mt-0.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                        {selectedRecord.indications}
                      </p>
                    </div>
                  )}
                  {selectedRecord.medications && (
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Medications / Sedation:
                      </span>
                      <p className="mt-0.5 text-slate-700 dark:text-slate-300">
                        {selectedRecord.medications}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Anatomical Findings */}
              <div className="space-y-2.5 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Recorded Anatomical Findings
                </div>
                {structuredAnatomicalSections.length > 0 ? (
                  <div className="space-y-2">
                    {structuredAnatomicalSections.map((sec) => (
                      <div key={sec.label} className="text-xs">
                        <div className="font-bold text-slate-800 dark:text-slate-200 text-[11px]">
                          {sec.label}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                          {sec.value}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 text-xs text-slate-400 italic">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>No detailed findings logged yet.</span>
                  </div>
                )}
              </div>

              {/* Diagnosis, Recommendations & Coding */}
              <div className="space-y-2.5 pb-4 border-b border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Diagnosis / Impression
                  </div>
                  <p className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-pre-line">
                    {selectedRecord.diagnosis || 'Pending final diagnosis'}
                  </p>
                </div>
                {selectedRecord.recommendations && (
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Recommendations
                    </div>
                    <p className="mt-0.5 text-slate-700 dark:text-slate-300 whitespace-pre-line">
                      {selectedRecord.recommendations}
                    </p>
                  </div>
                )}
                {(selectedRecord.icdCodes || selectedRecord.cptCodes) && (
                  <div className="flex flex-wrap gap-4 pt-1 font-mono text-[11px]">
                    {selectedRecord.icdCodes && (
                      <div>
                        <span className="text-slate-400 uppercase mr-1">ICD:</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {selectedRecord.icdCodes}
                        </span>
                      </div>
                    )}
                    {selectedRecord.cptCodes && (
                      <div>
                        <span className="text-slate-400 uppercase mr-1">CPT:</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {selectedRecord.cptCodes}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Attached Images */}
              {selectedRecord.images && selectedRecord.images.length > 0 && (
                <div className="space-y-2 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Captured Media ({selectedRecord.images.length})
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {selectedRecord.images.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => setLightboxImage({ url: img.url, title: img.title })}
                        className="group relative aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 cursor-pointer bg-slate-100"
                      >
                        <img
                          src={img.url}
                          alt={img.title || 'Endoscopy capture'}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                        {img.title && (
                          <span className="absolute inset-x-0 bottom-0 bg-slate-950/75 text-white text-[9px] font-semibold px-1.5 py-0.5 truncate">
                            {img.title}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Dispatch & Audit Trail */}
              <div className="space-y-2 text-xs">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Audit & Dispatch Ledger
                </div>
                <div className="text-[11px] text-slate-500 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1">
                    <User className="w-3 h-3" />
                    Logged by {selectedRecord.createdBy || 'Staff'}
                  </span>
                  {selectedRecord.createdAt && (
                    <span className="font-mono tabular-nums">
                      {new Date(selectedRecord.createdAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
                {selectedRecord.dispatchHistory && selectedRecord.dispatchHistory.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    {selectedRecord.dispatchHistory.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between text-[11px] py-1 border-t border-slate-100 dark:border-slate-800"
                      >
                        <span className="font-semibold text-slate-700 dark:text-slate-300 uppercase">
                          {d.channel} → {d.recipient}
                        </span>
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 uppercase text-[10px] font-bold">
                          {d.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400">
                    No WhatsApp or Email dispatches logged yet.
                  </div>
                )}
              </div>
            </div>

            {/* Inspector Footer Actions */}
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPrintRecord(selectedRecord)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => onShareRecord(selectedRecord)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </button>
              </div>
              {canManageRecords && (
                <button
                  type="button"
                  onClick={() => onEditRecord(selectedRecord)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit in Studio</span>
                </button>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Simple Lightbox for Captured Media */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-3xl w-full bg-white dark:bg-slate-900 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {lightboxImage.title || 'Endoscopy Image Preview'}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[75vh]">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title || 'Endoscopy preview'}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EndoscopyLedgerView;
