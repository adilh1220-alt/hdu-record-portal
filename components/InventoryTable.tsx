
import React, { useState, useEffect, useRef, useMemo } from 'react';
// @ts-ignore
import { collection, onSnapshot, query, addDoc, updateDoc, deleteDoc, doc, where } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { InventoryItem, ClinicalUnit } from '../types';
import { exportInventoryPDF, ReportMetadata } from '../services/pdfService';
import { downloadCSV } from '../services/exportService';
import { useAuth } from '../contexts/AuthContext';
import { useUnit } from '../contexts/UnitContext';
import { offlineService } from '../services/offlineService';
import { useSearch } from '../contexts/SearchContext';
import { useToast } from '../contexts/ToastContext';
import { useLoading } from '../contexts/LoadingContext';
import { activityService } from '../services/activityService';
import { haptic } from '../services/hapticService';
import { INVENTORY_CATEGORIES, INVENTORY_UNITS } from '../constants';
import Modal from './Modal';
import ConfirmModal from './ConfirmModal';
import ExportModal from './ExportModal';
import { VoiceDictationButton } from './VoiceDictationButton';
import { ActiveFiltersBar } from './ActiveFiltersBar';
import { TableSkeleton, ButtonSpinner } from './LoadingSpinner';

type SortKey = keyof InventoryItem;
type SortDirection = 'asc' | 'desc';

