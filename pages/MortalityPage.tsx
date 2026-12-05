import React, { useState, useMemo, useEffect, useRef } from 'react';
// @ts-ignore
import { collection, onSnapshot, setDoc, doc, deleteDoc, query, where } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { Patient, PatientStatus, PatientCategory, CodeStatus, ClinicalUnit } from '../types';
import { exportPatientsPDF } from '../services/pdfService';
import { downloadCSV } from '../services/exportService';
import { useAuth } from '../contexts/AuthContext';
import { useUnit } from '../contexts/UnitContext';
import { offlineService } from '../services/offlineService';
import { useSearch } from '../contexts/SearchContext';
import { useToast } from '../contexts/ToastContext';
import { useLoading } from '../contexts/LoadingContext';
import { activityService } from '../services/activityService';
import { haptic } from '../services/hapticService';
import { CONSULTANTS, CATEGORIES, LOCATIONS, CODE_STATUSES, UNIT_DETAILS } from '../constants';
import Modal from '../components/Modal';
import ConfirmModal from '../components/ConfirmModal';
import ExportModal from '../components/ExportModal';
import { ActiveFiltersBar } from '../components/ActiveFiltersBar';
import { TableSkeleton, ButtonSpinner, DynamicRoundedLoader } from '../components/LoadingSpinner';
import { BiometricVerificationModal } from '../components/BiometricVerificationModal';

const InputWrapper = ({ label, field, children }: { label: string, field: string, children?: React.ReactNode }) => (
  <div className="space-y-1">
    <label htmlFor={`mortality-field-${field}`} className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">{label}</label>
    {children}
  </div>
);

interface MortalityFormProps {
  editingPatient: Patient | null;
  autoSerialNo: string;
  onSave: (patientData: Patient) => Promise<void>;
  isSaving: boolean;
  activeUnit: ClinicalUnit;
}

