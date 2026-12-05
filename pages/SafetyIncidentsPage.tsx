import React, { useState, useMemo, useEffect, useRef } from 'react';
// @ts-ignore
import { collection, onSnapshot, setDoc, doc, deleteDoc, query, where, updateDoc } from 'firebase/firestore';
import ReactQuill from 'react-quill-new';
import 'react-quill-new/dist/quill.snow.css';
import { db } from '../services/firebaseConfig';
import { IncidentRecord, ClinicalUnit } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useUnit } from '../contexts/UnitContext';
import { useSearch } from '../contexts/SearchContext';
import { useToast } from '../contexts/ToastContext';
import { useLoading } from '../contexts/LoadingContext';
import { activityService } from '../services/activityService';
import { haptic } from '../services/hapticService';
import { UNIT_DETAILS, INCIDENT_CATEGORIES, CLINICAL_UNITS } from '../constants';
import { exportIncidentsPDF } from '../services/pdfService';
import { downloadCSV } from '../services/exportService';
import Modal from '../components/Modal';
import ConfirmModal from '../components/ConfirmModal';
import ExportModal from '../components/ExportModal';
import { ActiveFiltersBar } from '../components/ActiveFiltersBar';
import { TableSkeleton, ButtonSpinner, DynamicRoundedLoader } from '../components/LoadingSpinner';

const InputWrapper = ({ label, field, children, error }: { label: string, field: string, children?: React.ReactNode, error?: string }) => (
  <div className="space-y-1">
    <label htmlFor={`incident-field-${field}`} className="text-[9px] font-black text-slate-400 uppercase tracking-widest block ml-1">{label}</label>
    {children}
    {error && <p className="text-[9px] font-bold text-red-500 ml-1 mt-0.5 uppercase tracking-tighter italic">! {error}</p>}
  </div>
);

interface IncidentFormProps {
  editingIncident: IncidentRecord | null;
  autoSerialNo: string;
  onSave: (incidentData: IncidentRecord) => Promise<void>;
  isSaving: boolean;
  activeUnit: ClinicalUnit;
  currentUser: any;
}