const InventoryTable: React.FC = () => {
  const { activeUnit } = useUnit();
  const {
    searchQuery: advSearchQuery,
    startDate: advStartDate,
    endDate: advEndDate,
    severity: advSeverity,
    openAdvancedSearch
  } = useSearch();
  const { toast } = useToast();
  const { startLoading, stopLoading } = useLoading();

  const [items, setItems] = useState<InventoryItem[]>(() => {
    return offlineService.getCachedInventoryItems<InventoryItem>(activeUnit) || [];
  });
  const [loading, setLoading] = useState(() => {
    const cached = offlineService.getCachedInventoryItems<InventoryItem>(activeUnit);
    return !cached || cached.length === 0;
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  
  // Date Filter states
  const [startDateInput, setStartDateInput] = useState('');
  const [endDateInput, setEndDateInput] = useState('');
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');
  const [monthPreset, setMonthPreset] = useState('');
  const [isFetchingFilter, setIsFetchingFilter] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [idToDelete, setIdToDelete] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [viewingItem, setViewingItem] = useState<InventoryItem | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [newlyAddedId, setNewlyAddedId] = useState<string | null>(null);

  // Sorting state
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: SortDirection }>({ 
    key: 'lastUpdated', 
    direction: 'desc' 
  });

  const prevIdsRef = useRef<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { currentUser, isAdmin, canManageRecords } = useAuth();

  useEffect(() => {
    const handleNewRecord = () => {
      if (canManageRecords) {
        setEditingItem(null);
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

  // Standardized categories list (sorted)
  const sortedCategories = useMemo(() => [...INVENTORY_CATEGORIES].sort(), []);
  const filterCategories = useMemo(() => ['ALL', ...sortedCategories], [sortedCategories]);

  useEffect(() => {
    const cached = offlineService.getCachedInventoryItems<InventoryItem>(activeUnit);
    if (cached && cached.length > 0) {
      setItems(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const timer = setTimeout(() => {
      const fallback = offlineService.getCachedInventoryItems<InventoryItem>(activeUnit);
      if (fallback && fallback.length > 0) {
        setItems(prev => prev.length === 0 ? fallback : prev);
      }
      setLoading(false);
    }, 3000);

    const q = query(
      collection(db, 'inventory'),
      where('unit', '==', activeUnit)
    );
    
    const unsubscribe = onSnapshot(q, (snapshot: any) => {
      clearTimeout(timer);
      const inventoryData = snapshot.docs
        .map((doc: any) => ({ id: doc.id, ...doc.data() })) as InventoryItem[];
      
      offlineService.cacheInventoryItems(activeUnit, inventoryData);

      // Highlight Logic for Stock Changes
      const currentIds = new Set(inventoryData.map(i => i.id));
      if (prevIdsRef.current.size > 0) {
        const newlyCreated = inventoryData.find(i => !prevIdsRef.current.has(i.id));
        if (newlyCreated) {
          setNewlyAddedId(newlyCreated.id);
          setTimeout(() => setNewlyAddedId(null), 3000);
        }
      }
      prevIdsRef.current = currentIds;
      setItems(inventoryData);
      setLoading(false);
    }, (error) => {
      clearTimeout(timer);
      console.warn("[InventoryTable] Firebase Sync fallback engaged:", error);
      const fallback = offlineService.getCachedInventoryItems<InventoryItem>(activeUnit);
      if (fallback && fallback.length > 0) {
        setItems(fallback);
      }
      setLoading(false);
    });

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [activeUnit]);

  const getExpiryStatus = (expiryDateStr: string) => {
    if (!expiryDateStr) return 'OK';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const expiryDate = new Date(expiryDateStr);
    expiryDate.setHours(0, 0, 0, 0);
    
    const diffTime = expiryDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) return 'EXPIRED';
    if (diffDays <= 60) return 'NEAR EXPIRY';
    return 'OK';
  };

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
      alert('Please select a date range to view stock logs.');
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

    startLoading('Fetching Inventory Stock Logs...', 'Applying Date Filter');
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
      startLoading('Fetching Inventory Stock Logs...', `Preset: ${preset.replace(/_/g, ' ')}`);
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
    startLoading('Clearing Stock Filters...', 'Resetting Inventory View');
    setSearchTerm('');
    setSelectedCategory('ALL');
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

    const filtered = items.filter(i => {
      const matchesSearch = !combinedQuery || 
        i.name.toLowerCase().includes(combinedQuery) || 
        i.category.toLowerCase().includes(combinedQuery) ||
        (i.notes && i.notes.toLowerCase().includes(combinedQuery)) ||
        (i.createdBy && i.createdBy.toLowerCase().includes(combinedQuery));

      const matchesCategory = selectedCategory === 'ALL' || i.category === selectedCategory;
      
      const updateDate = new Date(i.lastUpdated);
      updateDate.setHours(0, 0, 0, 0);
      
      let matchesStartDate = true;
      if (effectiveStart) {
        const start = new Date(effectiveStart);
        start.setHours(0, 0, 0, 0);
        matchesStartDate = updateDate >= start;
      }
      
      let matchesEndDate = true;
      if (effectiveEnd) {
        const end = new Date(effectiveEnd);
        end.setHours(0, 0, 0, 0);
        matchesEndDate = updateDate <= end;
      }

      let matchesSeverity = true;
      if (advSeverity !== 'ALL') {
        const isCriticalLow = i.quantity <= i.minThreshold;
        if (advSeverity === 'CRITICAL') {
          matchesSeverity = isCriticalLow || i.quantity === 0;
        } else if (advSeverity === 'URGENT') {
          matchesSeverity = i.quantity <= i.minThreshold * 1.5;
        } else if (advSeverity === 'STABLE') {
          matchesSeverity = i.quantity > i.minThreshold * 1.5;
        }
      }

      return matchesSearch && matchesCategory && matchesStartDate && matchesEndDate && matchesSeverity;
    });

    return [...filtered].sort((a, b) => {
      let aValue: any = a[sortConfig.key];
      let bValue: any = b[sortConfig.key];

      if (aValue === undefined || aValue === null) return 1;
      if (bValue === undefined || bValue === null) return -1;

      if (sortConfig.key === 'quantity' || sortConfig.key === 'minThreshold') {
        aValue = Number(aValue) || 0;
        bValue = Number(bValue) || 0;
      } else if (sortConfig.key === 'lastUpdated' || sortConfig.key === 'expiryDate') {
        aValue = new Date(aValue).getTime();
        bValue = new Date(bValue).getTime();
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
  }, [items, searchTerm, advSearchQuery, selectedCategory, appliedStartDate, advStartDate, appliedEndDate, advEndDate, advSeverity, sortConfig]);

  const handleDeleteClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!isAdmin) return;
    haptic.tap();
    setIdToDelete(id);
    setIsConfirmOpen(true);
  };

  const confirmDelete = async () => {
    if (idToDelete && isAdmin) {
      try {
        const item = items.find(i => i.id === idToDelete);
        const itemName = item ? item.name : 'Unknown';
        
        await deleteDoc(doc(db, 'inventory', idToDelete));
        
        await activityService.logActivity(
          'DELETE',
          'Inventory Item',
          `Deleted inventory item: ${itemName}`,
          currentUser?.displayName || currentUser?.email || 'Anonymous User',
          activeUnit
        );
        
        setIdToDelete(null);
        toast.success(`Removed inventory item ${itemName}`, 'Record Deleted');
      } catch (err) {
        console.error("Delete Error:", err);
        toast.error('Failed to delete item from database.');
      }
    }
  };

  const handleView = (item: InventoryItem) => {
    setViewingItem(item);
    setIsDetailsOpen(true);
  };

  const handleEditClick = (e: React.MouseEvent, item: InventoryItem) => {
    e.stopPropagation();
    if (!canManageRecords) return;
    setEditingItem(item);
    setFormErrors({});
    setIsModalOpen(true);
  };

  const openAddModal = () => {
    if (!canManageRecords) return;
    setEditingItem(null);
    setFormErrors({});
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSaving) return;

    const formData = new FormData(e.currentTarget);
    const errors: Record<string, string> = {};

    const itemName = formData.get('itemName') as string;
    const category = formData.get('category') as string;
    const initialQtyStr = formData.get('initialQty') as string;
    const initialQty = Number(initialQtyStr);
    const unit = formData.get('unit') as string;
    const expiryDate = formData.get('expiryDate') as string;

    if (!itemName?.trim()) errors.itemName = "Item name is required";
    if (!category || category === "") errors.category = "Category selection is required";
    if (!initialQtyStr || isNaN(initialQty) || initialQty < 0) errors.initialQty = "Valid quantity required";
    if (!unit || unit === "") errors.unit = "Measurement unit required";
    if (!expiryDate) errors.expiryDate = "Expiry date required";

    if (Object.keys(errors).length > 0) {
      haptic.warning();
      setFormErrors(errors);
      return;
    }

    haptic.save();
    setIsSaving(true);
    try {
      const currentDisplayName = currentUser?.displayName || currentUser?.email || 'Staff';
      const itemData = {
        name: itemName.trim().toUpperCase(),
        category: category,
        quantity: initialQty,
        minThreshold: Math.floor(initialQty * 0.2) || 5,
        measurementUnit: unit.toUpperCase(),
        expiryDate: expiryDate,
        status: 'ADEQUATE',
        lastUpdated: new Date().toISOString(),
        unit_location: activeUnit,
        unit: activeUnit,
        createdBy: editingItem?.createdBy || currentDisplayName,
        createdAt: editingItem?.createdAt || new Date().toISOString()
      };

      if (editingItem) {
        await updateDoc(doc(db, 'inventory', editingItem.id), itemData);
        
        await activityService.logActivity(
          'MODIFY',
          'Inventory Item',
          `Modified inventory item: ${itemData.name} (Qty: ${itemData.quantity} ${itemData.measurementUnit})`,
          currentUser?.displayName || currentUser?.email || 'Anonymous User',
          activeUnit
        );
        toast.recordSaved(`Updated stock for ${itemData.name}`);
      } else {
        await addDoc(collection(db, 'inventory'), itemData);
        
        await activityService.logActivity(
          'CREATE',
          'Inventory Item',
          `Added new inventory item: ${itemData.name} (Qty: ${itemData.quantity} ${itemData.measurementUnit}) to ${activeUnit}`,
          currentUser?.displayName || currentUser?.email || 'Anonymous User',
          activeUnit
        );
        toast.recordSaved(`Added ${itemData.name} (${itemData.quantity} ${itemData.measurementUnit}) to ${activeUnit}`);
      }
      
      setIsModalOpen(false);
      setEditingItem(null);
      setFormErrors({});
    } catch (err) {
      console.error("Save Inventory Error:", err);
      toast.error('Failed to save inventory item.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = (opts: any) => {
    const reportTitle = `${activeUnit} Stock Records`;
    const headers = ['Item Name', 'Category', 'Stock', 'Min', 'Unit', 'Recorded By', 'Last Updated', 'Expiry Date'];
    const rows = sortedAndFiltered.map(i => [
      i.name, 
      i.category, 
      i.quantity, 
      i.minThreshold, 
      i.measurementUnit, 
      i.createdBy || 'Staff',
      i.lastUpdated,
      i.expiryDate
    ]);

    if (opts.format === 'CSV') {
      downloadCSV(reportTitle, headers, rows);
    } else {
      const metadata: ReportMetadata = {
        generatedBy: opts.generatedBy,
        filters: `Unit: ${activeUnit}, Category: ${selectedCategory}${searchTerm ? `, Search: '${searchTerm}'` : ''}`,
      };
      exportInventoryPDF(sortedAndFiltered, metadata);
    }
    toast.exportComplete(`Inventory ${opts.format || 'report'} exported for ${activeUnit}.`);
  };

  const InputError = ({ name }: { name: string }) => (
    formErrors[name] ? <p className="text-red-500 text-[10px] mt-1 font-medium">{formErrors[name]}</p> : null
  );

  const getInputClass = (name: string) => `w-full p-2 border border-slate-200 rounded-lg outline-none transition-all text-[10px] font-bold ${
    formErrors[name] 
      ? 'border-red-500 bg-red-50 focus:ring-2 focus:ring-red-100' 
      : 'focus:ring-2 focus:ring-red-100 bg-slate-50'
  }`;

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
    <div className="space-y-4 animate-in slide-in-from-bottom-2 duration-500">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-1 flex-col sm:flex-row gap-3">
            <div className="relative flex-1 max-w-md" title={`Search ${activeUnit} stock (Alt+S)`}>
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder={`Search ${activeUnit} stock...`} 
                className="pl-10 pr-32 py-2 border border-slate-200 rounded-lg w-full focus:ring-2 focus:ring-red-100 outline-none transition-all text-[10px] font-bold shadow-sm dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100 dark:focus:ring-red-950"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <svg className="w-5 h-5 text-slate-400 absolute left-3 top-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <div className="absolute right-2 top-1 flex items-center gap-1.5">
                <VoiceDictationButton 
                  onTranscript={(text) => setSearchTerm(text)}
                  size="sm"
                  lightTheme={true}
                  context="inventory"
                />
                <button
                  type="button"
                  onClick={openAdvancedSearch}
                  className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[8px] font-black text-slate-700 shadow-sm hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  title="Open Advanced Filter (Alt+S)"
                >
                  <span>Filter</span>
                  <kbd className="opacity-70 bg-slate-200 dark:bg-slate-700 px-0.5 rounded">Alt+S</kbd>
                </button>
              </div>
            </div>
            
            <select 
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-white border border-slate-200 rounded-lg px-4 py-2 text-[10px] font-bold focus:ring-2 focus:ring-red-100 outline-none cursor-pointer shadow-sm"
            >
              {filterCategories.map(cat => (
                <option key={cat} value={cat}>
                  {cat === 'ALL' ? 'ALL CATEGORIES' : cat.toUpperCase()}
                </option>
              ))}
            </select>

            {canManageRecords && (
              <button 
                onClick={openAddModal}
                className="bg-red-600 text-white px-4 py-2 rounded-lg flex items-center justify-center space-x-2 hover:bg-red-700 transition-colors shadow-lg text-[10px] font-bold shadow-red-100 active:scale-95"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                <span>ADD STOCK</span>
              </button>
            )}
          </div>
          
          <button 
            onClick={() => setIsExportModalOpen(true)}
            className="bg-slate-100 text-slate-700 border border-slate-200 px-4 py-2 rounded-lg flex items-center justify-center space-x-2 hover:bg-white transition-all text-[10px] font-bold shadow-sm active:scale-95"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
            <span>Export Records</span>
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
                Fetch Stock
              </>
            )}
          </button>
          <button 
            onClick={resetFilters}
            className="ml-auto text-[9px] font-black text-red-600 uppercase tracking-widest hover:text-red-700 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12"/></svg>
            Reset
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
          {loading || isFetchingFilter ? (
            <TableSkeleton rows={7} cols={7} />
          ) : (
            <table className="w-full text-left border-separate border-spacing-0">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 shadow-xs border-b border-slate-200">
                <tr className="bg-slate-100 text-slate-700 select-none border-b border-slate-200">
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('name')}>
                    <div className="flex items-center">Equipment <SortIndicator column="name" /></div>
                  </th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('category')}>
                    <div className="flex items-center">Category <SortIndicator column="category" /></div>
                  </th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-center border-b border-slate-200">Status</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('quantity')}>
                    <div className="flex items-center">Stock <SortIndicator column="quantity" /></div>
                  </th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-center cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('lastUpdated')}>
                    <div className="flex items-center justify-center">Updated <SortIndicator column="lastUpdated" /></div>
                  </th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest cursor-pointer hover:bg-slate-200/80 transition-colors border-b border-slate-200" onClick={() => handleSort('createdBy')}>
                    <div className="flex items-center">Recorded By <SortIndicator column="createdBy" /></div>
                  </th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-right bg-slate-100 text-slate-700 border-b border-slate-200">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[10px] font-bold text-slate-600 uppercase">
                {sortedAndFiltered.map((item) => {
                  const isLow = item.quantity <= item.minThreshold;
                  const expiryStatus = getExpiryStatus(item.expiryDate);
                  
                  return (
                    <tr 
                      key={item.id} 
                      className={`transition-all duration-150 group cursor-pointer border-l-4 border-l-transparent ${
                        newlyAddedId === item.id 
                          ? 'bg-amber-50/70 border-l-amber-500 animate-in fade-in duration-1000' 
                          : 'even:bg-slate-50/50 hover:bg-sky-50/80 hover:border-l-sky-500 hover:shadow-xs'
                      }`}
                      onClick={() => handleView(item)}
                    >
                      <td className="px-6 py-4">
                        <p className="font-bold text-slate-800 uppercase tracking-tight">{item.name}</p>
                        <p className="text-[8px] text-slate-400 font-bold">EXP: {item.expiryDate || 'N/A'}</p>
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-[9px] font-black text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 uppercase">
                          {item.category}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col items-center gap-1.5">
                          <span className={`${isLow ? 'text-red-600 font-black' : 'text-emerald-600 font-black'} text-[9px] uppercase`}>
                            {isLow ? 'Low Stock' : (item as any).status || 'Adequate'}
                          </span>
                          {expiryStatus !== 'OK' && (
                            <span className={`text-white text-[8px] font-black px-2 py-0.5 rounded uppercase tracking-widest ${expiryStatus === 'EXPIRED' ? 'bg-red-600 animate-pulse' : 'bg-amber-500'}`}>
                              {expiryStatus}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-end space-x-1">
                          <span className={`text-base font-black ${isLow ? 'text-red-600' : 'text-slate-800'}`}>
                            {item.quantity}
                          </span>
                          <span className="text-[9px] text-slate-400 mb-1 font-bold">/ {item.minThreshold} {item.measurementUnit}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className="text-slate-500 font-bold">
                          {item.lastUpdated ? new Date(item.lastUpdated).toLocaleDateString() : 'N/A'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-1.5" title={item.createdBy ? `Recorded by ${item.createdBy}` : 'Recorded by Staff'}>
                          <div className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center text-[8.5px] font-black shrink-0">
                            {(item.createdBy || 'Staff').charAt(0).toUpperCase()}
                          </div>
                          <span className="text-slate-800 font-bold text-[9px] truncate max-w-[110px]">
                            {item.createdBy || 'Staff'}
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end space-x-1 opacity-0 group-hover:opacity-100 transition-all">
                          {canManageRecords && (
                            <button onClick={(e) => handleEditClick(e, item)} className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-all active:scale-95">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                            </button>
                          )}
                          {isAdmin && (
                            <button onClick={(e) => handleDeleteClick(e, item.id)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all active:scale-95">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {sortedAndFiltered.length === 0 && (
                  <tr><td colSpan={7} className="px-6 py-20 text-center text-slate-400 italic font-medium">No stock records found for this criteria.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal isOpen={isDetailsOpen} onClose={() => { setIsDetailsOpen(false); setViewingItem(null); }} title={`${activeUnit} SPECS`}>
        {viewingItem && (
          <div className="space-y-6">
            <h4 className="text-lg font-black text-slate-800 uppercase tracking-tight">{viewingItem.name}</h4>
            <div className="grid grid-cols-3 gap-4 py-4 border-y border-slate-100">
              <div className="text-center">
                <p className="text-[9px] font-black text-slate-400 uppercase mb-1 tracking-widest">STOCK</p>
                <p className="text-base font-black text-slate-800">{viewingItem.quantity} {viewingItem.measurementUnit}</p>
              </div>
              <div className="text-center border-l border-slate-100">
                <p className="text-[9px] font-black text-slate-400 uppercase mb-1 tracking-widest">EXPIRY</p>
                <p className={`text-base font-black ${getExpiryStatus(viewingItem.expiryDate) !== 'OK' ? 'text-red-600' : 'text-slate-800'}`}>{viewingItem.expiryDate}</p>
              </div>
              <div className="text-center border-l border-slate-100">
                <p className="text-[9px] font-black text-slate-400 uppercase mb-1 tracking-widest">LOGGED BY</p>
                <p className="text-xs font-black text-slate-800 truncate">{viewingItem.createdBy || 'Staff'}</p>
              </div>
            </div>
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 min-h-[100px]">
              <p className="text-[10px] text-slate-700 leading-relaxed">{viewingItem.notes || "No unit-specific clinical specs."}</p>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={isModalOpen} onClose={() => { if(!isSaving) { setIsModalOpen(false); setEditingItem(null); } }} title={editingItem ? `MODIFY ${activeUnit} ITEM` : `ADD TO ${activeUnit}`}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[10px] font-black text-slate-500 uppercase mb-1.5 tracking-widest">Item Name (e.g. Kinz 10 mg)</label>
            <input name="itemName" defaultValue={editingItem?.name} className={getInputClass('itemName')} placeholder="e.g. VENTILATOR MASK" />
            <InputError name="itemName" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase mb-1.5 tracking-widest">Category</label>
              <select name="category" defaultValue={editingItem?.category || ""} className={getInputClass('category')}>
                <option value="" disabled>Select Category</option>
                {sortedCategories.map(cat => <option key={cat} value={cat}>{cat.toUpperCase()}</option>)}
              </select>
              <InputError name="category" />
            </div>
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase mb-1.5 tracking-widest">Unit (e.g. VIAL)</label>
              <select name="unit" defaultValue={editingItem?.measurementUnit || ""} className={getInputClass('unit')}>
                <option value="" disabled>Select Unit</option>
                {INVENTORY_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
              <InputError name="unit" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase mb-1.5 tracking-widest">Initial Qty</label>
              <input name="initialQty" type="number" defaultValue={editingItem?.quantity} className={getInputClass('initialQty')} />
              <InputError name="initialQty" />
            </div>
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase mb-1.5 tracking-widest">Expiry Date</label>
              <input name="expiryDate" type="date" defaultValue={editingItem?.expiryDate} className={getInputClass('expiryDate')} />
              <InputError name="expiryDate" />
            </div>
          </div>
          <button type="submit" disabled={isSaving} className={`w-full bg-slate-900 text-white py-3 rounded-xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-800 transition-all shadow-lg flex items-center justify-center space-x-2 active:scale-95`}>
            {isSaving ? "Syncing..." : "Commit Stock"}
          </button>
        </form>
      </Modal>

      <ConfirmModal isOpen={isConfirmOpen} onClose={() => { setIsConfirmOpen(false); setIdToDelete(null); }} onConfirm={confirmDelete} title="Purge Record" message="Permanently remove from inventory?" />
      <ExportModal 
        isOpen={isExportModalOpen} 
        onClose={() => setIsExportModalOpen(false)} 
        onExport={handleExport} 
        title={`${activeUnit} Stock Audit`} 
        showDateRange={false} 
      />
    </div>
  );
};

export default InventoryTable;