const MortalityForm = React.memo(({ editingPatient, autoSerialNo, onSave, isSaving, activeUnit }: MortalityFormProps) => {
  const { currentUser } = useAuth();
  const STORAGE_KEY = editingPatient 
    ? `hdu_draft_mortality_${activeUnit}_edit_${editingPatient.id}`
    : `hdu_draft_mortality_${activeUnit}`;

  const getDraftValue = (field: string, defaultValue: any) => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed[field] !== undefined) {
          return parsed[field];
        }
      }
    } catch (e) {
      console.error(e);
    }
    return defaultValue;
  };

  const [hasRestoredDraft, setHasRestoredDraft] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return !!(parsed.name || parsed.regNo || parsed.gender || parsed.category || parsed.location || parsed.codeStatus || parsed.consultant);
      }
    } catch {
      // ignore
    }
    return false;
  });

  const [formName, setFormName] = useState(() => getDraftValue('name', editingPatient?.name || ''));
  const [formRegNo, setFormRegNo] = useState(() => getDraftValue('regNo', editingPatient?.regNo || ''));
  const [formGender, setFormGender] = useState(() => getDraftValue('gender', editingPatient?.gender || ''));
  const [formCategory, setFormCategory] = useState(() => getDraftValue('category', editingPatient?.category || ''));
  const [formLocation, setFormLocation] = useState(() => getDraftValue('location', editingPatient?.location || ''));
  const [formCodeStatus, setFormCodeStatus] = useState(() => getDraftValue('codeStatus', editingPatient?.codeStatus || ''));
  const [formConsultant, setFormConsultant] = useState(() => getDraftValue('consultant', editingPatient?.consultant || ''));
  const [formInDate, setFormInDate] = useState(() => getDraftValue('admissionDate', editingPatient?.admissionDate || new Date().toISOString().split('T')[0]));
  const [formExpiryDate, setFormExpiryDate] = useState(() => getDraftValue('dischargeDate', editingPatient?.dischargeDate || new Date().toISOString().split('T')[0]));

  const [isDraftSaving, setIsDraftSaving] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  const los = useMemo(() => {
    if (!formInDate || !formExpiryDate) return 0;
    const start = new Date(formInDate);
    const end = new Date(formExpiryDate);
    start.setHours(0, 0, 0, 0);
    end.setHours(0, 0, 0, 0);
    const diff = end.getTime() - start.getTime();
    return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
  }, [formInDate, formExpiryDate]);

  const isFormValid = useMemo(() => {
    return formName.trim() && formRegNo.trim() && formGender && formCategory && formLocation && formCodeStatus && formConsultant && formInDate && formExpiryDate;
  }, [formName, formRegNo, formGender, formCategory, formLocation, formCodeStatus, formConsultant, formInDate, formExpiryDate]);

  // Debounced Auto-save to LocalStorage
  useEffect(() => {
    const isChanged = 
      formName !== (editingPatient?.name || '') ||
      formRegNo !== (editingPatient?.regNo || '') ||
      formGender !== (editingPatient?.gender || '') ||
      formCategory !== (editingPatient?.category || '') ||
      formLocation !== (editingPatient?.location || '') ||
      formCodeStatus !== (editingPatient?.codeStatus || '') ||
      formConsultant !== (editingPatient?.consultant || '') ||
      formInDate !== (editingPatient?.admissionDate || new Date().toISOString().split('T')[0]) ||
      formExpiryDate !== (editingPatient?.dischargeDate || new Date().toISOString().split('T')[0]);

    if (!isChanged && !editingPatient) {
      return;
    }

    setIsDraftSaving(true);
    const timer = setTimeout(() => {
      try {
        const draftData = {
          name: formName,
          regNo: formRegNo,
          gender: formGender,
          category: formCategory,
          location: formLocation,
          codeStatus: formCodeStatus,
          consultant: formConsultant,
          admissionDate: formInDate,
          dischargeDate: formExpiryDate,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(draftData));
        setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      } catch (e) {
        console.error('Failed to auto-save draft:', e);
      } finally {
        setIsDraftSaving(false);
      }
    }, 1000); // 1s debounce

    return () => clearTimeout(timer);
  }, [formName, formRegNo, formGender, formCategory, formLocation, formCodeStatus, formConsultant, formInDate, formExpiryDate, STORAGE_KEY, editingPatient]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid || isSaving) {
      haptic.warning();
      return;
    }
    haptic.save();

    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      console.error(err);
    }

    onSave({
      id: editingPatient?.id || '',
      unit: activeUnit,
      serialNo: editingPatient?.serialNo || autoSerialNo,
      regNo: formRegNo.trim().toUpperCase(),
      name: formName.trim().toUpperCase(),
      gender: formGender,
      admissionDate: formInDate,
      dischargeDate: formExpiryDate,
      category: formCategory as PatientCategory,
      location: formLocation,
      codeStatus: formCodeStatus as CodeStatus,
      consultant: formConsultant,
      status: PatientStatus.DECEASED,
      lengthOfStay: los,
      createdBy: editingPatient?.createdBy || currentUser?.displayName || currentUser?.email || 'Staff',
      createdAt: editingPatient?.createdAt || new Date().toISOString()
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {hasRestoredDraft && (
        <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-amber-500 animate-pulse"></span>
            <p className="text-[10px] font-bold text-amber-500 uppercase tracking-wider">Unsaved draft auto-restored</p>
          </div>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem(STORAGE_KEY);
                setHasRestoredDraft(false);
                setFormName(editingPatient?.name || '');
                setFormRegNo(editingPatient?.regNo || '');
                setFormGender(editingPatient?.gender || '');
                setFormCategory(editingPatient?.category || '');
                setFormLocation(editingPatient?.location || '');
                setFormCodeStatus(editingPatient?.codeStatus || '');
                setFormConsultant(editingPatient?.consultant || '');
                setFormInDate(editingPatient?.admissionDate || new Date().toISOString().split('T')[0]);
                setFormExpiryDate(editingPatient?.dischargeDate || new Date().toISOString().split('T')[0]);
                setLastSavedTime(null);
              } catch (e) {
                console.error(e);
              }
            }}
            className="text-[9px] font-black text-amber-500 hover:text-amber-600 underline uppercase tracking-wider cursor-pointer"
          >
            Discard Draft
          </button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <InputWrapper label="Serial No (Internal)" field="serial">
          <input 
            id="mortality-field-serial"
            value={editingPatient ? editingPatient.serialNo : autoSerialNo} 
            readOnly 
            className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-[10px] font-bold text-slate-400 cursor-not-allowed" 
          />
        </InputWrapper>
        <InputWrapper label="Reg No *" field="regNo">
          <input 
            id="mortality-field-regNo"
            value={formRegNo} 
            onChange={(e) => setFormRegNo(e.target.value.toUpperCase())} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold uppercase outline-none focus:ring-1 focus:ring-red-200" 
            placeholder="E-XXXX" 
            required 
          />
        </InputWrapper>
      </div>
      <InputWrapper label="Patient Full Name *" field="name">
        <input 
          id="mortality-field-name"
          value={formName} 
          onChange={(e) => setFormName(e.target.value.toUpperCase())} 
          className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold uppercase outline-none focus:ring-1 focus:ring-red-200" 
          placeholder="LEGAL IDENTITY" 
          required 
        />
      </InputWrapper>
      <div className="grid grid-cols-2 gap-4">
        <InputWrapper label="Gender *" field="gender">
          <select 
            id="mortality-field-gender"
            value={formGender} 
            onChange={(e) => setFormGender(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200" 
            required
          >
            <option value="">Select</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
          </select>
        </InputWrapper>
        <InputWrapper label="Category *" field="category">
          <select 
            id="mortality-field-category"
            value={formCategory} 
            onChange={(e) => setFormCategory(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200" 
            required
          >
            <option value="">Select</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </InputWrapper>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <InputWrapper label="Location *" field="location">
          <select 
            id="mortality-field-location"
            value={formLocation} 
            onChange={(e) => setFormLocation(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200" 
            required
          >
            <option value="">Select</option>
            {LOCATIONS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </InputWrapper>
        <InputWrapper label="Code Status *" field="code">
          <select 
            id="mortality-field-code"
            value={formCodeStatus} 
            onChange={(e) => setFormCodeStatus(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200" 
            required
          >
            <option value="">Select</option>
            {CODE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </InputWrapper>
      </div>
      <InputWrapper label="Consultant *" field="consultant">
        <select 
          id="mortality-field-consultant"
          value={formConsultant} 
          onChange={(e) => setFormConsultant(e.target.value)} 
          className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200" 
          required
        >
          <option value="">Select Specialist</option>
          {CONSULTANTS.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </InputWrapper>
      <div className="grid grid-cols-2 gap-4 p-3 bg-slate-50 rounded-xl border border-slate-100">
        <InputWrapper label="Admission Date *" field="in">
          <input 
            id="mortality-field-in"
            type="date" 
            value={formInDate} 
            onChange={(e) => setFormInDate(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none bg-white focus:ring-1 focus:ring-red-200" 
            required 
          />
        </InputWrapper>
        <InputWrapper label="Date of Expiry *" field="out">
          <input 
            id="mortality-field-out"
            type="date" 
            value={formExpiryDate} 
            onChange={(e) => setFormExpiryDate(e.target.value)} 
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-[10px] font-bold outline-none bg-white focus:ring-1 focus:ring-red-200" 
            required 
          />
        </InputWrapper>
      </div>
      <div className="flex justify-between items-center px-4 py-3 bg-slate-900 rounded-xl border border-slate-800 shadow-sm">
        <span className="text-[10px] font-black uppercase text-slate-400 tracking-widest">Calculated LOS:</span>
        <span className="text-sm font-black text-white">{los} Days</span>
      </div>
      <div className="flex items-center justify-between px-1 text-[9px] font-bold text-slate-400 uppercase tracking-widest">
        {isDraftSaving ? (
          <span className="flex items-center gap-1.5 text-red-500 animate-pulse">
            <svg className="animate-spin h-3 w-3 text-red-500" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            Auto-saving draft...
          </span>
        ) : lastSavedTime ? (
          <span>Draft auto-saved at {lastSavedTime}</span>
        ) : (
          <span>Draft auto-saved locally</span>
        )}
      </div>
      <button 
        type="submit" 
        disabled={!isFormValid || isSaving} 
        className={`w-full py-3 rounded-xl font-black text-[10px] text-white uppercase tracking-widest transition-all ${isFormValid && !isSaving ? 'bg-red-600 shadow-lg hover:bg-red-700 active:scale-95' : 'bg-slate-300 cursor-not-allowed'}`}
      >
        {isSaving ? "Archiving..." : editingPatient ? "Update Archive Entry" : "Finalize Expiry Log"}
      </button>
    </form>
  );
});

MortalityForm.displayName = 'MortalityForm';

type SortKey = keyof Patient;
type SortDirection = 'asc' | 'desc';

const MortalityPage: React.FC = () => {
  const { activeUnit } = useUnit();
  const {
    searchQuery: advSearchQuery,
    startDate: advStartDate,
    endDate: advEndDate,
    severity: advSeverity,
    openAdvancedSearch
  } = useSearch();

  const { startLoading, stopLoading } = useLoading();

  const [patients, setPatients] = useState<Patient[]>(() => {
    return offlineService.getCachedMortalityRecords<Patient>(activeUnit) || [];
  });
  const [loading, setLoading] = useState(() => {
    const cached = offlineService.getCachedMortalityRecords<Patient>(activeUnit);
    return !cached || cached.length === 0;
  });
  const [searchTerm, setSearchTerm] = useState('');
  
  // Input states (raw user input)
  const [startDateInput, setStartDateInput] = useState('');
  const [endDateInput, setEndDateInput] = useState('');
  const [monthPreset, setMonthPreset] = useState('');
  const [isFetchingFilter, setIsFetchingFilter] = useState(false);
  
  // Applied states (used for filtering)
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [idToDelete, setIdToDelete] = useState<string | null>(null);
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [newlyAddedId, setNewlyAddedId] = useState<string | null>(null);
  
  // Biometric authentication gate state for sensitive mortality record actions
  const [isBiometricModalOpen, setIsBiometricModalOpen] = useState(false);
  const [pendingSavePatient, setPendingSavePatient] = useState<Patient | null>(null);
  const [pendingDeletePatient, setPendingDeletePatient] = useState<Patient | null>(null);
  const [biometricActionTitle, setBiometricActionTitle] = useState('');
  const [biometricActionDetails, setBiometricActionDetails] = useState('');
  
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: SortDirection }>({ 
    key: 'dischargeDate', 
    direction: 'desc' 
  });

  const prevIdsRef = useRef<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { currentUser, isAdmin, canManageRecords } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    const handleNewRecord = () => {
      if (canManageRecords) {
        setEditingPatient(null);
        setIsModalOpen(true);
      }
    };
    const handleFocusSearch = () => {
      searchInputRef.current?.focus();
    };
    const handleExport = () => {
      setIsExportModalOpen(true);
    };

    window.addEventListener('app:new-record', handleNewRecord);
    window.addEventListener('app:focus-search', handleFocusSearch);
    window.addEventListener('app:export', handleExport);

    return () => {
      window.removeEventListener('app:new-record', handleNewRecord);
      window.removeEventListener('app:focus-search', handleFocusSearch);
      window.removeEventListener('app:export', handleExport);
    };
  }, [canManageRecords]);

  useEffect(() => {
    const cached = offlineService.getCachedMortalityRecords<Patient>(activeUnit);
    if (cached && cached.length > 0) {
      setPatients(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const timer = setTimeout(() => {
      const fallback = offlineService.getCachedMortalityRecords<Patient>(activeUnit);
      if (fallback && fallback.length > 0) {
        setPatients(prev => prev.length === 0 ? fallback : prev);
      }
      setLoading(false);
    }, 3000);

    const q = query(
      collection(db, 'mortality_records'),
      where('unit', '==', activeUnit)
    );
    
    const unsubscribe = onSnapshot(q, (snapshot: any) => {
      clearTimeout(timer);
      const patientData = snapshot.docs
        .map((d: any) => ({ id: d.id, ...d.data() })) as Patient[];
      
      offlineService.cacheMortalityRecords(activeUnit, patientData);

      const currentIds = new Set(patientData.map(p => p.id));
      if (prevIdsRef.current.size > 0) {
        const newlyCreated = patientData.find(p => !prevIdsRef.current.has(p.id));
        if (newlyCreated) {
          setNewlyAddedId(newlyCreated.id);
          setTimeout(() => setNewlyAddedId(null), 3000);
        }
      }
      prevIdsRef.current = currentIds;
      setPatients(patientData);
      setLoading(false);
    }, (error) => {
      clearTimeout(timer);
      console.warn("[MortalityPage] Firebase Sync fallback engaged:", error);
      const fallback = offlineService.getCachedMortalityRecords<Patient>(activeUnit);
      if (fallback && fallback.length > 0) {
        setPatients(fallback);
      }
      setLoading(false);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [activeUnit]);

  const handleSort = (key: SortKey) => {
    let direction: SortDirection = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const handleApplyDateFilter = () => {
    setIsFetchingFilter(true);
    if (!startDateInput || !endDateInput) {
      alert('Please select both FROM and TO dates to filter the archived records.');
      setIsFetchingFilter(false);
      return;
    }

    const start = new Date(startDateInput);
    const end = new Date(endDateInput);

    if (end < start) {
      alert('Invalid Date Range: End date cannot be before start date.');
      setIsFetchingFilter(false);
      return;
    }

    startLoading('Fetching Mortality Records...', 'Applying Date Filter');
    setAppliedStartDate(startDateInput);
    setAppliedEndDate(endDateInput);
    setTimeout(() => {
      setIsFetchingFilter(false);
      stopLoading();
    }, 450);
  };

  const handleMonthPresetChange = (preset: string) => {
    setMonthPreset(preset);
    if (!preset) return;

    const now = new Date();
    let startStr = '';
    let endStr = now.toISOString().split('T')[0];

    if (preset === 'THIS_MONTH') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      startStr = firstDay.toISOString().split('T')[0];
    } else if (preset === 'LAST_MONTH') {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0);
      startStr = firstDay.toISOString().split('T')[0];
      endStr = lastDay.toISOString().split('T')[0];
    } else if (preset === 'LAST_3_MONTHS') {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      startStr = firstDay.toISOString().split('T')[0];
    } else if (preset === 'LAST_6_MONTHS') {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      startStr = firstDay.toISOString().split('T')[0];
    } else if (preset === 'THIS_YEAR') {
      const firstDay = new Date(now.getFullYear(), 0, 1);
      startStr = firstDay.toISOString().split('T')[0];
    }

    setStartDateInput(startStr);
    setEndDateInput(endStr);

    if (startStr && endStr) {
      setIsFetchingFilter(true);
      startLoading('Fetching Mortality Records...', `Preset: ${preset.replace(/_/g, ' ')}`);
      setAppliedStartDate(startStr);
      setAppliedEndDate(endStr);
      setTimeout(() => {
        setIsFetchingFilter(false);
        stopLoading();
      }, 450);
    }
  };

  const resetFilters = () => {
    setIsFetchingFilter(true);
    startLoading('Clearing Filters...', 'Resetting Mortality Register');
    setSearchTerm('');
    setStartDateInput('');
    setEndDateInput('');
    setAppliedStartDate('');
    setAppliedEndDate('');
    setMonthPreset('');
    setTimeout(() => {
      setIsFetchingFilter(false);
      stopLoading();
    }, 300);
  };

  const sortedAndFiltered = useMemo(() => {
    const combinedQuery = [searchTerm, advSearchQuery].filter(Boolean).join(' ').toLowerCase().trim();
    const effectiveStart = appliedStartDate || advStartDate;
    const effectiveEnd = appliedEndDate || advEndDate;

    const filtered = patients.filter(p => {
      const matchesSearch = !combinedQuery ||
        p.name.toLowerCase().includes(combinedQuery) || 
        p.regNo.toLowerCase().includes(combinedQuery) ||
        (p.consultant && p.consultant.toLowerCase().includes(combinedQuery)) ||
        (p.category && p.category.toLowerCase().includes(combinedQuery)) ||
        (p.createdBy && p.createdBy.toLowerCase().includes(combinedQuery));
      
      const expiryDateStr = p.dischargeDate || '';
      if (!expiryDateStr && (effectiveStart || effectiveEnd)) return false;
      
      const expiryDate = new Date(expiryDateStr);
      expiryDate.setHours(0, 0, 0, 0);
      
      let matchesStartDate = true;
      if (effectiveStart) {
        const start = new Date(effectiveStart);
        start.setHours(0, 0, 0, 0);
        matchesStartDate = expiryDate >= start;
      }
      
      let matchesEndDate = true;
      if (effectiveEnd) {
        const end = new Date(effectiveEnd);
        end.setHours(0, 0, 0, 0);
        matchesEndDate = expiryDate <= end;
      }

      let matchesSeverity = true;
      if (advSeverity !== 'ALL') {
        if (advSeverity === 'CRITICAL') {
          matchesSeverity = p.triagePriority === 'Critical' || p.codeStatus === 'DNR';
        } else if (advSeverity === 'URGENT') {
          matchesSeverity = p.triagePriority === 'Urgent';
        } else if (advSeverity === 'STABLE') {
          matchesSeverity = p.triagePriority === 'Stable' || p.codeStatus === 'Full Code';
        }
      }

      return matchesSearch && matchesStartDate && matchesEndDate && matchesSeverity;
    });

    return [...filtered].sort((a, b) => {
      let aValue: any = a[sortConfig.key];
      let bValue: any = b[sortConfig.key];

      if (aValue === undefined || aValue === null) return 1;
      if (bValue === undefined || bValue === null) return -1;

      if (sortConfig.key === 'serialNo' || sortConfig.key === 'lengthOfStay') {
        const numA = typeof aValue === 'string' ? parseInt(aValue.replace(/\D/g, ''), 10) : aValue;
        const numB = typeof bValue === 'string' ? parseInt(bValue.replace(/\D/g, ''), 10) : bValue;
        aValue = isNaN(numA) ? 0 : numA;
        bValue = isNaN(numB) ? 0 : numB;
      } else if (typeof aValue === 'string') {
        aValue = aValue.toLowerCase();
        bValue = bValue.toLowerCase();
      }

      if (aValue < bValue) {
        return sortConfig.direction === 'asc' ? -1 : 1;
      }
      if (aValue > bValue) {
        return sortConfig.direction === 'asc' ? 1 : -1;
      }
      return 0;
    });
  }, [patients, searchTerm, advSearchQuery, appliedStartDate, advStartDate, appliedEndDate, advEndDate, advSeverity, sortConfig]);

  const isFilterActive = !!(appliedStartDate || appliedEndDate || searchTerm);

  const handleExportAction = (opts: any) => {
    const reportTitle = `${activeUnit} Mortality Archive`;
    const headers = ['S.No', 'Reg No', 'Patient Name', 'Gender', 'Category', 'Code', 'Consultant', 'In-Date', 'Out-Date', 'LOS'];
    const rows = sortedAndFiltered.map(p => [
      p.serialNo, 
      p.regNo, 
      p.name, 
      p.gender,
      p.category, 
      p.codeStatus, 
      p.consultant, 
      p.admissionDate,
      p.dischargeDate || 'N/A',
      p.lengthOfStay
    ]);

    if (opts.format === 'CSV') {
      downloadCSV(reportTitle, headers, rows);
    } else {
      exportPatientsPDF(sortedAndFiltered, { 
        generatedBy: opts.generatedBy, 
        filters: `Unit: ${activeUnit}, Archive: Mortality, Period: ${appliedStartDate || 'Any'} to ${appliedEndDate || 'Any'}` 
      });
    }
    toast.exportComplete(`Mortality archive ${opts.format || 'report'} exported.`);
  };

  const autoSerialNo = useMemo(() => {
    if (patients.length === 0) return 'M-001';
    const nums = patients.map(p => {
        const match = p.serialNo?.match(/\d+/);
        return match ? parseInt(match[0]) : 0;
    }).filter(n => !isNaN(n));
    const max = nums.length > 0 ? Math.max(...nums) : 0;
    return `M-${(max + 1).toString().padStart(3, '0')}`;
  }, [patients]);

  const handleSave = async (patientData: Patient) => {
    // Stage patient data and prompt for biometric verification before writing
    setPendingSavePatient(patientData);
    setBiometricActionTitle(patientData.id ? 'Modify Mortality Record' : 'Log New Mortality Expiry');
    setBiometricActionDetails(`Patient: ${patientData.name} | Reg No: ${patientData.regNo} | Unit: ${activeUnit}`);
    setIsBiometricModalOpen(true);
  };

  const performSave = async (patientData: Patient, verificationMethod: string) => {
    setIsSaving(true);
    try {
      const patientRef = patientData.id ? doc(db, 'mortality_records', patientData.id) : doc(collection(db, 'mortality_records'));
      const currentDisplayName = currentUser?.displayName || currentUser?.email || 'Staff';
      const finalData = { 
        ...patientData, 
        id: patientRef.id,
        createdBy: patientData.createdBy || currentDisplayName,
        createdAt: patientData.createdAt || new Date().toISOString(),
        lastBiometricVerifiedAt: new Date().toISOString(),
        lastBiometricVerifiedBy: currentDisplayName,
        biometricVerificationMethod: verificationMethod
      };
      await setDoc(patientRef, finalData);
      
      const actionType = patientData.id ? 'MODIFY' : 'CREATE';
      const actionLabel = patientData.id ? 'Modified' : 'Created';
      await activityService.logActivity(
        actionType,
        'Mortality Record',
        `${actionLabel} mortality record for patient ${patientData.name} (Reg No: ${patientData.regNo}) [Biometrics Verified via ${verificationMethod}]`,
        currentUser?.displayName || currentUser?.email || 'Anonymous User',
        activeUnit,
        'CLINICAL',
        'SUCCESS',
        {
          biometricVerified: true,
          verificationMethod,
          patientName: patientData.name,
          regNo: patientData.regNo,
          serialNo: patientData.serialNo
        }
      );

      toast.success(
        `Mortality record ${actionLabel.toLowerCase()} for ${patientData.name} (Verified: ${verificationMethod})`,
        'Record Saved'
      );

      setIsModalOpen(false);
      setEditingPatient(null);
      setPendingSavePatient(null);
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to save mortality record.', 'Save Failed');
    } finally {
      setIsSaving(false);
    }
  };

  const performDelete = async (patient: Patient, verificationMethod: string) => {
    try {
      await deleteDoc(doc(db, 'mortality_records', patient.id)); 
      
      await activityService.logActivity(
        'DELETE',
        'Mortality Record',
        `Deleted mortality record for patient ${patient.name} (Reg No: ${patient.regNo}) [Biometrics Verified via ${verificationMethod}]`,
        currentUser?.displayName || currentUser?.email || 'Anonymous User',
        activeUnit,
        'SECURITY',
        'SUCCESS',
        {
          biometricVerified: true,
          verificationMethod,
          patientName: patient.name,
          regNo: patient.regNo
        }
      );
      
      setIdToDelete(null); 
      setPendingDeletePatient(null);
      toast.success(`Purged mortality record for ${patient.name} (Biometric Verified)`, 'Record Deleted');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to delete record.', 'Delete Error');
    }
  };

  const handleBiometricVerified = (verificationMethod: 'WebAuthn' | 'Staff_PIN' | 'Simulated_Passkey') => {
    setIsBiometricModalOpen(false);
    if (pendingSavePatient) {
      performSave(pendingSavePatient, verificationMethod);
    } else if (pendingDeletePatient) {
      performDelete(pendingDeletePatient, verificationMethod);
    }
  };

  const SortIndicator = ({ column }: { column: SortKey }) => {
    if (sortConfig.key !== column) return <div className="w-3 h-3 ml-1 opacity-20"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" /></svg></div>;
    return (
      <div className="w-3 h-3 ml-1 text-red-500 animate-in fade-in zoom-in duration-300">
        {sortConfig.direction === 'asc' ? (
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={4} d="M5 15l7-7 7 7" /></svg>
        ) : (
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={4} d="M19 9l-7 7-7-7" /></svg>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-black text-slate-800 tracking-tight uppercase">{activeUnit || 'HDU'} Mortality Archive</h1>
        <p className="text-slate-500 text-sm font-medium italic">Secure clinical repository for historical {UNIT_DETAILS[activeUnit]?.label || activeUnit || 'HDU'} records</p>
      </header>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-1 gap-2">
            <div className="flex-1 flex items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 rounded-lg max-w-md focus-within:ring-1 focus-within:ring-red-200 dark:focus-within:ring-red-950 shadow-sm relative" title={`Search ${activeUnit} Archive (Alt+S)`}>
              <svg className="w-4 h-4 text-slate-400 mx-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder={`Search ${activeUnit} Archive...`}
                className="bg-transparent text-[10px] font-bold outline-none flex-1 uppercase pr-20 dark:text-slate-100"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <button
                type="button"
                onClick={openAdvancedSearch}
                className="absolute right-2 flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[8px] font-black text-slate-700 shadow-sm hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                title="Open Advanced Filter (Alt+S)"
              >
                <span>Filter</span>
                <kbd className="opacity-70 bg-slate-200 dark:bg-slate-700 px-0.5 rounded">Alt+S</kbd>
              </button>
            </div>
            {canManageRecords && (
              <button 
                onClick={() => { setEditingPatient(null); setIsModalOpen(true); }}
                className="bg-red-600 text-white px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-red-700 transition-colors shadow-lg flex items-center gap-2 shadow-red-100"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                Log Expiry
              </button>
            )}
          </div>
          <button 
            onClick={() => setIsExportModalOpen(true)}
            className="bg-slate-100 text-slate-700 border border-slate-200 px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-white transition-all shadow-sm"
          >
            Export Records
          </button>
        </div>

        <ActiveFiltersBar />

        <div className="flex flex-wrap items-center gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-2">
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">Preset:</label>
            <select 
              value={monthPreset}
              onChange={(e) => handleMonthPresetChange(e.target.value)}
              className="px-2 py-1.5 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200 bg-slate-50 cursor-pointer text-slate-800"
            >
              <option value="">Custom Range</option>
              <option value="THIS_MONTH">This Month</option>
              <option value="LAST_MONTH">Last Month</option>
              <option value="LAST_3_MONTHS">Last 3 Months</option>
              <option value="LAST_6_MONTHS">Last 6 Months</option>
              <option value="THIS_YEAR">This Year ({new Date().getFullYear()})</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">From:</label>
            <input 
              type="date" 
              value={startDateInput}
              onChange={(e) => {
                setStartDateInput(e.target.value);
                if (monthPreset) setMonthPreset('');
              }}
              className="px-2 py-1.5 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200 bg-slate-50 text-slate-800"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">To:</label>
            <input 
              type="date" 
              value={endDateInput}
              onChange={(e) => {
                setEndDateInput(e.target.value);
                if (monthPreset) setMonthPreset('');
              }}
              className="px-2 py-1.5 border border-slate-200 rounded-lg text-[10px] font-bold outline-none focus:ring-1 focus:ring-red-200 bg-slate-50 text-slate-800"
            />
          </div>
          <button 
            onClick={handleApplyDateFilter}
            disabled={isFetchingFilter}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-blue-700 transition-colors shadow-md flex items-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {isFetchingFilter ? (
              <>
                <ButtonSpinner className="w-3 h-3 text-white" />
                Fetching...
              </>
            ) : (
              <>
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                Fetch Data
              </>
            )}
          </button>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200 text-[9px] font-black uppercase tracking-wider shadow-sm">
            <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Records Fetched: <span className="text-emerald-950 font-black text-[11px] px-1.5 py-0.5 bg-emerald-200/60 rounded ml-0.5">{sortedAndFiltered.length}</span>
          </div>
          {isFilterActive && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-700 rounded-full border border-blue-200">
               <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
               <span className="text-[8px] font-black uppercase tracking-widest">Active Filters ({sortedAndFiltered.length} of {patients.length})</span>
            </div>
          )}
          <button 
            onClick={resetFilters}
            className="ml-auto text-[9px] font-black text-red-600 uppercase tracking-widest hover:text-red-700 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12"/></svg>
            Reset
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden relative">
        {/* Professional Rounded Spinner Loading Overlay */}
        {isFetchingFilter && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/80 dark:bg-slate-900/80 backdrop-blur-[2px] transition-all duration-300 animate-fadeIn select-none">
            <div className="flex flex-col items-center justify-center p-6 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-sm text-center space-y-3 transform transition-transform animate-in zoom-in-95 duration-150">
              <DynamicRoundedLoader size="lg" />
              <div className="space-y-1">
                <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                  Filtering Mortality Archive
                </h4>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {appliedStartDate ? `Date: ${appliedStartDate} to ${appliedEndDate || 'Present'}` : 'Synchronizing Records...'}
                </p>
              </div>
              <div className="w-28 h-1 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden relative">
                <div className="absolute inset-0 bg-gradient-to-r from-indigo-500 via-teal-400 to-indigo-500 animate-dynamic-shimmer rounded-full" />
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto whitespace-nowrap max-h-[600px] overflow-y-auto">
          {loading ? (
            <TableSkeleton rows={7} cols={5} />
          ) : (
            <table className="w-full text-left min-w-[1000px] border-separate border-spacing-0">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 shadow-xs border-b border-slate-200">
                <tr className="text-[10px] font-black uppercase tracking-widest select-none border-b border-slate-200">
                  <th className="px-6 py-4 w-20 cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('serialNo')}>
                    <div className="flex items-center">S.No <SortIndicator column="serialNo" /></div>
                  </th>
                  <th className="px-6 py-4 w-32 cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('regNo')}>
                    <div className="flex items-center">Reg No <SortIndicator column="regNo" /></div>
                  </th>
                  <th className="px-6 py-4 cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('name')}>
                    <div className="flex items-center">Patient Identity <SortIndicator column="name" /></div>
                  </th>
                  <th className="px-6 py-4 w-40 cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('consultant')}>
                    <div className="flex items-center">Consultant <SortIndicator column="consultant" /></div>
                  </th>
                  <th className="px-6 py-4 w-32 text-center cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('dischargeDate')}>
                    <div className="flex items-center justify-center">Expiry Date <SortIndicator column="dischargeDate" /></div>
                  </th>
                  <th className="px-6 py-4 w-20 text-center cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('lengthOfStay')}>
                    <div className="flex items-center justify-center">LOS <SortIndicator column="lengthOfStay" /></div>
                  </th>
                  <th className="px-6 py-4 w-32 cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('createdBy')}>
                    <div className="flex items-center">Recorded By <SortIndicator column="createdBy" /></div>
                  </th>
                  <th className="px-6 py-4 w-24 text-right bg-slate-100 border-b border-slate-200">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[10px] font-bold text-slate-600 uppercase">
                {sortedAndFiltered.map((p) => (
                  <tr 
                    key={p.id} 
                    className={`transition-all group cursor-pointer ${
                      newlyAddedId === p.id 
                        ? 'bg-red-50/70 border-l-4 border-l-red-500 animate-in fade-in duration-1000' 
                        : 'hover:bg-slate-50'
                    }`}
                    onClick={() => { setEditingPatient(p); setIsModalOpen(true); }}
                  >
                    <td className="px-6 py-4 text-slate-400">{p.serialNo}</td>
                    <td className="px-6 py-4 font-mono text-slate-900">{p.regNo}</td>
                    <td className="px-6 py-4">
                      <div className="flex items-center space-x-3">
                        <div className="relative">
                          <div className={`w-8 h-8 rounded-full border flex items-center justify-center font-bold text-[10px] shrink-0 ${
                            newlyAddedId === p.id ? 'bg-red-600 border-red-600 text-white' : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}>
                            {p.name?.[0] || '?'}
                          </div>
                          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-red-600 border-2 border-white rounded-full shadow-sm" title="Deceased Status"></span>
                        </div>
                        <div className="flex flex-col">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-900 text-xs font-bold uppercase">{p.name}</span>
                            <span className="inline-block bg-red-50 text-red-700 text-[7px] font-black px-1.5 py-0.5 rounded border border-red-100 tracking-tighter uppercase shrink-0">Expired</span>
                          </div>
                          <span className="text-[8px] text-slate-400 font-bold uppercase tracking-tight">{p.gender} | {p.category} | {p.location || 'N/A'}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 truncate">{p.consultant}</td>
                    <td className="px-6 py-4 text-center text-slate-500 font-mono">{p.dischargeDate}</td>
                    <td className="px-6 py-4 text-center text-red-600 bg-red-50/20">{p.lengthOfStay}d</td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-1.5" title={p.createdBy ? `Recorded by ${p.createdBy}` : 'Recorded by Staff'}>
                        <div className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center text-[8.5px] font-black shrink-0">
                          {(p.createdBy || 'Staff').charAt(0).toUpperCase()}
                        </div>
                        <span className="text-slate-800 font-bold text-[9px] truncate max-w-[110px]">
                          {p.createdBy || 'Staff'}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end space-x-1 opacity-0 group-hover:opacity-100 transition-all">
                        {canManageRecords && (
                          <button onClick={(e) => { e.stopPropagation(); setEditingPatient(p); setIsModalOpen(true); }} className="p-2 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-blue-50 transition-all active:scale-95">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                          </button>
                        )}
                        {isAdmin && (
                            <button onClick={(e) => { e.stopPropagation(); haptic.tap(); setIdToDelete(p.id); setIsConfirmOpen(true); }} className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all active:scale-95">
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {sortedAndFiltered.length === 0 && (
                  <tr><td colSpan={8} className="px-6 py-20 text-center text-slate-400 italic font-medium">No archived records match your criteria.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal 
        isOpen={isModalOpen} 
        onClose={() => { if(!isSaving) { setIsModalOpen(false); setEditingPatient(null); } }} 
        title={editingPatient ? `Modify Archive Entry` : `Log New Unit Expiry`}
      >
        <MortalityForm 
          key={editingPatient?.id || 'new-expiry'}
          editingPatient={editingPatient}
          autoSerialNo={autoSerialNo}
          onSave={handleSave}
          isSaving={isSaving}
          activeUnit={activeUnit}
        />
      </Modal>

      <ConfirmModal 
        isOpen={isConfirmOpen} 
        onClose={() => setIsConfirmOpen(false)} 
        onConfirm={async () => { 
          if (idToDelete) { 
            const pat = patients.find(p => p.id === idToDelete);
            setIsConfirmOpen(false);
            if (pat) {
              setPendingDeletePatient(pat);
              setBiometricActionTitle('Purge Mortality Record');
              setBiometricActionDetails(`Permanently purge record for ${pat.name} (Reg No: ${pat.regNo})`);
              setIsBiometricModalOpen(true);
            }
          } 
        }} 
        title="Purge Archive Entry" 
        message="Permanently remove this record from the archive?" 
      />

      <BiometricVerificationModal
        isOpen={isBiometricModalOpen}
        onClose={() => {
          setIsBiometricModalOpen(false);
          setPendingSavePatient(null);
          setPendingDeletePatient(null);
        }}
        onVerified={handleBiometricVerified}
        actionTitle={biometricActionTitle}
        actionDetails={biometricActionDetails}
        patientName={pendingSavePatient?.name || pendingDeletePatient?.name}
        regNo={pendingSavePatient?.regNo || pendingDeletePatient?.regNo}
      />

      <ExportModal 
        isOpen={isExportModalOpen} 
        onClose={() => setIsExportModalOpen(false)} 
        onExport={handleExportAction} 
        title="Archive Export" 
      />
    </div>
  );
};

export default MortalityPage;