const IncidentForm = React.memo(({ editingIncident, autoSerialNo, onSave, isSaving, activeUnit, currentUser }: IncidentFormProps) => {
  const STORAGE_KEY = editingIncident 
    ? `hdu_draft_incident_${activeUnit}_edit_${editingIncident.id}`
    : `hdu_draft_incident_${activeUnit}`;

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
        return !!(parsed.patientName || parsed.regNo || parsed.category || parsed.description);
      }
    } catch {
      // ignore
    }
    return false;
  });

  const [formName, setFormName] = useState(() => getDraftValue('patientName', editingIncident?.patientName || ''));
  const [formRegNo, setFormRegNo] = useState(() => getDraftValue('regNo', editingIncident?.regNo || ''));
  const [formDate, setFormDate] = useState(() => getDraftValue('incidentDate', editingIncident?.incidentDate || new Date().toISOString().split('T')[0]));
  const [formCategory, setFormCategory] = useState(() => getDraftValue('category', editingIncident?.category || ''));
  const [formUnit, setFormUnit] = useState<ClinicalUnit>(() => getDraftValue('unit', editingIncident?.unit || activeUnit));
  const [formDescription, setFormDescription] = useState(() => getDraftValue('description', editingIncident?.description || ''));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const [isDraftSaving, setIsDraftSaving] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!formName.trim()) newErrors.name = "Patient identity is mandatory";
    if (!formRegNo.trim()) newErrors.regNo = "Registration number required";
    if (!formDate) newErrors.date = "Incident date must be specified";
    if (!formCategory) newErrors.category = "Please select an incident category";
    return newErrors;
  };

  useEffect(() => {
    const newErrors = validate();
    setErrors(prev => {
      const filteredErrors: Record<string, string> = {};
      Object.keys(newErrors).forEach(key => {
        if (touched[key]) filteredErrors[key] = newErrors[key];
      });
      return filteredErrors;
    });
  }, [formName, formRegNo, formDate, formCategory, touched]);

  const isFormValid = useMemo(() => {
    const e = validate();
    return Object.keys(e).length === 0;
  }, [formName, formRegNo, formDate, formCategory]);

  // Debounced Auto-save to LocalStorage
  useEffect(() => {
    const isChanged = 
      formName !== (editingIncident?.patientName || '') ||
      formRegNo !== (editingIncident?.regNo || '') ||
      formDate !== (editingIncident?.incidentDate || new Date().toISOString().split('T')[0]) ||
      formCategory !== (editingIncident?.category || '') ||
      formUnit !== (editingIncident?.unit || activeUnit) ||
      formDescription !== (editingIncident?.description || '');

    if (!isChanged && !editingIncident) {
      return;
    }

    setIsDraftSaving(true);
    const timer = setTimeout(() => {
      try {
        const draftData = {
          patientName: formName,
          regNo: formRegNo,
          incidentDate: formDate,
          category: formCategory,
          unit: formUnit,
          description: formDescription,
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
  }, [formName, formRegNo, formDate, formCategory, formUnit, formDescription, STORAGE_KEY, editingIncident, activeUnit]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      haptic.warning();
      setErrors(newErrors);
      setTouched({
        name: true,
        regNo: true,
        date: true,
        category: true
      });
      return;
    }

    if (isSaving) return;
    haptic.save();

    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      console.error(err);
    }

    onSave({
      id: editingIncident?.id || '',
      serialNo: editingIncident?.serialNo || autoSerialNo,
      patientName: formName.trim().toUpperCase(),
      regNo: formRegNo.trim().toUpperCase(),
      incidentDate: formDate,
      unit: formUnit,
      category: formCategory,
      description: formDescription,
      reportedBy: editingIncident?.reportedBy || currentUser?.displayName || currentUser?.email || 'Staff',
      createdAt: editingIncident?.createdAt || new Date().toISOString()
    });
  };

  const quillModules = {
    toolbar: [
      ['bold', 'italic', 'underline'],
      [{ 'list': 'ordered'}, { 'list': 'bullet' }],
      ['clean']
    ],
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
                setFormName(editingIncident?.patientName || '');
                setFormRegNo(editingIncident?.regNo || '');
                setFormDate(editingIncident?.incidentDate || new Date().toISOString().split('T')[0]);
                setFormCategory(editingIncident?.category || '');
                setFormUnit(editingIncident?.unit || activeUnit);
                setFormDescription(editingIncident?.description || '');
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
            id="incident-field-serial"
            value={editingIncident ? editingIncident.serialNo : autoSerialNo} 
            readOnly 
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-[11px] font-bold text-slate-400 cursor-not-allowed" 
          />
        </InputWrapper>
        <InputWrapper label="Reg No *" field="regNo" error={errors.regNo}>
          <input 
            id="incident-field-regNo"
            value={formRegNo} 
            onChange={(e) => setFormRegNo(e.target.value.toUpperCase())} 
            onBlur={() => setTouched(prev => ({ ...prev, regNo: true }))}
            className={`w-full px-4 py-3 border rounded-xl text-[11px] font-bold uppercase outline-none transition-all ${errors.regNo ? 'border-red-500 bg-red-50/30 ring-1 ring-red-200' : 'border-slate-200 focus:ring-2 focus:ring-red-100'}`} 
            placeholder="E-XXXX" 
            required 
          />
        </InputWrapper>
      </div>
      <InputWrapper label="Patient Full Name *" field="name" error={errors.name}>
        <input 
          id="incident-field-name"
          value={formName} 
          onChange={(e) => setFormName(e.target.value.toUpperCase())} 
          onBlur={() => setTouched(prev => ({ ...prev, name: true }))}
          className={`w-full px-4 py-3 border rounded-xl text-[11px] font-bold uppercase outline-none transition-all ${errors.name ? 'border-red-500 bg-red-50/30 ring-1 ring-red-200' : 'border-slate-200 focus:ring-2 focus:ring-red-100'}`} 
          placeholder="LEGAL IDENTITY" 
          required 
        />
      </InputWrapper>
      <div className="grid grid-cols-2 gap-4">
        <InputWrapper label="Incident Date *" field="date" error={errors.date}>
          <input 
            id="incident-field-date"
            type="date" 
            value={formDate} 
            onChange={(e) => setFormDate(e.target.value)} 
            onBlur={() => setTouched(prev => ({ ...prev, date: true }))}
            className={`w-full px-4 py-3 border rounded-xl text-[11px] font-bold outline-none transition-all ${errors.date ? 'border-red-500 bg-red-50/30 ring-1 ring-red-200' : 'border-slate-200 bg-white focus:ring-2 focus:ring-red-100'}`} 
            required 
          />
        </InputWrapper>
        <InputWrapper label="Unit/Location *" field="unit">
          <select 
            id="incident-field-unit"
            value={formUnit} 
            onChange={(e) => setFormUnit(e.target.value as ClinicalUnit)} 
            className="w-full px-4 py-3 border border-slate-200 rounded-xl text-[11px] font-bold outline-none focus:ring-2 focus:ring-red-100 transition-all bg-white cursor-pointer" 
            required
          >
            {CLINICAL_UNITS.map(u => <option key={u} value={u}>{UNIT_DETAILS[u].label}</option>)}
          </select>
        </InputWrapper>
      </div>
      <InputWrapper label="Incident Category *" field="category" error={errors.category}>
        <select 
          id="incident-field-category"
          value={formCategory} 
          onChange={(e) => setFormCategory(e.target.value)} 
          onBlur={() => setTouched(prev => ({ ...prev, category: true }))}
          className={`w-full px-4 py-3 border rounded-xl text-[11px] font-bold outline-none transition-all bg-white cursor-pointer ${errors.category ? 'border-red-500 ring-1 ring-red-200' : 'border-slate-200 focus:ring-2 focus:ring-red-100'}`} 
          required
        >
          <option value="">Select Category</option>
          {INCIDENT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </InputWrapper>

      <InputWrapper label="Detailed Description" field="description">
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden min-h-[150px]">
          <ReactQuill 
            theme="snow"
            value={formDescription}
            onChange={setFormDescription}
            modules={quillModules}
            placeholder="Describe the incident in detail..."
            className="h-full"
          />
        </div>
      </InputWrapper>

      <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-400 min-h-[14px] px-1">
        {isDraftSaving ? (
          <span className="flex items-center gap-1.5 text-amber-500">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>
            Auto-saving draft...
          </span>
        ) : lastSavedTime ? (
          <span className="flex items-center gap-1.5 text-emerald-600">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
            Draft auto-saved at {lastSavedTime}
          </span>
        ) : (
          <span>Auto-save active</span>
        )}
      </div>

      <button 
        type="submit" 
        disabled={!isFormValid || isSaving} 
        className={`w-full py-4 rounded-xl font-black text-[10px] text-white uppercase tracking-widest transition-all shadow-xl ${isFormValid && !isSaving ? 'bg-red-600 hover:bg-red-700 active:scale-95 shadow-red-100' : 'bg-slate-300 cursor-not-allowed shadow-none'}`}
      >
        {isSaving ? "Synchronizing..." : editingIncident ? "Update Incident Record" : "Commit Incident Report"}
      </button>
    </form>
  );
});

IncidentForm.displayName = 'IncidentForm';

const SafetyIncidentsPage: React.FC = () => {
  const { activeUnit } = useUnit();
  const { currentUser, isAdmin, canManageRecords } = useAuth();
  const {
    searchQuery: advSearchQuery,
    startDate: advStartDate,
    endDate: advEndDate,
    severity: advSeverity,
    openAdvancedSearch
  } = useSearch();

  const { startLoading, stopLoading } = useLoading();

  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  
  const [startDateInput, setStartDateInput] = useState('');
  const [endDateInput, setEndDateInput] = useState('');
  const [monthPreset, setMonthPreset] = useState('');
  const [isFetchingFilter, setIsFetchingFilter] = useState(false);
  
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [idToDelete, setIdToDelete] = useState<string | null>(null);
  const [editingIncident, setEditingIncident] = useState<IncidentRecord | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [newlyAddedId, setNewlyAddedId] = useState<string | null>(null);

  const [sortConfig, setSortConfig] = useState<{ key: keyof IncidentRecord; direction: 'asc' | 'desc' }>({ 
    key: 'incidentDate', 
    direction: 'desc' 
  });

  const prevIdsRef = useRef<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    const handleNewRecord = () => {
      if (canManageRecords) {
        setEditingIncident(null);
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
    setLoading(true);
    let q = query(collection(db, 'safety_incidents'), where('unit', '==', activeUnit));
    
    const unsubscribe = onSnapshot(q, (snapshot: any) => {
      const data = snapshot.docs.map((d: any) => ({ id: d.id, ...d.data() })) as IncidentRecord[];
      
      const currentIds = new Set(data.map(i => i.id));
      if (prevIdsRef.current.size > 0) {
        const newlyCreated = data.find(i => !prevIdsRef.current.has(i.id));
        if (newlyCreated) {
          setNewlyAddedId(newlyCreated.id);
          setTimeout(() => setNewlyAddedId(null), 3000);
        }
      }
      prevIdsRef.current = currentIds;
      setIncidents(data);
      setLoading(false);
    }, (error) => {
      console.error("Safety Incidents Error:", error);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [activeUnit]);

  const autoSerialNo = useMemo(() => {
    if (incidents.length === 0) return '001';
    const nums = incidents.map(i => parseInt(i.serialNo || '0')).filter(n => !isNaN(n));
    if (nums.length === 0) return '001';
    const max = Math.max(...nums);
    return (max + 1).toString().padStart(3, '0');
  }, [incidents]);

  const handleSort = (key: keyof IncidentRecord) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const handleApplyDateFilter = () => {
    setIsFetchingFilter(true);
    if (!startDateInput || !endDateInput) {
      alert('Please select both FROM and TO dates to filter the records.');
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
    startLoading('Fetching Safety Incidents...', 'Applying Date Range Filter');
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
      startLoading('Fetching Safety Incidents...', `Preset: ${preset.replace(/_/g, ' ')}`);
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
    startLoading('Clearing Incident Filters...', 'Resetting Incident Register');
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

    const filtered = incidents.filter(i => {
      const matchesSearch = !combinedQuery ||
        i.patientName.toLowerCase().includes(combinedQuery) || 
        i.regNo.toLowerCase().includes(combinedQuery) ||
        i.category.toLowerCase().includes(combinedQuery) ||
        (i.description && i.description.toLowerCase().includes(combinedQuery));
      
      const incidentDate = new Date(i.incidentDate);
      incidentDate.setHours(0, 0, 0, 0);
      
      let matchesStartDate = true;
      if (effectiveStart) {
        const start = new Date(effectiveStart);
        start.setHours(0, 0, 0, 0);
        matchesStartDate = incidentDate >= start;
      }
      
      let matchesEndDate = true;
      if (effectiveEnd) {
        const end = new Date(effectiveEnd);
        end.setHours(0, 0, 0, 0);
        matchesEndDate = incidentDate <= end;
      }

      let matchesSeverity = true;
      if (advSeverity !== 'ALL') {
        const text = `${i.category} ${i.description || ''} ${i.reportedBy || ''}`.toLowerCase();
        if (advSeverity === 'CRITICAL') {
          matchesSeverity = text.includes('sentinel') || text.includes('severe') || text.includes('fall') || text.includes('death') || text.includes('code');
        } else if (advSeverity === 'URGENT') {
          matchesSeverity = text.includes('medication') || text.includes('equipment') || text.includes('injury');
        } else if (advSeverity === 'STABLE') {
          matchesSeverity = !text.includes('sentinel') && !text.includes('severe') && !text.includes('death');
        }
      }

      return matchesSearch && matchesStartDate && matchesEndDate && matchesSeverity;
    });

    return [...filtered].sort((a, b) => {
      let aValue: any = a[sortConfig.key];
      let bValue: any = b[sortConfig.key];

      if (aValue === undefined || aValue === null) return 1;
      if (bValue === undefined || bValue === null) return -1;

      if (sortConfig.key === 'serialNo') {
        aValue = parseInt(aValue.toString(), 10) || 0;
        bValue = parseInt(bValue.toString(), 10) || 0;
      } else if (typeof aValue === 'string') {
        aValue = aValue.toLowerCase();
        bValue = bValue.toLowerCase();
      }

      if (aValue < bValue) return sortConfig.direction === 'asc' ? -1 : 1;
      if (aValue > bValue) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
  }, [incidents, searchTerm, advSearchQuery, appliedStartDate, advStartDate, appliedEndDate, advEndDate, advSeverity, sortConfig]);

  const isFilterActive = !!(appliedStartDate || appliedEndDate || searchTerm);

  const handleSave = async (incidentData: IncidentRecord) => {
    setIsSaving(true);
    try {
      // If incidentData.id exists, we are updating. Otherwise, we generate a new ID.
      const incidentId = incidentData.id || doc(collection(db, 'safety_incidents')).id;
      const incidentRef = doc(db, 'safety_incidents', incidentId);
      
      const finalData = {
        ...incidentData,
        id: incidentId,
        reportedBy: incidentData.reportedBy || currentUser?.displayName || currentUser?.email || 'Staff'
      };

      // setDoc will create the document if it doesn't exist, or overwrite it if it does.
      await setDoc(incidentRef, finalData);
      
      const actionType = incidentData.id ? 'MODIFY' : 'CREATE';
      const actionLabel = incidentData.id ? 'Modified' : 'Created';
      await activityService.logActivity(
        actionType,
        'Safety Incident',
        `${actionLabel} safety incident report for patient ${incidentData.patientName} (Reg No: ${incidentData.regNo}) - Category: ${incidentData.category}`,
        currentUser?.displayName || currentUser?.email || 'Anonymous User',
        activeUnit
      );
      
      setIsModalOpen(false);
      setEditingIncident(null);
      toast.recordSaved(`Safety incident report ${actionLabel.toLowerCase()} for ${incidentData.patientName}`);
    } catch (err) {
      console.error("Error saving incident:", err);
      toast.error('Failed to save safety incident report.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (idToDelete) {
      try {
        const inc = incidents.find(i => i.id === idToDelete);
        const patientName = inc ? inc.patientName : 'Unknown';
        const regNo = inc ? inc.regNo : 'Unknown';
        
        await deleteDoc(doc(db, 'safety_incidents', idToDelete));
        
        await activityService.logActivity(
          'DELETE',
          'Safety Incident',
          `Deleted safety incident report for patient ${patientName} (Reg No: ${regNo})`,
          currentUser?.displayName || currentUser?.email || 'Anonymous User',
          activeUnit
        );
        
        setIdToDelete(null);
        setIsConfirmOpen(false);
        toast.success(`Deleted incident report for ${patientName}`, 'Record Deleted');
      } catch (err) {
        console.error(err);
        toast.error('Failed to delete safety incident report.');
      }
    }
  };

  const handleExportAction = (opts: any) => {
    const reportTitle = `Clinical Incident Report - ${activeUnit}`;
    const headers = ['S.No', 'Date', 'Patient Name', 'Reg No', 'Category', 'Unit', 'Reported By', 'Description'];
    const rows = sortedAndFiltered.map(i => [
      i.serialNo,
      i.incidentDate,
      i.patientName,
      i.regNo,
      i.category,
      UNIT_DETAILS[i.unit]?.label || i.unit || 'HDU',
      i.reportedBy,
      i.description ? i.description.replace(/<[^>]*>/g, '') : 'N/A'
    ]);

    if (opts.format === 'CSV') {
      downloadCSV(reportTitle, headers, rows);
    } else {
      exportIncidentsPDF(sortedAndFiltered, { 
        generatedBy: opts.generatedBy, 
        filters: `Unit: ${activeUnit}, Period: ${appliedStartDate || 'Any'} to ${appliedEndDate || 'Any'}` 
      });
    }
    toast.exportComplete(`Safety incident ${opts.format || 'report'} exported.`);
  };

  const SortIndicator = ({ column }: { column: keyof IncidentRecord }) => {
    const isActive = sortConfig.key === column;
    if (!isActive) return (
      <div className="w-3 h-3 ml-1.5 opacity-10 group-hover:opacity-40 transition-opacity">
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" /></svg>
      </div>
    );
    return (
      <div className="w-3 h-3 ml-1.5 text-red-500 animate-in fade-in zoom-in duration-300">
        {sortConfig.direction === 'asc' ? (
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={4} d="M5 15l7-7 7 7" /></svg>
        ) : (
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={4} d="M19 9l-7 7-7-7" /></svg>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 relative">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-1 gap-2">
            <div className="relative flex-1 max-w-lg" title="Search Incidents (Alt+S)">
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder={`Search Patient Name, MR#, Category...`}
                className="pl-10 pr-24 py-2.5 border border-slate-200 rounded-xl w-full text-[11px] font-bold outline-none focus:ring-2 focus:ring-red-100 shadow-sm transition-all dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100 dark:focus:ring-red-950"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <svg className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <button
                type="button"
                onClick={openAdvancedSearch}
                className="absolute right-2 top-2 flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[9px] font-black text-slate-700 shadow-sm hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                title="Open Advanced Filter (Alt+S)"
              >
                <span>Filter</span>
                <kbd className="opacity-70 bg-slate-200 dark:bg-slate-700 px-1 rounded">Alt+S</kbd>
              </button>
            </div>
            {canManageRecords && (
              <button 
                onClick={() => { setEditingIncident(null); setIsModalOpen(true); }}
                className="bg-red-600 text-white px-5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-red-700 transition-colors shadow-lg active:scale-95 flex items-center gap-2 shadow-red-100"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" /></svg>
                + ADD INCIDENT
              </button>
            )}
          </div>
          <button 
            onClick={() => setIsExportModalOpen(true)}
            className="bg-slate-100 text-slate-700 border border-slate-200 px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-white transition-all shadow-sm active:scale-95"
          >
            EXPORT RECORDS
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
                FETCHING...
              </>
            ) : (
              <>
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                FETCH DATA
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
               <span className="text-[8px] font-black uppercase tracking-widest">Active Filters ({sortedAndFiltered.length} of {incidents.length})</span>
            </div>
          )}
          <button 
            onClick={resetFilters}
            className="ml-auto text-[9px] font-black text-red-600 uppercase tracking-widest hover:text-red-700 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12"/></svg>
            RESET
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden relative">
        {/* Table-level Professional Rounded Spinner Loading Overlay */}
        {isFetchingFilter && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/80 dark:bg-slate-900/80 backdrop-blur-[2px] transition-all duration-300 animate-fadeIn select-none">
            <div className="flex flex-col items-center justify-center p-6 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-sm text-center space-y-3 transform transition-transform animate-in zoom-in-95 duration-150">
              <DynamicRoundedLoader size="lg" />
              <div className="space-y-1">
                <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                  Filtering Incident Registry
                </h4>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {appliedStartDate ? `Date Range: ${appliedStartDate} to ${appliedEndDate || 'Present'}` : 'Synchronizing Safety Records...'}
                </p>
              </div>
              <div className="w-28 h-1 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden relative">
                <div className="absolute inset-0 bg-gradient-to-r from-indigo-500 via-teal-400 to-indigo-500 animate-dynamic-shimmer rounded-full" />
              </div>
            </div>
          </div>
        )}

        <div className="overflow-auto max-h-[600px] whitespace-nowrap scroll-smooth">
          {loading ? (
            <TableSkeleton rows={7} cols={5} />
          ) : (
            <table className="w-full text-left min-w-[1200px] border-separate border-spacing-0">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 shadow-xs border-b border-slate-200">
                <tr className="text-[10px] font-black uppercase tracking-widest select-none border-b border-slate-200">
                  <th 
                    className={`px-4 py-4 w-16 text-center cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'serialNo' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('serialNo')}
                  >
                    <div className="flex items-center justify-center">S.NO <SortIndicator column="serialNo" /></div>
                  </th>
                  <th 
                    className={`px-4 py-4 w-32 cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'incidentDate' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('incidentDate')}
                  >
                    <div className="flex items-center">DATE <SortIndicator column="incidentDate" /></div>
                  </th>
                  <th 
                    className={`px-4 py-4 cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'patientName' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('patientName')}
                  >
                    <div className="flex items-center">PATIENT IDENTITY <SortIndicator column="patientName" /></div>
                  </th>
                  <th 
                    className={`px-4 py-4 w-40 cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'category' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('category')}
                  >
                    <div className="flex items-center">CATEGORY <SortIndicator column="category" /></div>
                  </th>
                  <th 
                    className={`px-4 py-4 w-40 cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'unit' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('unit')}
                  >
                    <div className="flex items-center">LOCATION <SortIndicator column="unit" /></div>
                  </th>
                  <th 
                    className={`px-4 py-4 w-40 cursor-pointer transition-all duration-200 group border-b border-slate-200 ${sortConfig.key === 'reportedBy' ? 'bg-slate-200 text-red-600' : 'hover:bg-slate-200/80'}`} 
                    onClick={() => handleSort('reportedBy')}
                  >
                    <div className="flex items-center">REPORTED BY <SortIndicator column="reportedBy" /></div>
                  </th>
                  <th className="px-4 py-4 w-28 text-right bg-slate-100 text-slate-700 border-b border-slate-200">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[10px] font-bold text-slate-600 uppercase">
                {sortedAndFiltered.map((i) => (
                  <tr 
                    key={i.id} 
                    className={`transition-all group cursor-pointer ${
                      newlyAddedId === i.id 
                        ? 'bg-red-50/70 border-l-4 border-l-red-500 animate-in fade-in duration-1000' 
                        : 'hover:bg-slate-50'
                    }`}
                    onClick={() => { setEditingIncident(i); setIsModalOpen(true); }}
                  >
                    <td className="px-4 py-4 text-center text-slate-400">{i.serialNo}</td>
                    <td className="px-4 py-4 font-mono text-slate-500">{i.incidentDate}</td>
                    <td className="px-4 py-4">
                      <div className="flex flex-col">
                        <span className="text-slate-900 text-xs font-black tracking-tight">{i.patientName}</span>
                        <span className="text-[9px] text-slate-400 font-bold font-mono">{i.regNo}</span>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2.5 py-1 rounded-full border text-[8px] font-black tracking-widest uppercase ${
                        i.category === 'Medication Error' ? 'bg-red-50 text-red-700 border-red-100' : 
                        i.category === 'Patient Fall' ? 'bg-amber-50 text-amber-700 border-amber-100' : 
                        'bg-blue-50 text-blue-700 border-blue-100'
                      }`}>
                        {i.category}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2.5 py-1 rounded-lg text-[8px] font-black text-white shadow-sm ${i.unit && UNIT_DETAILS[i.unit]?.color ? UNIT_DETAILS[i.unit].color : 'bg-slate-700'}`}>
                        {(i.unit && UNIT_DETAILS[i.unit]?.label) || i.unit || 'Unit'}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex items-center gap-1.5" title={i.reportedBy ? `Reported by ${i.reportedBy}` : 'Reported by Staff'}>
                        <div className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center text-[8.5px] font-black shrink-0">
                          {(i.reportedBy || 'Staff')[0]?.toUpperCase()}
                        </div>
                        <span className="text-slate-800 font-bold text-[9px] truncate max-w-[110px]">{i.reportedBy || 'Staff'}</span>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="flex items-center justify-end space-x-1">
                        {canManageRecords && (
                          <button 
                            onClick={(e) => { e.stopPropagation(); setEditingIncident(i); setIsModalOpen(true); }} 
                            className="flex items-center gap-1 px-2 py-1 rounded-lg text-blue-600 bg-blue-50 hover:bg-blue-100 transition-all active:scale-95 border border-blue-100"
                          >
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                            <span className="text-[9px] font-black uppercase tracking-tighter">Edit</span>
                          </button>
                        )}
                        {isAdmin && (
                          <button 
                            onClick={(e) => { e.stopPropagation(); haptic.tap(); setIdToDelete(i.id); setIsConfirmOpen(true); }} 
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all active:scale-95"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {sortedAndFiltered.length === 0 && (
                  <tr><td colSpan={7} className="px-6 py-24 text-center text-slate-400 italic font-medium uppercase tracking-[0.2em]">No safety incidents recorded for this criteria.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal 
        isOpen={isModalOpen} 
        onClose={() => { if(!isSaving) { setIsModalOpen(false); setEditingIncident(null); } }} 
        title={editingIncident ? `Modify Incident Record` : `Report Clinical Incident`}
        maxWidth="max-w-2xl"
      >
        <IncidentForm 
          key={editingIncident?.id || 'new-incident'}
          editingIncident={editingIncident}
          autoSerialNo={autoSerialNo}
          onSave={handleSave}
          isSaving={isSaving}
          activeUnit={activeUnit}
          currentUser={currentUser}
        />
      </Modal>

      <ConfirmModal 
        isOpen={isConfirmOpen} 
        onClose={() => setIsConfirmOpen(false)} 
        onConfirm={handleDelete} 
        title="Purge Safety Record" 
        message="Permanently remove this incident report from the clinical safety database? This action will be logged in the permanent audit trail." 
        confirmLabel="Confirm Purge"
        variant="danger"
      />

      <ExportModal 
        isOpen={isExportModalOpen} 
        onClose={() => setIsExportModalOpen(false)} 
        onExport={handleExportAction} 
        title="Safety Database Export" 
      />
    </div>
  );
};

export default SafetyIncidentsPage;
