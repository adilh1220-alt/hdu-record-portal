import React, { useState, useEffect, useRef } from 'react';
import { 
  Camera, 
  Video, 
  VideoOff, 
  Maximize2, 
  Minimize2, 
  RefreshCw, 
  Sparkles, 
  Layers, 
  Check, 
  AlertCircle,
  FlipHorizontal,
  Pencil,
  ArrowUpRight,
  Circle,
  Type,
  Tag,
  Undo2,
  Redo2,
  Trash2,
  X,
  Crosshair,
  Ruler,
  Sliders,
  Palette,
  Eye,
  CheckCircle2,
  Edit3,
  MousePointer,
  Download,
  HardDrive,
  FolderDown,
  FileDown,
  FolderOpen,
  Plus,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
  RotateCcw,
  Scan,
  Tv,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Sun,
  Contrast,
  Move,
  Square,
  Play,
  Pause,
  Share2,
  Film,
  MessageCircle,
  Clock
} from 'lucide-react';
import { trayStorageService } from '../services/trayStorageService';
import { haptic } from '../services/hapticService';

export interface SessionCapture {
  id: string;
  base64: string;
  title: string;
  timestamp: Date;
  isAddedToReport?: boolean;
}

export interface SessionVideoRecord {
  id: string;
  url: string;
  blob: Blob;
  filename: string;
  durationSeconds: number;
  sizeBytes: number;
  timestamp: Date;
  mimeType: string;
  title: string;
}

export const triggerLocalFileDownload = (dataUrlOrBlob: string, filename: string) => {
  const link = document.createElement('a');
  link.href = dataUrlOrBlob;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

interface CameraViewProps {
  onCapture: (base64Data: string, suggestedTitle: string) => void;
  maxImagesReached?: boolean;
  currentImageCount?: number;
  procedureType?: string;
  patientRegNo?: string;
  patientName?: string;
  attachedImages?: { id: string; url: string; title: string }[];
  onRemoveAttachedImage?: (id: string) => void;
}

type ToolType = 'select' | 'pen' | 'arrow' | 'circle' | 'stamp' | 'text' | 'caliper';

interface AnnotationItem {
  id: string;
  type: ToolType;
  color: string;
  lineWidth: number;
  points?: { x: number; y: number }[]; // for pen
  startX?: number; // for arrow/circle/caliper/stamp/text
  startY?: number;
  endX?: number;
  endY?: number;
  text?: string;
  stampType?: string;
}

const CLINICAL_STAMPS = [
  { id: 'biopsy', label: '✂️ Biopsy Site', bg: '#DC2626', text: '#FFFFFF' },
  { id: 'ulcer', label: '🔴 Ulcer / Bleed', bg: '#B91C1C', text: '#FFFFFF' },
  { id: 'polyp', label: '🟡 Paris Polyp', bg: '#D97706', text: '#FFFFFF' },
  { id: 'clip', label: '🩹 Clip Placed', bg: '#2563EB', text: '#FFFFFF' },
  { id: 'lesion', label: '🎯 Suspect Lesion', bg: '#7C3AED', text: '#FFFFFF' },
  { id: 'stenosis', label: '⚠️ Stricture', bg: '#059669', text: '#FFFFFF' },
];

const CLINICAL_COLORS = [
  { name: 'Surgical Yellow', hex: '#FACC15' },
  { name: 'High-Alert Red', hex: '#EF4444' },
  { name: 'Clinical Cyan', hex: '#06B6D4' },
  { name: 'Neon Green', hex: '#22C55E' },
  { name: 'Vivid Blue', hex: '#3B82F6' },
  { name: 'Pure White', hex: '#FFFFFF' },
];

export const CameraView: React.FC<CameraViewProps> = ({
  onCapture,
  maxImagesReached = false,
  currentImageCount = 0,
  procedureType = 'Upper GI Endoscopy',
  patientRegNo = '',
  patientName = '',
  attachedImages = [],
  onRemoveAttachedImage
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isMirrored, setIsMirrored] = useState<boolean>(false);
  const [flashEffect, setFlashEffect] = useState<boolean>(false);
  const [capturedFeedback, setCapturedFeedback] = useState<{ text: string; variant: 'success' | 'warning' | 'info' } | null>(null);
  const feedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [quickLabel, setQuickLabel] = useState<string>('');
  const [autoAnnotate, setAutoAnnotate] = useState<boolean>(false);
  const [autoDownloadToPC, setAutoDownloadToPC] = useState<boolean>(() => {
    try {
      return localStorage.getItem('endoscopy_auto_download_pc') === 'true';
    } catch {
      return false;
    }
  });

  // Vision Modes & Scaling for Desktop / Laptop
  const [visionFit, setVisionFit] = useState<'fit' | 'fill' | 'scope'>(() => {
    try {
      return (localStorage.getItem('endoscopy_vision_fit') as any) || 'fit';
    } catch {
      return 'fit';
    }
  });

  const [isTheaterMode, setIsTheaterMode] = useState<boolean>(false);
  const [isTrayCollapsed, setIsTrayCollapsed] = useState<boolean>(false);

  // Digital Zoom & Pan Engine (1.0x to 3.0x magnification for mucosal lesions/polyps)
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingPan, setIsDraggingPan] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Clinical Endoscopic Vision Enhancement Filters
  const [activeVisionFilter, setActiveVisionFilter] = useState<'none' | 'clarity' | 'bright' | 'nbi' | 'chromo'>('none');
  const [customBrightness, setCustomBrightness] = useState<number>(100);
  const [customContrast, setCustomContrast] = useState<number>(100);
  const [customSaturation, setCustomSaturation] = useState<number>(100);
  const [showVisionSettings, setShowVisionSettings] = useState<boolean>(false);

  // Local TVR-style Session Snapshots Tray (filmstrip)
  const [sessionCaptures, setSessionCaptures] = useState<SessionCapture[]>([]);

  // Snapshot Inspection Preview Modal State
  const [previewCapture, setPreviewCapture] = useState<SessionCapture | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1.0);

  // Clinical Video Recording Engine State
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<any>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState<boolean>(false);
  const [recordingDuration, setRecordingDuration] = useState<number>(0);
  const [recordedVideos, setRecordedVideos] = useState<SessionVideoRecord[]>([]);
  const [activeVideoModal, setActiveVideoModal] = useState<SessionVideoRecord | null>(null);
  const [trayTab, setTrayTab] = useState<'all' | 'photos' | 'videos'>('all');

  // Annotator Modal State
  const [editingImage, setEditingImage] = useState<{ base64: string; title: string; captureId?: string } | null>(null);
  const [activeTool, setActiveTool] = useState<ToolType>('arrow');
  const [activeColor, setActiveColor] = useState<string>('#FACC15');
  const [lineWidth, setLineWidth] = useState<number>(4);
  const [selectedStamp, setSelectedStamp] = useState<string>('biopsy');
  const [customTextPrompt, setCustomTextPrompt] = useState<string>('');
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [history, setHistory] = useState<AnnotationItem[][]>([]);
  const [redoHistory, setRedoHistory] = useState<AnnotationItem[][]>([]);
  const [caliperDistance, setCaliperDistance] = useState<string>('10 mm');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const annotationCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const currentItemRef = useRef<AnnotationItem | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

  // Load 24h persistent captures & videos from IndexedDB storage on mount
  useEffect(() => {
    let isMounted = true;
    async function loadPersistedTrayMedia() {
      try {
        const validCaptures = await trayStorageService.getValidCaptures();
        const validVideos = await trayStorageService.getValidVideos();
        if (!isMounted) return;

        if (validCaptures.length > 0) {
          const restoredCaptures: SessionCapture[] = validCaptures.map(c => ({
            id: c.id,
            base64: c.base64,
            title: c.title,
            timestamp: new Date(c.timestamp),
            isAddedToReport: c.isAddedToReport || false,
          }));
          setSessionCaptures(restoredCaptures);
        }

        if (validVideos.length > 0) {
          const restoredVideos: SessionVideoRecord[] = validVideos.map(v => ({
            id: v.id,
            url: URL.createObjectURL(v.blob),
            blob: v.blob,
            filename: v.filename,
            durationSeconds: v.durationSeconds,
            sizeBytes: v.sizeBytes,
            timestamp: new Date(v.timestamp),
            mimeType: v.mimeType,
            title: v.title
          }));
          setRecordedVideos(restoredVideos);
        }
      } catch (err) {
        console.warn('[CameraView] Error restoring tray media from IndexedDB:', err);
      }
    }
    loadPersistedTrayMedia();
    return () => {
      isMounted = false;
      if (feedbackTimeoutRef.current) {
        clearTimeout(feedbackTimeoutRef.current);
      }
    };
  }, []);

  const showFeedback = (text: string, duration: number = 1800, variant: 'success' | 'warning' | 'info' = 'success') => {
    if (feedbackTimeoutRef.current) {
      clearTimeout(feedbackTimeoutRef.current);
    }
    setCapturedFeedback({ text, variant });
    feedbackTimeoutRef.current = setTimeout(() => {
      setCapturedFeedback(null);
      feedbackTimeoutRef.current = null;
    }, duration);
  };

  const handleVisionFitChange = (fit: 'fit' | 'fill' | 'scope') => {
    setVisionFit(fit);
    try {
      localStorage.setItem('endoscopy_vision_fit', fit);
    } catch (e) {
      console.warn("Could not save vision fit preference", e);
    }
  };

  const getActiveFilterString = () => {
    let b = customBrightness;
    let c = customContrast;
    let s = customSaturation;
    let extra = '';

    if (activeVisionFilter === 'clarity') {
      b += 5;
      c += 22;
      s += 15;
    } else if (activeVisionFilter === 'bright') {
      b += 35;
      c += 10;
    } else if (activeVisionFilter === 'nbi') {
      // Simulated Narrow Band Imaging: highlights micro-vessels and mucosal relief
      extra = ' hue-rotate(85deg)';
      c += 35;
      s += 45;
    } else if (activeVisionFilter === 'chromo') {
      // Simulated Chromoendoscopy (Indigo Carmine / Iodine dye appearance)
      extra = ' hue-rotate(180deg)';
      c += 28;
      s += 25;
    }

    return `brightness(${b}%) contrast(${c}%) saturate(${s}%)${extra}`;
  };

  const resetFilters = () => {
    setActiveVisionFilter('none');
    setCustomBrightness(100);
    setCustomContrast(100);
    setCustomSaturation(100);
  };

  const handleMouseDownPan = (e: React.MouseEvent) => {
    if (zoomLevel <= 1) return;
    setIsDraggingPan(true);
    dragStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y };
  };

  const handleMouseMovePan = (e: React.MouseEvent) => {
    if (!isDraggingPan || zoomLevel <= 1) return;
    const maxPan = (zoomLevel - 1) * 350;
    const newX = Math.max(-maxPan, Math.min(maxPan, e.clientX - dragStartRef.current.x));
    const newY = Math.max(-maxPan, Math.min(maxPan, e.clientY - dragStartRef.current.y));
    setPanOffset({ x: newX, y: newY });
  };

  const handleMouseUpPan = () => {
    setIsDraggingPan(false);
  };

  const handleFolderImagesSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const filesArray = Array.from(files);

    filesArray.forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        const base64 = event.target?.result as string;
        if (base64) {
          const rawName = file.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
          const newCapture: SessionCapture = {
            id: `cap_folder_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            base64,
            title: rawName,
            timestamp: new Date(),
            isAddedToReport: false
          };
          setSessionCaptures(prev => [newCapture, ...prev].slice(0, 50));
          trayStorageService.saveCapture({
            id: newCapture.id,
            base64: newCapture.base64,
            title: newCapture.title,
            timestamp: newCapture.timestamp,
            isAddedToReport: false,
            patientRegNo
          });
          showFeedback(`Imported: ${file.name} to Tray`, 2200, 'success');
        }
      };
      reader.readAsDataURL(file);
    });

    e.target.value = '';
  };

  const toggleAutoDownload = (checked: boolean) => {
    setAutoDownloadToPC(checked);
    try {
      localStorage.setItem('endoscopy_auto_download_pc', String(checked));
    } catch (e) {
      console.warn("Could not save auto-download preference", e);
    }
  };

  const getSnapshotFilename = (title?: string) => {
    const cleanReg = (patientRegNo || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanName = (patientName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanTitle = (title || quickLabel || 'Snapshot').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const timeStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '_');
    
    const parts = [];
    if (cleanReg) parts.push(cleanReg);
    if (cleanName) parts.push(cleanName);
    parts.push(cleanTitle);
    parts.push(timeStr);
    
    return `${parts.join('_')}.jpg`;
  };

  // Procedure-aware quick tags
  const getQuickTags = () => {
    const isColon = procedureType.toLowerCase().includes('colon');
    const isBronch = procedureType.toLowerCase().includes('bronch');
    if (isColon) {
      return ['Rectum', 'Sigmoid Colon', 'Descending Colon', 'Transverse', 'Caecum / ICV', 'Polyp / Biopsy'];
    }
    if (isBronch) {
      return ['Vocal Cords', 'Trachea', 'Main Carina', 'RML / RLL', 'LUL / LLL', 'BAL Site'];
    }
    return ['GE Junction / Z-Line', 'Gastric Fundus', 'Antrum / Pylorus', 'Duodenal Bulb (D1)', 'Duodenum (D2)', 'Ulcer / Lesion'];
  };

  // Enumerate video devices
  const refreshDevices = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) {
        setCameraError("Media devices API not supported by this browser.");
        return;
      }
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices.filter(device => device.kind === 'videoinput');
      setDevices(videoInputs);
      if (videoInputs.length > 0) {
        const stillExists = selectedDeviceId && videoInputs.some(d => d.deviceId === selectedDeviceId);
        if (!stillExists) {
          const preferred = videoInputs.find(d => 
            d.label.toLowerCase().includes('capture') || 
            d.label.toLowerCase().includes('usb') || 
            d.label.toLowerCase().includes('hdmi') ||
            d.label.toLowerCase().includes('fhd') ||
            d.label.toLowerCase().includes('cam')
          );
          setSelectedDeviceId(preferred ? preferred.deviceId : videoInputs[0].deviceId);
        }
      } else {
        setSelectedDeviceId('');
      }
    } catch (err) {
      console.warn("Could not enumerate devices:", err);
    }
  };

  // Start Camera Stream
  const startCamera = async (deviceId?: string) => {
    setCameraError(null);
    stopCamera();

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera API is not supported in this browser or context (requires HTTPS).");
      return;
    }

    setIsConnecting(true);

    try {
      let newStream: MediaStream | null = null;
      const effectiveDeviceId = deviceId && (devices.length === 0 || devices.some(d => d.deviceId === deviceId))
        ? deviceId
        : undefined;

      // Attempt 1: Standard / preferred device constraints
      try {
        const primaryConstraints: MediaStreamConstraints = {
          video: effectiveDeviceId 
            ? { deviceId: { exact: effectiveDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } 
            : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        };
        newStream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
      } catch (firstErr: any) {
        console.warn("Primary getUserMedia attempt failed, falling back to SD constraints:", firstErr);
        // Attempt 2: Relaxed fallback constraints (crucial for USB composite/EasyCap dongles)
        try {
          const fallbackConstraints: MediaStreamConstraints = {
            video: effectiveDeviceId ? { deviceId: { ideal: effectiveDeviceId } } : true,
            audio: false
          };
          newStream = await navigator.mediaDevices.getUserMedia(fallbackConstraints);
        } catch (secondErr: any) {
          // Attempt 3: If specific deviceId failed, try any available default camera
          if (effectiveDeviceId) {
            newStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } else {
            throw secondErr;
          }
        }
      }

      setStream(newStream);
      setIsStreaming(true);

      if (videoRef.current) {
        videoRef.current.srcObject = newStream;
        await videoRef.current.play().catch(e => console.warn("Video play interrupted:", e));
      }

      await refreshDevices();
    } catch (err: any) {
      setIsStreaming(false);

      const errName = err?.name || '';
      const errMsg = String(err?.message || '').toLowerCase();
      const isDeviceInUse = errName === 'NotReadableError' || 
                            errName === 'TrackStartError' || 
                            errMsg.includes('in use') ||
                            errMsg.includes('could not start');
      const isNotFound = errName === 'NotFoundError' || 
                         errName === 'DevicesNotFoundError' || 
                         errName === 'OverconstrainedError' ||
                         errMsg.includes('not found');
      const isPermissionDenied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';

      if (isNotFound || isPermissionDenied || isDeviceInUse) {
        console.warn("Camera unavailable:", err?.message || errName);
      } else {
        console.error("Unexpected camera error:", err);
      }

      if (isPermissionDenied) {
        setCameraError("Camera permission denied. Please allow browser camera access.");
      } else if (isNotFound) {
        setCameraError("No video capture device or camera detected. Please check USB cable connection.");
        refreshDevices();
      } else if (isDeviceInUse) {
        setCameraError("Capture device is in use by another application (e.g. honestech TVR 2.5 or OBS).");
      } else {
        setCameraError(`Camera error: ${err?.message || String(err)}`);
      }
    } finally {
      setIsConnecting(false);
    }
  };

  // Stop Camera Stream
  const stopCamera = () => {
    if (isRecording) {
      stopRecording();
    }
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsStreaming(false);
  };

  // Switch device
  const handleDeviceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newId = e.target.value;
    setSelectedDeviceId(newId);
    if (isStreaming) {
      startCamera(newId);
    }
  };

  // Grab Current Raw Frame from Video (with clinical filter and digital zoom integration)
  const getRawFrameBase64 = (): string | null => {
    if (!videoRef.current || !canvasRef.current) return null;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (isMirrored) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }

    // Apply clinical filter if active
    const filterString = getActiveFilterString();
    if (filterString && filterString !== 'brightness(100%) contrast(100%) saturate(100%)') {
      ctx.filter = filterString;
    } else {
      ctx.filter = 'none';
    }

    if (zoomLevel > 1) {
      const cropW = width / zoomLevel;
      const cropH = height / zoomLevel;
      const maxPanX = (zoomLevel - 1) * (width / 2);
      const maxPanY = (zoomLevel - 1) * (height / 2);
      const normPanX = (panOffset.x / 350) * (maxPanX / zoomLevel);
      const normPanY = (panOffset.y / 350) * (maxPanY / zoomLevel);

      const srcX = Math.max(0, Math.min(width - cropW, (width - cropW) / 2 - normPanX));
      const srcY = Math.max(0, Math.min(height - cropH, (height - cropH) / 2 - normPanY));
      ctx.drawImage(video, srcX, srcY, cropW, cropH, 0, 0, width, height);
    } else {
      ctx.drawImage(video, 0, 0, width, height);
    }

    return canvas.toDataURL('image/jpeg', 0.94);
  };

  // Download specific image to PC
  const downloadSnapshot = (base64Data: string, title?: string) => {
    const filename = getSnapshotFilename(title);
    triggerLocalFileDownload(base64Data, filename);
    showFeedback(`Saved to PC: ${filename}`, 2200, 'success');
  };

  // Direct Live Frame Download to PC
  const downloadCurrentLiveFrame = () => {
    if (!isStreaming) return;
    const base64 = getRawFrameBase64();
    if (!base64) return;

    // Visual flash
    setFlashEffect(true);
    setTimeout(() => setFlashEffect(false), 200);

    const titleToUse = quickLabel.trim() || `Endoscope Capture ${sessionCaptures.length + 1}`;
    downloadSnapshot(base64, titleToUse);

    // Also add to session captures history
    const newCapture = {
      id: `cap_${Date.now()}`,
      base64,
      title: titleToUse,
      timestamp: new Date()
    };
    setSessionCaptures(prev => [newCapture, ...prev].slice(0, 10));
    trayStorageService.saveCapture({
      id: newCapture.id,
      base64: newCapture.base64,
      title: newCapture.title,
      timestamp: newCapture.timestamp,
      isAddedToReport: false,
      patientRegNo
    });
  };

  // Download all session captures
  const downloadAllSessionCaptures = () => {
    if (sessionCaptures.length === 0) return;
    sessionCaptures.forEach((cap, idx) => {
      setTimeout(() => {
        triggerLocalFileDownload(cap.base64, getSnapshotFilename(`${cap.title}_${idx + 1}`));
      }, idx * 250);
    });
    showFeedback(`Downloaded ${sessionCaptures.length} snapshots to PC`, 2500, 'success');
  };

  // Add to Report handler
  const handleAddToReport = (cap: SessionCapture) => {
    if (currentImageCount >= 4) {
      showFeedback("Report already has max 4 images", 2500, 'warning');
      return;
    }

    onCapture(cap.base64, cap.title);

    setSessionCaptures(prev => prev.map(item => item.id === cap.id ? { ...item, isAddedToReport: true } : item));
    trayStorageService.updateCapture(cap.id, { isAddedToReport: true });
    showFeedback(`Attached: ${cap.title}`, 1800, 'success');
  };

  // Remove individual snapshot from the video captures tray (TVR style removal)
  const handleRemoveFromTray = (captureId: string) => {
    haptic.delete();
    setSessionCaptures(prev => prev.filter(c => c.id !== captureId));
    trayStorageService.removeCapture(captureId);
    showFeedback("Snapshot removed from tray", 1600, 'info');
  };

  // Clear all snapshots from the tray with safe inline confirmation (no window.confirm blocked by iframes)
  const [confirmClearTray, setConfirmClearTray] = useState<boolean>(false);

  useEffect(() => {
    if (!confirmClearTray) return;
    const timer = setTimeout(() => setConfirmClearTray(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClearTray]);

  const handleClearAllTray = () => {
    if (sessionCaptures.length === 0) return;
    if (!confirmClearTray) {
      setConfirmClearTray(true);
      return;
    }
    const count = sessionCaptures.length;
    setSessionCaptures([]);
    setConfirmClearTray(false);
    trayStorageService.clearAllCaptures();
    trayStorageService.clearAllVideos();
    showFeedback(`Cleared all ${count} snapshots from tray`, 2000, 'info');
  };

  // Capture Frame handler (TVR pattern: saves to tray first, user chooses which to add to report)
  const captureFrame = (openMarkup: boolean = false) => {
    if (!isStreaming) return;

    const base64 = getRawFrameBase64();
    if (!base64) return;

    // Visual flash
    setFlashEffect(true);
    setTimeout(() => setFlashEffect(false), 200);

    const titleToUse = quickLabel.trim() || `Endoscope Capture ${sessionCaptures.length + 1}`;
    
    // Auto-save to PC Downloads if enabled
    if (autoDownloadToPC) {
      triggerLocalFileDownload(base64, getSnapshotFilename(titleToUse));
    }

    const captureId = `cap_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const newCapture: SessionCapture = {
      id: captureId,
      base64,
      title: titleToUse,
      timestamp: new Date(),
      isAddedToReport: false
    };

    setSessionCaptures(prev => [newCapture, ...prev].slice(0, 50));
    trayStorageService.saveCapture({
      id: newCapture.id,
      base64: newCapture.base64,
      title: newCapture.title,
      timestamp: newCapture.timestamp,
      isAddedToReport: false,
      patientRegNo
    });

    if (openMarkup || autoAnnotate) {
      openAnnotator(base64, titleToUse, captureId);
    } else {
      showFeedback(
        autoDownloadToPC 
          ? `Saved #${sessionCaptures.length + 1} to PC & Tray` 
          : `Snap #${sessionCaptures.length + 1} saved to Tray`,
        1600,
        'success'
      );
    }
  };

  // Open Annotation Studio for an Image
  const openAnnotator = (base64: string, title: string, captureId?: string) => {
    setEditingImage({ base64, title, captureId });
    setAnnotations([]);
    setHistory([]);
    setRedoHistory([]);
    setActiveTool('arrow');
  };

  // Snapshot Preview Navigation and Actions
  const previewIndex = previewCapture ? sessionCaptures.findIndex(c => c.id === previewCapture.id) : -1;
  const hasPrevPreview = previewIndex > 0;
  const hasNextPreview = previewIndex >= 0 && previewIndex < sessionCaptures.length - 1;

  const handlePrevPreview = () => {
    if (previewIndex > 0) {
      setPreviewCapture(sessionCaptures[previewIndex - 1]);
      setPreviewZoom(1.0);
    }
  };

  const handleNextPreview = () => {
    if (previewIndex >= 0 && previewIndex < sessionCaptures.length - 1) {
      setPreviewCapture(sessionCaptures[previewIndex + 1]);
      setPreviewZoom(1.0);
    }
  };

  const handleUpdatePreviewTitle = (newTitle: string) => {
    if (!previewCapture) return;
    const updated = { ...previewCapture, title: newTitle };
    setPreviewCapture(updated);
    setSessionCaptures(prev => prev.map(c => c.id === previewCapture.id ? { ...c, title: newTitle } : c));
  };

  const handleAddToReportFromPreview = () => {
    if (!previewCapture) return;
    handleAddToReport(previewCapture);
    setPreviewCapture(prev => prev ? { ...prev, isAddedToReport: true } : null);
  };

  const handleDeleteFromPreview = () => {
    if (!previewCapture) return;
    const idToDelete = previewCapture.id;
    if (sessionCaptures.length > 1) {
      if (hasNextPreview) {
        setPreviewCapture(sessionCaptures[previewIndex + 1]);
      } else if (hasPrevPreview) {
        setPreviewCapture(sessionCaptures[previewIndex - 1]);
      } else {
        setPreviewCapture(null);
      }
    } else {
      setPreviewCapture(null);
    }
    handleRemoveFromTray(idToDelete);
  };

  const handleMarkupFromPreview = () => {
    if (!previewCapture) return;
    const current = previewCapture;
    setPreviewCapture(null);
    openAnnotator(current.base64, current.title, current.id);
  };

  const handleDownloadFromPreview = () => {
    if (!previewCapture) return;
    downloadSnapshot(previewCapture.base64, previewCapture.title);
  };

  // ================================================================
  // CLINICAL VIDEO RECORDING & WHATSAPP SHARING ENGINE
  // ================================================================
  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const getSupportedMimeType = (): string => {
    if (typeof MediaRecorder === 'undefined') return '';
    const types = [
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=h264',
      'video/webm',
    ];
    for (const type of types) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  };

  const getVideoFilename = (title?: string, ext: string = 'mp4') => {
    const cleanReg = (patientRegNo || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanName = (patientName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanTitle = (title || quickLabel || 'Endoscopy_Video').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const timeStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '_');
    
    const parts = [];
    if (cleanReg) parts.push(cleanReg);
    if (cleanName) parts.push(cleanName);
    parts.push(cleanTitle);
    parts.push(timeStr);
    
    return `${parts.join('_')}.${ext}`;
  };

  const startRecording = () => {
    if (!stream || !isStreaming) {
      showFeedback("Start the live camera stream first", 2200, 'warning');
      return;
    }

    const mimeType = getSupportedMimeType();
    try {
      recordedChunksRef.current = [];
      const options: MediaRecorderOptions = {};
      if (mimeType) {
        options.mimeType = mimeType;
      }
      try {
        options.videoBitsPerSecond = 2500000; // 2.5 Mbps for clear mucosal pathology examination
      } catch (e) {}

      const recorder = new MediaRecorder(stream, options);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const actualMime = mimeType || recorder.mimeType || 'video/webm';
        const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: actualMime });
        const url = URL.createObjectURL(blob);
        const filename = getVideoFilename(quickLabel || 'Endoscopy_Clip', ext);

        const newVideoRecord: SessionVideoRecord = {
          id: `vid_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          url,
          blob,
          filename,
          durationSeconds: recordingDuration,
          sizeBytes: blob.size,
          timestamp: new Date(),
          mimeType: actualMime,
          title: quickLabel ? `${quickLabel} Video Clip` : `Clinical Video #${recordedVideos.length + 1}`
        };

        setRecordedVideos(prev => [newVideoRecord, ...prev]);
        trayStorageService.saveVideo({
          id: newVideoRecord.id,
          blob,
          filename,
          durationSeconds: recordingDuration,
          sizeBytes: blob.size,
          timestamp: newVideoRecord.timestamp,
          mimeType: actualMime,
          title: newVideoRecord.title
        });
        setActiveVideoModal(newVideoRecord);
        showFeedback(`Video recorded (${formatDuration(recordingDuration)})`, 2600, 'success');
        setIsRecording(false);
        setIsRecordingPaused(false);
        setRecordingDuration(0);
      };

      recorder.start(1000); // collect chunk every 1 sec
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setIsRecordingPaused(false);
      setRecordingDuration(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration(prev => {
          if (prev >= 900) { // Safety ceiling: 15 minutes max
            stopRecording();
            return prev;
          }
          return prev + 1;
        });
      }, 1000);

      showFeedback("Recording started — Click STOP when finished", 2200, 'info');
    } catch (err: any) {
      console.error("Failed to start MediaRecorder:", err);
      showFeedback(`Could not record: ${err.message || 'MediaRecorder unsupported'}`, 3000, 'warning');
    }
  };

  const stopRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {
        console.warn("Error stopping recorder:", e);
      }
    }
  };

  const togglePauseRecording = () => {
    if (!mediaRecorderRef.current || !isRecording) return;
    if (mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.pause();
      setIsRecordingPaused(true);
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      showFeedback("Recording Paused", 1400, 'info');
    } else if (mediaRecorderRef.current.state === 'paused') {
      mediaRecorderRef.current.resume();
      setIsRecordingPaused(false);
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);
      showFeedback("Recording Resumed", 1400, 'info');
    }
  };

  const shareVideoToWhatsApp = async (videoItem: SessionVideoRecord) => {
    const patientDesc = patientName ? `${patientName} (Reg: ${patientRegNo || 'N/A'})` : (patientRegNo || 'Endoscopy Patient');
    const shareTitle = `Endoscopy Video - ${patientDesc}`;
    const shareText = `Clinical Endoscopy Video Clip\nPatient: ${patientDesc}\nProcedure: ${procedureType}\nRecorded: ${new Date(videoItem.timestamp).toLocaleString()}\nDuration: ${formatDuration(videoItem.durationSeconds)}`;

    // Method 1: Web Share API with actual video file (Mobile Chrome / Safari / Edge)
    if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
      try {
        const file = new File([videoItem.blob], videoItem.filename, { type: videoItem.mimeType });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: shareTitle,
            text: shareText
          });
          showFeedback("Video shared successfully", 2500, 'success');
          return;
        }
      } catch (err: any) {
        if (err.name === 'AbortError') return;
        console.warn("Web Share with files failed, falling back to download + WhatsApp link:", err);
      }
    }

    // Method 2: Auto-download file + Open WhatsApp web/app with pre-filled message
    triggerLocalFileDownload(videoItem.url, videoItem.filename);
    
    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(
      `*Clinical Endoscopy Video Note*\nPatient: ${patientDesc}\nProcedure: ${procedureType}\nClip: ${videoItem.title} (${formatDuration(videoItem.durationSeconds)}, ${formatFileSize(videoItem.sizeBytes)})\nDate: ${new Date(videoItem.timestamp).toLocaleString()}\n\n(Video clip downloaded to your device Downloads folder. Please attach it to this WhatsApp chat.)`
    )}`;
    
    const a = document.createElement('a');
    a.href = waUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    showFeedback("Video downloaded & WhatsApp opened", 2800, 'success');
  };

  const handleDeleteVideo = (videoId: string) => {
    haptic.delete();
    const vid = recordedVideos.find(v => v.id === videoId);
    if (vid?.url) {
      try { URL.revokeObjectURL(vid.url); } catch (e) {}
    }
    setRecordedVideos(prev => prev.filter(v => v.id !== videoId));
    trayStorageService.removeVideo(videoId);
    if (activeVideoModal?.id === videoId) {
      setActiveVideoModal(null);
    }
    showFeedback("Video clip removed", 1600, 'info');
  };

  // Cleanup active video recording timers on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch (e) {}
      }
    };
  }, []);

  // Keyboard shortcut listener (Spacebar, F2, R for record, +, -, 0, T, Escape/Arrows for preview)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingImage) return;

      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      // Video Review Modal Escape
      if (activeVideoModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setActiveVideoModal(null);
          return;
        }
      }

      // Preview Modal keyboard navigation
      if (previewCapture) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPreviewCapture(null);
          setPreviewZoom(1.0);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (previewIndex > 0) {
            setPreviewCapture(sessionCaptures[previewIndex - 1]);
            setPreviewZoom(1.0);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (previewIndex >= 0 && previewIndex < sessionCaptures.length - 1) {
            setPreviewCapture(sessionCaptures[previewIndex + 1]);
            setPreviewZoom(1.0);
          }
          return;
        }
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          setPreviewZoom(prev => Math.min(3.0, Number((prev + 0.25).toFixed(2))));
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          setPreviewZoom(prev => Math.max(1.0, Number((prev - 0.25).toFixed(2))));
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          setPreviewZoom(1.0);
          return;
        }
      }

      // Video recording shortcut: 'r' or 'R'
      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !previewCapture && !activeVideoModal && isStreaming) {
        e.preventDefault();
        if (isRecording) {
          stopRecording();
        } else {
          startRecording();
        }
        return;
      }

      if ((e.code === 'Space' || e.key === 'F2') && isStreaming) {
        e.preventDefault();
        captureFrame(false);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoomLevel(prev => Math.min(3.0, Number((prev + 0.25).toFixed(2))));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoomLevel(prev => {
          const next = Math.max(1.0, Number((prev - 0.25).toFixed(2)));
          if (next === 1.0) setPanOffset({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === '0') {
        e.preventDefault();
        setZoomLevel(1.0);
        setPanOffset({ x: 0, y: 0 });
      } else if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey) {
        setIsTheaterMode(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isStreaming, maxImagesReached, quickLabel, currentImageCount, isMirrored, editingImage, previewCapture, previewIndex, sessionCaptures, autoAnnotate, zoomLevel, panOffset, isRecording, activeVideoModal]);

  // Fullscreen change listener to sync state with Escape / browser actions
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  useEffect(() => {
    refreshDevices();
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (mediaDevices?.addEventListener) {
      mediaDevices.addEventListener('devicechange', refreshDevices);
    }
    return () => {
      if (mediaDevices?.removeEventListener) {
        mediaDevices.removeEventListener('devicechange', refreshDevices);
      }
      stopCamera();
    };
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      if (containerRef.current.requestFullscreen) {
        containerRef.current.requestFullscreen().catch((err) => {
          console.warn("Fullscreen request error, falling back to Theater Mode:", err);
          setIsTheaterMode(true);
        });
      } else {
        setIsTheaterMode(true);
      }
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.warn("Exit fullscreen error:", err));
      }
      setIsFullscreen(false);
    }
  };

  // ----------------------------------------------------
  // ANNOTATION DRAWING ENGINE
  // ----------------------------------------------------

  const redrawAnnotationCanvas = (previewItem?: AnnotationItem | null) => {
    const canvas = annotationCanvasRef.current;
    if (!canvas || !editingImage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Load background image
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      // Render all saved annotations
      const allItems = previewItem ? [...(annotations || []).filter(Boolean), previewItem] : (annotations || []).filter(Boolean);
      allItems.forEach(item => {
        if (item) renderAnnotationItem(ctx, item);
      });
    };
    img.src = editingImage.base64;
  };

  useEffect(() => {
    if (editingImage && annotationCanvasRef.current) {
      const img = new Image();
      img.onload = () => {
        const canvas = annotationCanvasRef.current;
        if (canvas) {
          canvas.width = img.width || 1280;
          canvas.height = img.height || 720;
          redrawAnnotationCanvas();
        }
      };
      img.src = editingImage.base64;
    }
  }, [editingImage, annotations]);

  const renderAnnotationItem = (ctx: CanvasRenderingContext2D, item: AnnotationItem | null | undefined) => {
    if (!item) return;
    const safeColor = item.color || '#ef4444';
    ctx.save();
    ctx.strokeStyle = safeColor;
    ctx.fillStyle = safeColor;
    ctx.lineWidth = item.lineWidth || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.type === 'pen' && item.points && item.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(item.points[0].x, item.points[0].y);
      for (let i = 1; i < item.points.length; i++) {
        ctx.lineTo(item.points[i].x, item.points[i].y);
      }
      ctx.stroke();
    } else if (item.type === 'arrow' && item.startX !== undefined && item.startY !== undefined && item.endX !== undefined && item.endY !== undefined) {
      // Draw arrow shaft
      ctx.beginPath();
      ctx.moveTo(item.startX, item.startY);
      ctx.lineTo(item.endX, item.endY);
      ctx.stroke();

      // Draw arrowhead at endX, endY
      const angle = Math.atan2(item.endY - item.startY, item.endX - item.startX);
      const headlen = (item.lineWidth || 3) * 4 + 10;
      ctx.beginPath();
      ctx.moveTo(item.endX, item.endY);
      ctx.lineTo(
        item.endX - headlen * Math.cos(angle - Math.PI / 6),
        item.endY - headlen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        item.endX - headlen * Math.cos(angle + Math.PI / 6),
        item.endY - headlen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    } else if (item.type === 'circle' && item.startX !== undefined && item.startY !== undefined && item.endX !== undefined && item.endY !== undefined) {
      const radiusX = Math.abs(item.endX - item.startX) / 2;
      const radiusY = Math.abs(item.endY - item.startY) / 2;
      const centerX = Math.min(item.startX, item.endX) + radiusX;
      const centerY = Math.min(item.startY, item.endY) + radiusY;

      ctx.beginPath();
      ctx.ellipse(centerX, centerY, Math.max(radiusX, 5), Math.max(radiusY, 5), 0, 0, 2 * Math.PI);
      ctx.stroke();

      // Soft semi-transparent highlight inside ring
      ctx.fillStyle = `${safeColor}22`;
      ctx.fill();
    } else if (item.type === 'caliper' && item.startX !== undefined && item.startY !== undefined && item.endX !== undefined && item.endY !== undefined) {
      // Measurement Caliper Line
      ctx.beginPath();
      ctx.moveTo(item.startX, item.startY);
      ctx.lineTo(item.endX, item.endY);
      ctx.stroke();

      // End tick marks
      const angle = Math.atan2(item.endY - item.startY, item.endX - item.startX);
      const perp = angle + Math.PI / 2;
      const tickLen = 12;

      ctx.beginPath();
      ctx.moveTo(item.startX - tickLen * Math.cos(perp), item.startY - tickLen * Math.sin(perp));
      ctx.lineTo(item.startX + tickLen * Math.cos(perp), item.startY + tickLen * Math.sin(perp));
      ctx.moveTo(item.endX - tickLen * Math.cos(perp), item.endY - tickLen * Math.sin(perp));
      ctx.lineTo(item.endX + tickLen * Math.cos(perp), item.endY + tickLen * Math.sin(perp));
      ctx.stroke();

      // Label background & text
      const midX = (item.startX + item.endX) / 2;
      const midY = (item.startY + item.endY) / 2;
      const label = item.text || caliperDistance || '10mm';
      ctx.font = 'bold 16px sans-serif';
      const textWidth = ctx.measureText(label).width;

      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(midX - textWidth / 2 - 8, midY - 14, textWidth + 16, 26, 6);
      ctx.fill();
      ctx.strokeStyle = safeColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, midX, midY);
    } else if (item.type === 'stamp' && item.startX !== undefined && item.startY !== undefined) {
      const stampMeta = CLINICAL_STAMPS.find(s => s.id === item.stampType) || CLINICAL_STAMPS[0];
      const label = item.text || stampMeta.label;

      ctx.font = 'bold 16px sans-serif';
      const textWidth = ctx.measureText(label).width;
      const padding = 10;
      const boxW = textWidth + padding * 2;
      const boxH = 32;
      const boxX = item.startX - boxW / 2;
      const boxY = item.startY - boxH / 2;

      // Drop shadow for clinical clarity
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;

      ctx.fillStyle = stampMeta.bg;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 8);
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, item.startX, item.startY);
    } else if (item.type === 'text' && item.startX !== undefined && item.startY !== undefined) {
      const label = item.text || 'Clinical Note';
      ctx.font = 'bold 18px sans-serif';
      const textWidth = ctx.measureText(label).width;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.roundRect(item.startX - 6, item.startY - 22, textWidth + 12, 30, 6);
      ctx.fill();
      ctx.strokeStyle = safeColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = safeColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, item.startX, item.startY - 18);
    }

    ctx.restore();
  };

  // Convert mouse / touch coordinates to canvas internal pixel coordinates
  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = annotationCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  };

  const handleStartDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!editingImage) return;
    const coords = getCanvasCoords(e);
    isDrawingRef.current = true;

    if (activeTool === 'stamp') {
      const stampMeta = CLINICAL_STAMPS.find(s => s.id === selectedStamp) || CLINICAL_STAMPS[0];
      const newItem: AnnotationItem = {
        id: `ann_${Date.now()}`,
        type: 'stamp',
        color: stampMeta.bg,
        lineWidth,
        startX: coords.x,
        startY: coords.y,
        stampType: selectedStamp,
        text: stampMeta.label
      };
      setHistory(prev => [...prev, annotations]);
      setRedoHistory([]);
      setAnnotations(prev => [...prev, newItem]);
      isDrawingRef.current = false;
      return;
    }

    if (activeTool === 'text') {
      const promptText = customTextPrompt.trim() || prompt("Enter clinical text callout:", "Lesion noted") || "";
      if (!promptText) {
        isDrawingRef.current = false;
        return;
      }
      const newItem: AnnotationItem = {
        id: `ann_${Date.now()}`,
        type: 'text',
        color: activeColor,
        lineWidth,
        startX: coords.x,
        startY: coords.y,
        text: promptText
      };
      setHistory(prev => [...prev, annotations]);
      setRedoHistory([]);
      setAnnotations(prev => [...prev, newItem]);
      isDrawingRef.current = false;
      return;
    }

    const newItem: AnnotationItem = {
      id: `ann_${Date.now()}`,
      type: activeTool,
      color: activeColor,
      lineWidth,
      startX: coords.x,
      startY: coords.y,
      endX: coords.x,
      endY: coords.y,
      points: activeTool === 'pen' ? [coords] : undefined,
      text: activeTool === 'caliper' ? caliperDistance : undefined
    };

    currentItemRef.current = newItem;
  };

  const handleMoveDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !currentItemRef.current) return;
    const coords = getCanvasCoords(e);

    if (currentItemRef.current.type === 'pen') {
      currentItemRef.current.points?.push(coords);
    } else {
      currentItemRef.current.endX = coords.x;
      currentItemRef.current.endY = coords.y;
    }

    redrawAnnotationCanvas(currentItemRef.current);
  };

  const handleEndDraw = () => {
    if (!isDrawingRef.current || !currentItemRef.current) return;
    isDrawingRef.current = false;

    setHistory(prev => [...prev, annotations]);
    setRedoHistory([]);
    setAnnotations(prev => [...prev, currentItemRef.current!]);
    currentItemRef.current = null;
  };

  const handleUndo = () => {
    if (history.length === 0 && annotations.length === 0) return;
    
    if (history.length > 0) {
      const previousState = history[history.length - 1];
      setRedoHistory(prev => [...prev, annotations]);
      setAnnotations(previousState);
      setHistory(prev => prev.slice(0, prev.length - 1));
    } else if (annotations.length > 0) {
      setRedoHistory(prev => [...prev, annotations]);
      setAnnotations([]);
    }
  };

  const handleRedo = () => {
    if (redoHistory.length === 0) return;
    const nextState = redoHistory[redoHistory.length - 1];
    setHistory(prev => [...prev, annotations]);
    setAnnotations(nextState);
    setRedoHistory(prev => prev.slice(0, prev.length - 1));
  };

  const handleClearAll = () => {
    if (annotations.length === 0) return;
    setHistory(prev => [...prev, annotations]);
    setRedoHistory([]);
    setAnnotations([]);
  };

  // Keyboard shortcut listener inside the Annotator Studio (Undo: Ctrl+Z / Cmd+Z, Redo: Ctrl+Y / Ctrl+Shift+Z / Cmd+Shift+Z)
  useEffect(() => {
    if (!editingImage) return;

    const handleAnnotatorKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditingImage(null);
      }
    };

    window.addEventListener('keydown', handleAnnotatorKeyDown);
    return () => window.removeEventListener('keydown', handleAnnotatorKeyDown);
  }, [editingImage, annotations, history, redoHistory]);

  const handleSaveAnnotatedImage = (addToReport: boolean = true) => {
    const canvas = annotationCanvasRef.current;
    if (!canvas || !editingImage) return;

    const finalBase64 = canvas.toDataURL('image/jpeg', 0.94);
    const titleToUse = editingImage.title || 'Marked Endoscopy Image';

    if (autoDownloadToPC) {
      triggerLocalFileDownload(finalBase64, getSnapshotFilename(titleToUse));
    }

    const targetId = editingImage.captureId || `cap_annotated_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const newCapture: SessionCapture = {
      id: targetId,
      base64: finalBase64,
      title: titleToUse,
      timestamp: new Date(),
      isAddedToReport: false
    };

    // Update in session captures tray
    setSessionCaptures(prev => {
      const exists = prev.some(c => c.id === targetId);
      if (exists) {
        return prev.map(c => c.id === targetId ? newCapture : c);
      }
      return [newCapture, ...prev].slice(0, 50);
    });

    trayStorageService.saveCapture({
      id: targetId,
      base64: finalBase64,
      title: titleToUse,
      timestamp: newCapture.timestamp,
      isAddedToReport: addToReport && currentImageCount < 4,
      patientRegNo
    });

    if (addToReport) {
      if (currentImageCount >= 4) {
        showFeedback("Report has max 4 images — saved to Tray", 2500, 'warning');
      } else {
        onCapture(finalBase64, titleToUse);
        setSessionCaptures(prev => prev.map(c => c.id === targetId ? { ...c, isAddedToReport: true } : c));
        showFeedback(`Attached Annotated: ${titleToUse}`, 2000, 'success');
      }
    } else {
      showFeedback(`Annotated saved to Tray`, 1800, 'success');
    }

    setEditingImage(null);
    setAnnotations([]);
  };

  const handleDownloadAnnotatedOnly = () => {
    const canvas = annotationCanvasRef.current;
    if (!canvas || !editingImage) return;

    const finalBase64 = canvas.toDataURL('image/jpeg', 0.94);
    downloadSnapshot(finalBase64, editingImage.title || 'Marked_Snapshot');
  };

  return (
    <div 
      ref={containerRef}
      id="endoscopy-camera-view"
      className={`bg-slate-900 border border-slate-700/60 shadow-2xl text-white flex flex-col transition-all relative ${
        isFullscreen || isTheaterMode 
          ? 'fixed inset-0 z-50 rounded-none border-0 w-screen h-screen' 
          : 'rounded-2xl overflow-hidden'
      }`}
    >
      {/* Header Bar - Clinical Endoscopy Vision Controls */}
      <div className="bg-slate-950/90 px-3 py-2 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2 text-xs">
        {/* Left: Feed Status & Device Selector */}
        <div className="flex items-center space-x-2">
          <div className={`w-2.5 h-2.5 rounded-full ${isStreaming ? 'bg-emerald-500 animate-pulse' : 'bg-slate-500'}`} />
          <Video className="w-4 h-4 text-indigo-400" />
          {isStreaming && (
            <span className="bg-emerald-950/80 text-emerald-400 border border-emerald-500/30 text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider">
              HD LIVE
            </span>
          )}

          {devices.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={handleDeviceChange}
              className="bg-slate-800 text-slate-200 border border-slate-700 rounded-lg text-[10px] font-bold px-2 py-1 outline-none focus:border-indigo-500 cursor-pointer max-w-[130px] truncate"
              title="Select Video Capture Source"
            >
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Camera Source ${i + 1}`}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Center: Vision Modes, Zoom & Clinical Vision Filters */}
        {isStreaming && (
          <div className="flex items-center space-x-1.5 flex-wrap gap-1">
            {/* Vision Fit / Aspect Mode (Fit vs Widescreen Fill vs Scope Circle) */}
            <div className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-800" title="Aspect Ratio & Viewport Fit">
              <button
                type="button"
                onClick={() => handleVisionFitChange('fit')}
                className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all cursor-pointer ${
                  visionFit === 'fit' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Fit Standard 4:3 Aspect (Untouched Camera Feed)"
              >
                Fit 4:3
              </button>
              <button
                type="button"
                onClick={() => handleVisionFitChange('fill')}
                className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all cursor-pointer ${
                  visionFit === 'fill' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Widescreen Vision Fill (Covers laptop/PC screen without black sidebars)"
              >
                Wide Fill
              </button>
              <button
                type="button"
                onClick={() => handleVisionFitChange('scope')}
                className={`px-2 py-0.5 text-[9px] font-bold rounded transition-all cursor-pointer ${
                  visionFit === 'scope' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Circular Endoscope Lens Mask (Focus on lumen center)"
              >
                Scope Lens
              </button>
            </div>

            {/* Digital Zoom Controls */}
            <div className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[9px]">
              <button
                type="button"
                onClick={() => setZoomLevel(prev => {
                  const next = Math.max(1.0, Number((prev - 0.25).toFixed(2)));
                  if (next === 1.0) setPanOffset({ x: 0, y: 0 });
                  return next;
                })}
                disabled={zoomLevel <= 1.0}
                className="p-1 hover:text-white text-slate-400 disabled:opacity-40 cursor-pointer"
                title="Zoom Out (-)"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (zoomLevel > 1.0) {
                    setZoomLevel(1.0);
                    setPanOffset({ x: 0, y: 0 });
                  } else {
                    setZoomLevel(1.5);
                  }
                }}
                className={`px-1 font-mono font-bold cursor-pointer transition-colors ${
                  zoomLevel > 1 ? 'text-amber-300' : 'text-slate-300 hover:text-white'
                }`}
                title="Click to toggle 1.0x / 1.5x zoom (Shortcut: 0 to reset)"
              >
                {zoomLevel.toFixed(1)}x
              </button>
              <button
                type="button"
                onClick={() => setZoomLevel(prev => Math.min(3.0, Number((prev + 0.25).toFixed(2))))}
                disabled={zoomLevel >= 3.0}
                className="p-1 hover:text-white text-slate-400 disabled:opacity-40 cursor-pointer"
                title="Zoom In (+)"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>

            {/* Clinical Vision Filters Popover Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowVisionSettings(prev => !prev)}
                className={`px-2 py-1 rounded-lg border text-[9px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                  activeVisionFilter !== 'none' || customBrightness !== 100 || customContrast !== 100
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-300 shadow-sm'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
                title="Endoscopic Vision Tuning: Clarity, Brightness, Simulated NBI"
              >
                <SlidersHorizontal className="w-3 h-3 text-indigo-400" />
                <span className="hidden sm:inline">Vision Tuning</span>
                {activeVisionFilter !== 'none' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                )}
              </button>

              {/* Vision Tuning Popover Panel */}
              {showVisionSettings && (
                <div className="absolute right-0 top-full mt-1.5 w-72 bg-slate-950 border border-slate-700 rounded-xl p-3 shadow-2xl z-50 text-slate-200 animate-in fade-in slide-in-from-top-1 duration-150">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-indigo-400" />
                      Clinical Vision Filters
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowVisionSettings(false)}
                      className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Filter Presets */}
                  <div className="grid grid-cols-2 gap-1.5 my-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveVisionFilter('none')}
                      className={`px-2 py-1.5 rounded-lg text-[9px] font-bold text-left border cursor-pointer transition-all ${
                        activeVisionFilter === 'none'
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-850'
                      }`}
                    >
                      Natural / Raw
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveVisionFilter('clarity')}
                      className={`px-2 py-1.5 rounded-lg text-[9px] font-bold text-left border cursor-pointer transition-all ${
                        activeVisionFilter === 'clarity'
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-850'
                      }`}
                      title="Sharpen Mucosal Edges and Folds"
                    >
                      High Clarity
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveVisionFilter('bright')}
                      className={`px-2 py-1.5 rounded-lg text-[9px] font-bold text-left border cursor-pointer transition-all ${
                        activeVisionFilter === 'bright'
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-850'
                      }`}
                      title="+35% Brightness for Dark Cavities"
                    >
                      Bright Cavity
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveVisionFilter('nbi')}
                      className={`px-2 py-1.5 rounded-lg text-[9px] font-bold text-left border cursor-pointer transition-all ${
                        activeVisionFilter === 'nbi'
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-slate-900 text-emerald-300 border-slate-800 hover:bg-slate-850'
                      }`}
                      title="Simulated Narrow Band Imaging for Microvessels"
                    >
                      Simulated NBI
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveVisionFilter('chromo')}
                      className={`col-span-2 px-2 py-1.5 rounded-lg text-[9px] font-bold text-left border cursor-pointer transition-all ${
                        activeVisionFilter === 'chromo'
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-900 text-indigo-300 border-slate-800 hover:bg-slate-850'
                      }`}
                      title="Indigo Carmine / Chromoendoscopy Contrast"
                    >
                      Chromo Surface Dye
                    </button>
                  </div>

                  {/* Fine Tuning Sliders */}
                  <div className="space-y-2 pt-2 border-t border-slate-800 text-[9px]">
                    <div>
                      <div className="flex justify-between text-slate-400 font-bold mb-1">
                        <span>Brightness</span>
                        <span className="font-mono">{customBrightness}%</span>
                      </div>
                      <input
                        type="range"
                        min="70"
                        max="160"
                        value={customBrightness}
                        onChange={(e) => setCustomBrightness(Number(e.target.value))}
                        className="w-full accent-indigo-500 h-1 bg-slate-800 rounded cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-400 font-bold mb-1">
                        <span>Contrast</span>
                        <span className="font-mono">{customContrast}%</span>
                      </div>
                      <input
                        type="range"
                        min="70"
                        max="160"
                        value={customContrast}
                        onChange={(e) => setCustomContrast(Number(e.target.value))}
                        className="w-full accent-indigo-500 h-1 bg-slate-800 rounded cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="pt-2.5 mt-2.5 border-t border-slate-800 flex justify-between">
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="text-[9px] text-slate-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Reset to Natural
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowVisionSettings(false)}
                      className="px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-[9px] font-bold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Right: Mirror, Theater, Fullscreen, Stream Toggle */}
        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={() => setIsMirrored(!isMirrored)}
            className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
              isMirrored 
                ? 'bg-indigo-600/30 border-indigo-500 text-indigo-300' 
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Mirror Video Feed"
          >
            <FlipHorizontal className="w-3.5 h-3.5" />
          </button>

          {/* In-Browser Theater Mode (Maximize in Window without browser permission dialog) */}
          <button
            type="button"
            onClick={() => setIsTheaterMode(!isTheaterMode)}
            className={`p-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
              isTheaterMode 
                ? 'bg-indigo-600 border-indigo-400 text-white shadow-md' 
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300 hover:text-white'
            }`}
            title={isTheaterMode ? "Exit Theater Mode (T)" : "Theater Mode Vision (T)"}
          >
            <Tv className="w-3.5 h-3.5" />
          </button>

          {/* Hardware Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-slate-300 hover:text-white transition-all cursor-pointer"
            title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Live Feed (F)"}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          {isStreaming ? (
            <button
              type="button"
              id="camera-stop-feed-btn"
              onClick={stopCamera}
              className="p-1.5 bg-rose-900/40 hover:bg-rose-800/70 text-rose-300 border border-rose-700/60 rounded-lg text-xs font-bold transition-all flex items-center justify-center cursor-pointer active:scale-95"
              title="Stop Live Camera Stream"
              aria-label="Stop Live Camera Stream"
            >
              <VideoOff className="w-3.5 h-3.5 text-rose-300" />
            </button>
          ) : (
            <button
              type="button"
              id="camera-start-feed-btn"
              onClick={() => startCamera(selectedDeviceId)}
              className="p-1.5 bg-emerald-600/30 hover:bg-emerald-600/60 text-emerald-300 border border-emerald-500/60 rounded-lg text-xs font-bold transition-all flex items-center justify-center cursor-pointer active:scale-95 shadow-sm"
              title="Start Live Camera Feed"
              aria-label="Start Live Camera Feed"
            >
              <Video className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
            </button>
          )}
        </div>
      </div>

      {/* Video Stream Stage - Fully Responsive & Height Scaled */}
      <div 
        onMouseDown={handleMouseDownPan}
        onMouseMove={handleMouseMovePan}
        onMouseUp={handleMouseUpPan}
        onMouseLeave={handleMouseUpPan}
        className={`relative bg-black flex items-center justify-center overflow-hidden select-none ${
          isFullscreen || isTheaterMode 
            ? 'flex-1 min-h-0 w-full' 
            : 'aspect-video min-h-[220px] max-h-[380px] w-full'
        } ${zoomLevel > 1 ? (isDraggingPan ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{
            transform: `scale(${zoomLevel}) translate(${panOffset.x / zoomLevel}px, ${panOffset.y / zoomLevel}px) ${isMirrored ? 'scaleX(-1)' : ''}`,
            filter: getActiveFilterString(),
            transformOrigin: 'center center',
          }}
          className={`max-w-full max-h-full transition-transform duration-75 select-none pointer-events-none ${
            visionFit === 'fill' 
              ? 'w-full h-full object-cover' 
              : visionFit === 'scope'
                ? 'w-auto h-auto max-w-[92vh] max-h-[92vh] aspect-square rounded-full object-cover border-4 border-slate-800 ring-2 ring-indigo-500/30 shadow-2xl'
                : 'w-full h-full object-contain'
          } ${!isStreaming ? 'hidden' : ''}`}
        />

        {/* Digital Zoom HUD when zoomed */}
        {isStreaming && zoomLevel > 1 && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-slate-950/85 backdrop-blur-md border border-indigo-500/40 text-slate-200 px-3 py-1 rounded-full text-[11px] font-bold flex items-center gap-2 shadow-xl z-20">
            <Move className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
            <span>Digital Zoom: <strong className="text-white">{zoomLevel.toFixed(1)}x</strong> (Drag to pan)</span>
            <button
              type="button"
              onClick={() => { setZoomLevel(1.0); setPanOffset({ x: 0, y: 0 }); }}
              className="text-xs text-indigo-300 hover:text-white underline cursor-pointer ml-1 font-bold"
            >
              Reset
            </button>
          </div>
        )}

        {/* Live Video Recording HUD Badge */}
        {isRecording && (
          <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-30 flex items-center space-x-2 bg-rose-950/90 border border-rose-500/70 text-white px-3 py-1.5 rounded-full shadow-2xl backdrop-blur-md">
            <span className={`w-2.5 h-2.5 rounded-full ${isRecordingPaused ? 'bg-amber-400' : 'bg-rose-500 animate-ping'}`} />
            <span className="text-[11px] font-black uppercase font-mono tracking-wider">
              {isRecordingPaused ? 'PAUSED' : 'REC'} {formatDuration(recordingDuration)}
            </span>
            <button
              type="button"
              onClick={togglePauseRecording}
              className="p-1 hover:bg-rose-800 rounded-full text-rose-200 hover:text-white transition-colors cursor-pointer flex items-center justify-center"
              title={isRecordingPaused ? "Resume Recording" : "Pause Recording"}
            >
              {isRecordingPaused ? <Play className="w-3 h-3 fill-white" /> : <Pause className="w-3 h-3 fill-white" />}
            </button>
            <button
              type="button"
              onClick={stopRecording}
              className="p-1 hover:bg-rose-800 rounded-full text-rose-200 hover:text-white transition-colors cursor-pointer flex items-center justify-center"
              title="Stop Recording & Review"
            >
              <Square className="w-3 h-3 fill-white" />
            </button>
          </div>
        )}

        {/* Active Vision Filter Indicator */}
        {isStreaming && activeVisionFilter !== 'none' && (
          <div className="absolute top-3 left-3 bg-indigo-950/85 backdrop-blur-md border border-indigo-500/40 text-indigo-300 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-xl z-20">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            <span>
              {activeVisionFilter === 'nbi' 
                ? 'Simulated NBI (Vessels)' 
                : activeVisionFilter === 'clarity' 
                  ? 'Edge Clarity' 
                  : activeVisionFilter === 'bright' 
                    ? 'Bright Cavity' 
                    : 'Chromo Tint'}
            </span>
          </div>
        )}

        {/* Hidden Canvas for Frame Extraction */}
        <canvas ref={canvasRef} className="hidden" />

        {/* Visual Flash on snapshot */}
        {flashEffect && (
          <div className="absolute inset-0 bg-white/80 pointer-events-none z-30 animate-out fade-out duration-200" />
        )}

        {/* Top-Right Non-Blocking Toast Notification */}
        {capturedFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`${
              isFullscreen
                ? `absolute ${isRecording ? 'top-14' : 'top-3'} right-3 z-50`
                : 'fixed top-4 right-4 z-[9999]'
            } pointer-events-none max-w-xs sm:max-w-sm bg-slate-900/95 backdrop-blur-md border ${
              capturedFeedback.variant === 'warning'
                ? 'border-amber-500/60'
                : capturedFeedback.variant === 'info'
                  ? 'border-indigo-500/60'
                  : 'border-emerald-500/60'
            } text-slate-100 pl-3 pr-3.5 py-2 rounded-xl shadow-[0_10px_28px_rgba(0,0,0,0.45)] flex items-center gap-2.5 animate-in fade-in slide-in-from-right-4 duration-200 overflow-hidden`}
          >
            <div
              className={`w-1 self-stretch rounded-full shrink-0 ${
                capturedFeedback.variant === 'warning'
                  ? 'bg-amber-400'
                  : capturedFeedback.variant === 'info'
                    ? 'bg-indigo-400'
                    : 'bg-emerald-400'
              }`}
            />
            {capturedFeedback.variant === 'warning' ? (
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="text-[11px] font-bold tracking-wide text-slate-100 leading-tight">
              {capturedFeedback.text}
            </span>
          </div>
        )}

        {/* Hidden File Input for Direct Folder / honestech TVR Snapshot Import */}
        <input 
          type="file" 
          ref={folderInputRef} 
          onChange={handleFolderImagesSelect} 
          multiple 
          accept="image/*" 
          className="hidden" 
        />

        {/* Offline / Connect Prompt */}
        {!isStreaming && (
          <div className="flex flex-col items-center justify-center text-center p-5 space-y-3 z-10 max-w-lg w-full">
            {cameraError && (cameraError.includes('in use') || cameraError.includes('honestech')) ? (
              <div className="w-full bg-slate-900/95 border border-rose-500/60 rounded-2xl p-4 text-left shadow-2xl space-y-3">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center flex-shrink-0 text-rose-400">
                    <AlertCircle className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-rose-300 uppercase tracking-wider">
                      Capture Device In Use (honestech TVR 2.5 Active)
                    </h4>
                    <p className="text-[10px] text-slate-300 mt-1 leading-relaxed">
                      Windows allows only one program to use the USB video capture card at a time. Because <strong className="text-white font-bold">honestech TVR 2.5</strong> is currently open on your desktop, browser live feed access is locked.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800">
                  {/* Solution 1: Stream in Portal */}
                  <div className="bg-slate-950/80 p-3 rounded-xl border border-slate-800 flex flex-col justify-between space-y-2">
                    <div>
                      <span className="text-[9px] font-black text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        Option 1: Stream in Portal
                      </span>
                      <p className="text-[8.5px] text-slate-400 mt-1 leading-normal">
                        Close the <strong className="text-slate-200">honestech TVR 2.5</strong> window (click ✖ on its window), then click:
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startCamera(selectedDeviceId)}
                      disabled={isConnecting}
                      className="w-full py-1.5 px-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase tracking-wider rounded-lg text-[9px] flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${isConnecting ? 'animate-spin' : ''}`} />
                      <span>{isConnecting ? 'Connecting...' : 'Retry Live Video'}</span>
                    </button>
                  </div>

                  {/* Solution 2: Import from desktop folder */}
                  <div className="bg-slate-950/80 p-3 rounded-xl border border-slate-800 flex flex-col justify-between space-y-2">
                    <div>
                      <span className="text-[9px] font-black text-indigo-400 uppercase tracking-wider flex items-center gap-1">
                        <FolderOpen className="w-3 h-3 text-indigo-400" />
                        Option 2: Import Photos
                      </span>
                      <p className="text-[8.5px] text-slate-400 mt-1 leading-normal">
                        Keep honestech TVR open! Snapshots save in <strong className="text-slate-200">Desktop / Endoscopy picture</strong>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      disabled={maxImagesReached}
                      className="w-full py-1.5 px-2 bg-indigo-600 hover:bg-indigo-500 text-white font-black uppercase tracking-wider rounded-lg text-[9px] flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
                    >
                      <FolderOpen className="w-3 h-3" />
                      <span>Import From Folder</span>
                    </button>
                  </div>
                </div>

                {devices.length > 1 && (
                  <div className="flex items-center justify-between text-[9px] bg-slate-950 px-2.5 py-1.5 rounded-lg border border-slate-800">
                    <span className="text-slate-400">Other Video Input:</span>
                    <select
                      value={selectedDeviceId}
                      onChange={handleDeviceChange}
                      className="bg-slate-900 text-slate-200 border border-slate-700 rounded px-2 py-0.5 text-[9px] outline-none cursor-pointer"
                    >
                      {devices.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Device ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  id="camera-center-launch-btn"
                  onClick={() => startCamera(selectedDeviceId)}
                  disabled={isConnecting}
                  className="w-16 h-16 rounded-2xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/50 hover:border-indigo-400 text-indigo-400 hover:text-indigo-300 flex items-center justify-center transition-all cursor-pointer shadow-lg shadow-indigo-950/50 group active:scale-95 disabled:opacity-50"
                  title="Click to Open Live Camera Feed"
                  aria-label="Click to Open Live Camera Feed"
                >
                  <Camera className={`w-8 h-8 group-hover:scale-110 text-indigo-400 transition-transform duration-200 ${isConnecting ? 'animate-pulse' : ''}`} />
                </button>
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-slate-200">Endoscope Video Stream Offline</p>
                  <p className="text-[11px] text-slate-400 max-w-sm mt-1">
                    Connect your USB capture card or Olympus / Pentax video cable and click camera to start live feed.
                  </p>
                </div>

                {cameraError && (
                  <div className="bg-rose-950/70 border border-rose-500/40 text-rose-300 px-3.5 py-2 rounded-xl text-[10px] font-bold max-w-sm flex items-center justify-between gap-2 text-left">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
                      <span>{cameraError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => startCamera(selectedDeviceId)}
                      className="px-2 py-0.5 bg-rose-800 hover:bg-rose-700 text-white rounded text-[8px] uppercase tracking-wider font-bold transition-all cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    disabled={maxImagesReached}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 rounded-xl text-[9px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer shadow-sm disabled:opacity-50"
                  >
                    <FolderOpen className="w-3 h-3 text-indigo-400" />
                    <span>Import Snapshots from Desktop Folder</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Snapshot Control Bar (Visible when streaming) */}
      {isStreaming && (
        <div className="bg-slate-950 p-2.5 sm:p-3 border-t border-slate-800 flex flex-col space-y-2">
          {/* Quick Anatomical Label selector */}
          <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-thin scrollbar-thumb-slate-700">
            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 flex-shrink-0" title="Organ Label Tags">
              <Layers className="w-3 h-3 text-indigo-400" />
            </span>
            {getQuickTags().map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setQuickLabel(tag)}
                className={`flex-shrink-0 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                  quickLabel === tag
                    ? 'bg-indigo-600 text-white border-indigo-400 shadow-sm'
                    : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {tag}
              </button>
            ))}
            {quickLabel && (
              <button
                type="button"
                onClick={() => setQuickLabel('')}
                className="text-[8px] text-rose-400 hover:text-rose-300 font-bold px-1 py-0.5 rounded cursor-pointer"
                title="Clear selected tag"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>

          {/* Capture Trigger Buttons & Options */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center space-x-3 text-[10px] font-bold text-slate-400">
              <label className="flex items-center space-x-1.5 cursor-pointer select-none text-[10px] text-slate-300 hover:text-white" title="Automatically launch drawing studio after capturing">
                <input 
                  type="checkbox" 
                  checked={autoAnnotate} 
                  onChange={(e) => setAutoAnnotate(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-800 text-indigo-600 focus:ring-0 focus:ring-offset-0 w-3.5 h-3.5 cursor-pointer"
                />
                <span className="flex items-center gap-1">
                  <Edit3 className="w-3 h-3 text-indigo-400" />
                  <span>Markup</span>
                </span>
              </label>

              <label className="flex items-center space-x-1.5 cursor-pointer select-none text-[10px] text-emerald-300 hover:text-emerald-200" title="Automatically download snapshots directly to PC Downloads">
                <input 
                  type="checkbox" 
                  checked={autoDownloadToPC} 
                  onChange={(e) => toggleAutoDownload(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-800 text-emerald-500 focus:ring-0 focus:ring-offset-0 w-3.5 h-3.5 cursor-pointer"
                />
                <span className="flex items-center gap-1">
                  <HardDrive className="w-3 h-3 text-emerald-400" />
                  <span>PC Save</span>
                </span>
              </label>

              <span className="hidden md:inline-flex items-center text-[9px] text-slate-500 font-normal">
                Space/F2: Snap | R: Video REC
              </span>
            </div>

            <div className="flex items-center space-x-1.5 sm:space-x-2">
              {/* Tray Collapsible Toggle */}
              <button
                type="button"
                onClick={() => setIsTrayCollapsed(prev => !prev)}
                className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-lg text-[9px] font-bold flex items-center gap-1 transition-all cursor-pointer"
                title={isTrayCollapsed ? "Show Snapshots & Video Tray" : "Hide Tray to maximize vision space"}
              >
                <ImageIcon className="w-3 h-3 text-indigo-400" />
                <span>Tray ({sessionCaptures.length + recordedVideos.length})</span>
                {isTrayCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>

              {/* Video Recording Controls */}
              {isRecording ? (
                <div className="flex items-center space-x-1.5 bg-rose-950/90 border border-rose-500/70 p-1 rounded-xl shadow-lg">
                  <button
                    type="button"
                    onClick={togglePauseRecording}
                    className="p-1.5 sm:px-2 sm:py-1 bg-rose-900/80 hover:bg-rose-800 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
                    title={isRecordingPaused ? "Resume Recording" : "Pause Recording"}
                  >
                    {isRecordingPaused ? <Play className="w-3.5 h-3.5 fill-white" /> : <Pause className="w-3.5 h-3.5 fill-white" />}
                    <span className="hidden sm:inline text-[10px]">{isRecordingPaused ? "Resume" : "Pause"}</span>
                  </button>

                  <button
                    type="button"
                    id="stop-video-record-btn"
                    onClick={stopRecording}
                    className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-black uppercase font-mono tracking-wider flex items-center gap-1.5 transition-all shadow-md cursor-pointer active:scale-95 animate-pulse"
                    title="Stop recording and review/WhatsApp clip"
                  >
                    <Square className="w-3 h-3 fill-white" />
                    <span>STOP ({formatDuration(recordingDuration)})</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  id="start-video-record-btn"
                  onClick={startRecording}
                  className="p-2 sm:px-3 sm:py-2 bg-slate-800/95 hover:bg-rose-950/80 text-rose-400 hover:text-rose-300 rounded-xl transition-all border border-rose-500/40 hover:border-rose-400/80 shadow-md shadow-rose-950/40 cursor-pointer active:scale-95 flex items-center gap-1.5 group"
                  title="Start Clinical Video Clip Recording (Press 'R')"
                  aria-label="Record Video Clip"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 group-hover:scale-125 transition-transform animate-pulse" />
                  <Video className="w-4 h-4 text-rose-400" />
                  <span className="hidden sm:inline text-xs font-bold text-rose-200">Record Video</span>
                </button>
              )}

              {/* Direct Download Snapshot to PC Button */}
              <button
                type="button"
                id="download-live-snapshot-btn"
                onClick={downloadCurrentLiveFrame}
                className="p-2 sm:px-3 sm:py-2 bg-slate-800/95 hover:bg-slate-700 text-emerald-400 hover:text-emerald-300 rounded-xl transition-all border border-emerald-500/40 hover:border-emerald-400/70 shadow-md shadow-emerald-950/40 cursor-pointer active:scale-95 flex items-center justify-center group"
                title="Download live snapshot directly to PC"
                aria-label="Save snapshot to PC"
              >
                <Download className="w-4 h-4 group-hover:scale-110 transition-transform" />
              </button>

              {/* Capture & Markup Button */}
              <button
                type="button"
                id="capture-annotate-snapshot-btn"
                onClick={() => captureFrame(true)}
                className="p-2 sm:px-3 sm:py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition-all shadow-md shadow-indigo-900/50 cursor-pointer active:scale-95 border border-indigo-400/40 hover:border-indigo-300 flex items-center justify-center group"
                title="Snap & Draw Markers"
                aria-label="Capture and markup"
              >
                <Edit3 className="w-4 h-4 text-indigo-100 group-hover:scale-110 transition-transform" />
              </button>

              {/* Direct Quick Capture Button */}
              <button
                type="button"
                id="capture-live-snapshot-btn"
                onClick={() => captureFrame(false)}
                className="p-2 sm:px-4 sm:py-2 rounded-xl transition-all shadow-lg flex items-center justify-center cursor-pointer active:scale-95 group relative bg-gradient-to-r from-red-600 via-rose-600 to-red-600 hover:from-red-500 hover:to-rose-500 text-white border border-red-400/50 shadow-red-600/40 ring-2 ring-red-500/20 hover:ring-red-400/40"
                title="Snap photo to holding tray (Spacebar / F2)"
                aria-label="Snap photo to holding tray"
              >
                <Camera className="w-5 h-5 group-hover:scale-110 transition-transform" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* HONESTECH TVR STYLE VIDEO SNAPSHOTS TRAY (HOLDING AREA)          */}
      {/* ================================================================ */}
      {!isTrayCollapsed && (
        <div className="bg-slate-950/95 px-3 py-2 border-t border-slate-800/90 shrink-0">
          <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
            <div className="flex items-center space-x-2 flex-wrap gap-1.5">
              <div className="flex items-center space-x-1.5" title="Captures & Videos Tray">
                <ImageIcon className="w-3.5 h-3.5 text-indigo-400" />
              </div>

              {/* 24h Storage Persistence Indicator */}
              <div className="flex items-center space-x-1 px-2 py-0.5 bg-indigo-950/60 border border-indigo-500/30 rounded-md text-[9px] text-indigo-300 font-semibold" title="Snapshots stay saved in IndexedDB storage for 24 hours even if browser is refreshed">
                <Clock className="w-2.5 h-2.5 text-indigo-400 shrink-0" />
                <span>24h Auto-Retained</span>
              </div>

              {/* Tray Content Filter Tabs */}
              <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[9px] font-bold">
                <button
                  type="button"
                  onClick={() => setTrayTab('all')}
                  className={`px-2 py-0.5 rounded transition-all cursor-pointer ${
                    trayTab === 'all' 
                      ? 'bg-slate-800 text-white shadow-sm' 
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All ({sessionCaptures.length + recordedVideos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTrayTab('photos')}
                  className={`px-2 py-0.5 rounded transition-all cursor-pointer flex items-center gap-1 ${
                    trayTab === 'photos' 
                      ? 'bg-indigo-600/40 text-indigo-200 border border-indigo-500/30' 
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Photos ({sessionCaptures.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrayTab('videos')}
                  className={`px-2 py-0.5 rounded transition-all cursor-pointer flex items-center gap-1 ${
                    trayTab === 'videos' 
                      ? 'bg-rose-600/40 text-rose-200 border border-rose-500/30' 
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Film className="w-2.5 h-2.5 text-rose-400" />
                  <span>Videos ({recordedVideos.length})</span>
                </button>
              </div>

              <span className="text-[9px] text-slate-400 font-medium">
                Report: <strong className={currentImageCount >= 4 ? "text-amber-400" : "text-emerald-400"}>{currentImageCount}/4</strong>
              </span>
            </div>

            {sessionCaptures.length > 0 && (
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={downloadAllSessionCaptures}
                  className="p-1 sm:px-2 sm:py-0.5 bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-emerald-500/30 rounded-lg text-[9px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-sm"
                  title={`Download all ${sessionCaptures.length} tray snapshots to PC`}
                  aria-label="Save All to PC"
                >
                  <FolderDown className="w-3 h-3 text-emerald-400" />
                  <span>Save All ({sessionCaptures.length})</span>
                </button>

                {confirmClearTray ? (
                  <div className="flex items-center space-x-1 animate-in fade-in duration-150">
                    <button
                      type="button"
                      onClick={handleClearAllTray}
                      className="px-2 py-0.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-[9px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-md active:scale-95"
                      title="Confirm clear all snapshots"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear All?</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTray(false)}
                      className="p-1 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg text-[9px] transition-all cursor-pointer"
                      title="Cancel"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleClearAllTray}
                    className="px-2 py-0.5 bg-slate-900 hover:bg-rose-950/80 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/30 rounded-lg text-[9px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95"
                    title="Clear all snapshots from tray"
                    aria-label="Clear Tray"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Empty state guidance */}
          {sessionCaptures.length === 0 && recordedVideos.length === 0 ? (
            <div className="py-1.5 px-3 rounded-xl border border-dashed border-slate-800/80 bg-slate-900/30 flex items-center justify-start space-x-2 text-left">
              <Camera className="w-3.5 h-3.5 text-red-400 shrink-0" />
              <span className="text-[8.5px] text-slate-400 font-medium tracking-tight truncate">
                Ready for snapshots & video clips — Red Camera (Space/F2) to snap, Record Video (R) to record
              </span>
            </div>
          ) : (
            <div className="flex items-center space-x-2.5 overflow-x-auto pb-1 pt-0.5 scrollbar-thin scrollbar-thumb-slate-700">
              {/* Recorded Video Clips */}
              {(trayTab === 'all' || trayTab === 'videos') && recordedVideos.map((vid, vIdx) => (
                <div
                  key={vid.id}
                  className="shrink-0 w-34 sm:w-38 bg-slate-900/90 border border-rose-500/40 hover:border-rose-400/80 rounded-xl overflow-hidden shadow-lg p-1.5 flex flex-col space-y-1.5 transition-all ring-1 ring-rose-500/20"
                >
                  {/* Video Thumbnail with Play Overlay */}
                  <div
                    onClick={() => setActiveVideoModal(vid)}
                    className="h-16 w-full rounded-lg overflow-hidden relative bg-black border border-rose-950/80 group cursor-pointer flex items-center justify-center"
                    title="Click to play, inspect & share video via WhatsApp"
                  >
                    <video
                      src={vid.url}
                      className="w-full h-full object-cover opacity-75 group-hover:opacity-100 group-hover:scale-105 transition-all duration-200"
                      preload="metadata"
                    />
                    
                    {/* Center Play Icon Badge */}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/35 group-hover:bg-black/15 transition-colors">
                      <div className="w-7 h-7 rounded-full bg-rose-600/90 group-hover:bg-rose-500 text-white flex items-center justify-center shadow-lg transform group-hover:scale-110 transition-transform">
                        <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                      </div>
                    </div>

                    {/* Top Left Video Badge */}
                    <span className="absolute top-1 left-1 px-1 py-0.5 bg-rose-950/90 border border-rose-500/50 text-rose-300 text-[8px] font-black uppercase tracking-wider rounded flex items-center gap-0.5">
                      <Film className="w-2.5 h-2.5 text-rose-400" />
                      <span>VIDEO #{recordedVideos.length - vIdx}</span>
                    </span>

                    {/* Bottom Right Duration Badge */}
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 bg-slate-950/90 text-white text-[8px] font-mono font-bold rounded">
                      {formatDuration(vid.durationSeconds)}
                    </span>
                  </div>

                  {/* Video Title & Meta */}
                  <div className="flex items-center justify-between text-[8px] text-slate-400 font-mono px-0.5">
                    <span className="truncate max-w-[75px] text-rose-200 font-semibold" title={vid.title}>{vid.title}</span>
                    <span>{formatFileSize(vid.sizeBytes)}</span>
                  </div>

                  {/* Video Actions Row */}
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    {/* Play / Review */}
                    <button
                      type="button"
                      onClick={() => setActiveVideoModal(vid)}
                      className="flex-1 h-6 bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white border border-slate-700 hover:border-rose-500 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                      title="Play & Review Video"
                    >
                      <Play className="w-3 h-3 fill-current" />
                    </button>

                    {/* WhatsApp Share */}
                    <button
                      type="button"
                      onClick={() => shareVideoToWhatsApp(vid)}
                      className="flex-1 h-6 bg-emerald-950/70 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                      title="Share Video via WhatsApp"
                      aria-label="Share to WhatsApp"
                    >
                      <MessageCircle className="w-3 h-3 text-emerald-400" />
                    </button>

                    {/* Download Video */}
                    <button
                      type="button"
                      onClick={() => triggerLocalFileDownload(vid.url, vid.filename)}
                      className="w-6 h-6 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                      title="Download Video to Device"
                      aria-label="Download Video"
                    >
                      <FileDown className="w-3 h-3" />
                    </button>

                    {/* Delete Video */}
                    <button
                      type="button"
                      onClick={() => handleDeleteVideo(vid.id)}
                      className="w-6 h-6 bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                      title="Delete video clip"
                      aria-label="Delete video"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}

              {/* Photo Snapshots */}
              {(trayTab === 'all' || trayTab === 'photos') && sessionCaptures.map((cap, idx) => {
                const isAlreadyInReport = cap.isAddedToReport || attachedImages.some(img => img.url === cap.base64);

                return (
                  <div 
                    key={cap.id} 
                    className={`shrink-0 w-32 sm:w-36 bg-slate-900/90 border rounded-xl overflow-hidden shadow-lg p-1.5 flex flex-col space-y-1.5 transition-all ${
                      isAlreadyInReport ? 'border-emerald-500/60 ring-1 ring-emerald-500/40' : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {/* Thumbnail with Click to Preview */}
                    <div 
                      onClick={() => { setPreviewCapture(cap); setPreviewZoom(1.0); }}
                      className="h-16 w-full rounded-lg overflow-hidden relative bg-black border border-slate-800 group cursor-pointer"
                      title="Click to preview & inspect snapshot"
                    >
                      <img 
                        src={cap.base64} 
                        alt={cap.title} 
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" 
                      />
                      
                      <span className="absolute top-1 left-1 px-1 py-0.5 bg-slate-950/80 backdrop-blur-sm text-slate-300 text-[8px] font-bold rounded">
                        #{sessionCaptures.length - idx}
                      </span>

                      {isAlreadyInReport && (
                        <span className="absolute top-1 right-1 p-0.5 bg-emerald-600/95 backdrop-blur-sm text-white rounded-full flex items-center justify-center shadow-md" title="Attached to Report">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}

                      {/* Hover eye preview overlay */}
                      <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1 text-[9px] font-bold text-white backdrop-blur-[1px]">
                        <Eye className="w-3.5 h-3.5 text-indigo-300" />
                        <span>Preview</span>
                      </div>
                    </div>

                    {/* Timestamp & Label */}
                    <div className="flex items-center justify-between text-[8px] text-slate-400 font-mono px-0.5">
                      <span className="truncate max-w-[70px]" title={cap.title}>{cap.title}</span>
                      <span>{new Date(cap.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>

                    {/* Actions Row with Preview Eye button */}
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      {/* Preview button */}
                      <button
                        type="button"
                        onClick={() => { setPreviewCapture(cap); setPreviewZoom(1.0); }}
                        className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white border border-slate-700 hover:border-indigo-500 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                        title="Preview & Inspect"
                        aria-label="Preview snapshot"
                      >
                        <Eye className="w-3 h-3" />
                      </button>

                      {/* Add to Report button */}
                      {isAlreadyInReport ? (
                        <div 
                          className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 rounded-lg flex items-center justify-center cursor-default"
                          title="Attached in report"
                        >
                          <Check className="w-3 h-3 text-emerald-400 stroke-[2.5]" />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddToReport(cap)}
                          disabled={currentImageCount >= 4}
                          className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg flex items-center justify-center transition-all cursor-pointer shadow-sm disabled:opacity-40"
                          title="Attach to Report"
                          aria-label="Add to Report"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Download button */}
                      <button
                        type="button"
                        onClick={() => downloadSnapshot(cap.base64, cap.title)}
                        className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                        title="Download to PC"
                        aria-label="Download snapshot"
                      >
                        <FileDown className="w-3 h-3" />
                      </button>

                      {/* Edit Markup button */}
                      <button
                        type="button"
                        onClick={() => openAnnotator(cap.base64, cap.title, cap.id)}
                        className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-slate-700 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                        title="Edit / Draw markers"
                        aria-label="Markup snapshot"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>

                      {/* Remove button */}
                      <button
                        type="button"
                        onClick={() => handleRemoveFromTray(cap.id)}
                        className="w-5.5 h-5.5 sm:w-6 sm:h-6 bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                        title="Remove snapshot from tray"
                        aria-label="Remove snapshot"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* CLINICAL ANNOTATION & MARKER STUDIO MODAL / OVERLAY             */}
      {/* ---------------------------------------------------------------- */}
      {editingImage && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-5xl max-h-[96vh] flex flex-col shadow-2xl overflow-hidden text-slate-200">
            
            {/* Modal Header */}
            <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center space-x-2.5">
                <div className="w-7 h-7 rounded-lg bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
                  <Pencil className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                    Clinical Snapshot Annotation & Marker Studio
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    Add lesion arrows, Paris polyp rings, biopsy stamps, or millimeter calipers
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingImage(null)}
                  className="p-1.5 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-all"
                  title="Close Studio"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Toolbar Row */}
            <div className="bg-slate-950/60 px-4 py-2 border-b border-slate-800/80 flex items-center justify-between flex-wrap gap-3 text-xs">
              {/* Tool Selector */}
              <div className="flex items-center space-x-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveTool('arrow')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'arrow' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Arrow Pointer to Lesion"
                  aria-label="Arrow tool"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span className="hidden sm:inline">Arrow</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTool('circle')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'circle' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Circle / Highlight Ring"
                  aria-label="Circle tool"
                >
                  <Circle className="w-4 h-4" />
                  <span className="hidden sm:inline">Circle</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTool('pen')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'pen' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Freehand Pen"
                  aria-label="Freehand tool"
                >
                  <Pencil className="w-4 h-4" />
                  <span className="hidden sm:inline">Pen</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTool('stamp')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'stamp' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Clinical Stamp Marker"
                  aria-label="Stamp tool"
                >
                  <Tag className="w-4 h-4" />
                  <span className="hidden sm:inline">Stamp</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTool('caliper')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'caliper' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Measurement Caliper"
                  aria-label="Caliper tool"
                >
                  <Ruler className="w-4 h-4" />
                  <span className="hidden sm:inline">Caliper</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTool('text')}
                  className={`p-2 sm:px-2.5 sm:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTool === 'text' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Text Note Callout"
                  aria-label="Text tool"
                >
                  <Type className="w-4 h-4" />
                  <span className="hidden sm:inline">Text</span>
                </button>
              </div>

              {/* Color Palette */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[10px] font-black uppercase text-slate-400 mr-1">Color:</span>
                {CLINICAL_COLORS.map(c => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setActiveColor(c.hex)}
                    style={{ backgroundColor: c.hex }}
                    className={`w-6 h-6 rounded-full border-2 transition-transform cursor-pointer ${
                      activeColor === c.hex ? 'border-white scale-125 shadow-lg' : 'border-transparent hover:scale-110 opacity-80 hover:opacity-100'
                    }`}
                    title={c.name}
                  />
                ))}
              </div>

              {/* Line Thickness */}
              <div className="flex items-center space-x-1.5">
                <span className="text-[10px] font-black uppercase text-slate-400">Width:</span>
                {[2, 4, 6, 8].map(w => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setLineWidth(w)}
                    className={`w-6 h-6 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                      lineWidth === w 
                        ? 'bg-indigo-600 text-white border-indigo-400' 
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>

              {/* Actions: Undo / Redo / Clear */}
              <div className="flex items-center space-x-1">
                <button
                  type="button"
                  id="annotator-undo-btn"
                  onClick={handleUndo}
                  disabled={history.length === 0 && annotations.length === 0}
                  className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-slate-800 text-slate-300 rounded-lg transition-all flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed border border-slate-700/50 active:scale-95"
                  title="Undo last stroke (Ctrl+Z)"
                >
                  <Undo2 className="w-3.5 h-3.5 text-indigo-300" />
                  <span className="text-[10px] font-bold hidden sm:inline">Undo</span>
                </button>

                <button
                  type="button"
                  id="annotator-redo-btn"
                  onClick={handleRedo}
                  disabled={redoHistory.length === 0}
                  className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-slate-800 text-slate-300 rounded-lg transition-all flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed border border-slate-700/50 active:scale-95"
                  title="Redo action (Ctrl+Y or Ctrl+Shift+Z)"
                >
                  <Redo2 className="w-3.5 h-3.5 text-indigo-300" />
                  <span className="text-[10px] font-bold hidden sm:inline">Redo</span>
                </button>

                <button
                  type="button"
                  id="annotator-clear-btn"
                  onClick={handleClearAll}
                  disabled={annotations.length === 0}
                  className="p-1.5 bg-slate-800 hover:bg-rose-900/60 hover:text-rose-300 disabled:opacity-30 text-slate-300 rounded-lg transition-all cursor-pointer disabled:cursor-not-allowed border border-slate-700/50"
                  title="Clear all drawings"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Contextual Sub-Bar for Tool-Specific Options */}
            {activeTool === 'stamp' && (
              <div className="bg-slate-950/90 px-4 py-2 border-b border-slate-800 flex items-center space-x-2 overflow-x-auto scrollbar-thin">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex-shrink-0">
                  Select Stamp:
                </span>
                {CLINICAL_STAMPS.map(stamp => (
                  <button
                    key={stamp.id}
                    type="button"
                    onClick={() => setSelectedStamp(stamp.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex-shrink-0 border cursor-pointer ${
                      selectedStamp === stamp.id
                        ? 'bg-indigo-600 text-white border-indigo-400 shadow-md ring-1 ring-white/20'
                        : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700 hover:text-white'
                    }`}
                  >
                    {stamp.label}
                  </button>
                ))}
                <span className="text-[9px] text-slate-500 italic ml-2">Click on the image where you want to place the badge</span>
              </div>
            )}

            {activeTool === 'caliper' && (
              <div className="bg-slate-950/90 px-4 py-2 border-b border-slate-800 flex items-center space-x-2 text-xs">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Estimated Size / Distance:</span>
                {['5 mm', '8 mm', '10 mm', '15 mm', '20 mm', '25 mm'].map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCaliperDistance(d)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                      caliperDistance === d ? 'bg-indigo-600 text-white border-indigo-400' : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {d}
                  </button>
                ))}
                <input
                  type="text"
                  value={caliperDistance}
                  onChange={(e) => setCaliperDistance(e.target.value)}
                  placeholder="Custom size..."
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-xs text-white outline-none w-24"
                />
                <span className="text-[9px] text-slate-500 italic">Click & drag line across the lesion</span>
              </div>
            )}

            {activeTool === 'text' && (
              <div className="bg-slate-950/90 px-4 py-2 border-b border-slate-800 flex items-center space-x-2 text-xs">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Custom Text Callout:</span>
                <input
                  type="text"
                  value={customTextPrompt}
                  onChange={(e) => setCustomTextPrompt(e.target.value)}
                  placeholder="Type note (e.g. Active Oozing, LA Grade B)..."
                  className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1 text-xs text-white outline-none flex-1 max-w-md focus:border-indigo-500"
                />
                <span className="text-[9px] text-slate-500 italic">Click on image to drop note</span>
              </div>
            )}

            {/* Drawing Canvas Area */}
            <div className="flex-1 bg-black/95 flex items-center justify-center p-2 overflow-auto relative min-h-[340px]">
              <canvas
                ref={annotationCanvasRef}
                onMouseDown={handleStartDraw}
                onMouseMove={handleMoveDraw}
                onMouseUp={handleEndDraw}
                onTouchStart={handleStartDraw}
                onTouchMove={handleMoveDraw}
                onTouchEnd={handleEndDraw}
                className="max-h-[60vh] max-w-full object-contain rounded-lg shadow-2xl cursor-crosshair border border-slate-800"
              />
            </div>

            {/* Footer Row */}
            <div className="bg-slate-950 px-4 py-3 border-t border-slate-800 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center space-x-2">
                <span className="text-[10px] font-black uppercase text-slate-400">Label Title:</span>
                <input
                  type="text"
                  value={editingImage.title}
                  onChange={(e) => setEditingImage({ ...editingImage, title: e.target.value })}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white outline-none focus:border-indigo-500 w-48 sm:w-64"
                  placeholder="Image title for report..."
                />
              </div>

              <div className="flex items-center space-x-1.5 sm:space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingImage(null)}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  title="Cancel and close"
                >
                  <X className="w-4 h-4 sm:hidden" />
                  <span className="hidden sm:inline">Cancel</span>
                </button>

                <button
                  type="button"
                  id="download-annotated-image-btn"
                  onClick={handleDownloadAnnotatedOnly}
                  className="p-2 sm:px-3 sm:py-2 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-md cursor-pointer"
                  title="Download annotated drawing to PC"
                  aria-label="Download to PC"
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span className="hidden sm:inline">PC</span>
                </button>

                <button
                  type="button"
                  id="save-annotated-to-tray-btn"
                  onClick={() => handleSaveAnnotatedImage(false)}
                  className="p-2 sm:px-3.5 sm:py-2 bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-indigo-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-md cursor-pointer"
                  title="Save annotated image to bottom tray without attaching to report"
                  aria-label="Save to Tray"
                >
                  <ImageIcon className="w-4 h-4 text-indigo-400" />
                  <span className="hidden sm:inline">Tray</span>
                </button>

                <button
                  type="button"
                  id="save-annotated-image-btn"
                  onClick={() => handleSaveAnnotatedImage(true)}
                  className="px-3.5 py-2 sm:px-4 sm:py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-lg shadow-emerald-950/40 cursor-pointer active:scale-95"
                  title="Attach to patient endoscopy report"
                  aria-label="Attach to Report"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-200" />
                  <span>Report</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* FULL RESOLUTION SNAPSHOT PREVIEW & INSPECTION MODAL             */}
      {/* ---------------------------------------------------------------- */}
      {previewCapture && (() => {
        const isPreviewAttached = previewCapture.isAddedToReport || attachedImages.some(img => img.url === previewCapture.base64);

        return (
          <div 
            className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPreviewCapture(null);
                setPreviewZoom(1.0);
              }
            }}
          >
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[96vh] flex flex-col shadow-2xl overflow-hidden text-slate-200">
              
              {/* Modal Header */}
              <div className="bg-slate-950 px-4 py-2.5 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center space-x-2.5">
                  <div className="w-7 h-7 rounded-lg bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
                    <Eye className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-indigo-400">
                        Snapshot Inspection & Preview
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({previewIndex + 1} of {sessionCaptures.length})
                      </span>
                    </div>
                    <input
                      type="text"
                      value={previewCapture.title}
                      onChange={(e) => handleUpdatePreviewTitle(e.target.value)}
                      className="bg-transparent border-b border-transparent hover:border-slate-700 focus:border-indigo-500 text-xs font-bold text-white outline-none px-0.5 py-0.5 transition-colors w-48 sm:w-72"
                      title="Click to rename snapshot before adding to report"
                      placeholder="Snapshot title / organ tag..."
                    />
                  </div>
                </div>

                {/* Zoom & Close Controls */}
                <div className="flex items-center space-x-2">
                  <div className="flex items-center bg-slate-900 rounded-lg border border-slate-700 px-1 py-0.5 text-xs text-slate-300">
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(prev => Math.max(1.0, Number((prev - 0.25).toFixed(2))))}
                      disabled={previewZoom <= 1.0}
                      className="p-1 hover:text-white disabled:opacity-30 cursor-pointer"
                      title="Zoom Out (-)"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 text-[10px] font-mono font-bold text-indigo-300 min-w-[3rem] text-center">
                      {previewZoom.toFixed(2)}x
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(prev => Math.min(3.0, Number((prev + 0.25).toFixed(2))))}
                      disabled={previewZoom >= 3.0}
                      className="p-1 hover:text-white disabled:opacity-30 cursor-pointer"
                      title="Zoom In (+)"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    {previewZoom > 1.0 && (
                      <button
                        type="button"
                        onClick={() => setPreviewZoom(1.0)}
                        className="text-[9px] text-indigo-400 hover:text-white px-1.5 py-0.5 font-bold cursor-pointer"
                        title="Reset Zoom (0)"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => { setPreviewCapture(null); setPreviewZoom(1.0); }}
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg transition-all cursor-pointer"
                    title="Close Preview (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Main Image Stage with Chevrons */}
              <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden min-h-[300px] max-h-[62vh] select-none p-2">
                {/* Previous Button */}
                {hasPrevPreview && (
                  <button
                    type="button"
                    onClick={handlePrevPreview}
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-slate-900/80 hover:bg-indigo-600 text-slate-200 hover:text-white border border-slate-700 hover:border-indigo-400 backdrop-blur-sm flex items-center justify-center transition-all shadow-xl cursor-pointer"
                    title="Previous Snapshot (Left Arrow)"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                )}

                {/* Next Button */}
                {hasNextPreview && (
                  <button
                    type="button"
                    onClick={handleNextPreview}
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-slate-900/80 hover:bg-indigo-600 text-slate-200 hover:text-white border border-slate-700 hover:border-indigo-400 backdrop-blur-sm flex items-center justify-center transition-all shadow-xl cursor-pointer"
                    title="Next Snapshot (Right Arrow)"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                )}

                {/* Corner Status Badge */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-2">
                  {isPreviewAttached ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-950/85 border border-emerald-500/50 text-emerald-300 text-[10px] font-bold flex items-center gap-1 shadow-md">
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span>Included in Report</span>
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-950/80 border border-slate-700 text-slate-300 text-[10px] font-medium shadow-md">
                      In Tray (Not in report)
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full bg-slate-950/80 border border-slate-700 text-slate-400 text-[10px] font-mono">
                    {new Date(previewCapture.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                {/* Displayed Image */}
                <div className="w-full h-full flex items-center justify-center overflow-auto p-1">
                  <img
                    src={previewCapture.base64}
                    alt={previewCapture.title}
                    style={{ transform: `scale(${previewZoom})`, transformOrigin: 'center center' }}
                    className="max-h-[58vh] max-w-full object-contain rounded-lg shadow-2xl transition-transform duration-100"
                  />
                </div>
              </div>

              {/* Quick Anatomical Tags Selector */}
              <div className="bg-slate-950 px-4 py-2 border-t border-slate-800/80 flex items-center space-x-1.5 overflow-x-auto scrollbar-thin scrollbar-thumb-slate-700">
                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 flex-shrink-0" title="Quick Anatomical Tag">
                  <Layers className="w-3 h-3 text-indigo-400" />
                  <span>Tag:</span>
                </span>
                {getQuickTags().map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => handleUpdatePreviewTitle(tag)}
                    className={`flex-shrink-0 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                      previewCapture.title === tag
                        ? 'bg-indigo-600 text-white border-indigo-400 shadow-sm'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>

              {/* Action Buttons Footer */}
              <div className="bg-slate-900 px-4 py-3 border-t border-slate-800 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center space-x-2">
                  {/* Delete from Tray */}
                  <button
                    type="button"
                    onClick={handleDeleteFromPreview}
                    className="px-2.5 py-1.5 bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Remove snapshot from tray"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Delete</span>
                  </button>

                  {/* Download to PC */}
                  <button
                    type="button"
                    onClick={handleDownloadFromPreview}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Download full quality image to PC"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Download PC</span>
                  </button>

                  {/* Markup / Annotate */}
                  <button
                    type="button"
                    onClick={handleMarkupFromPreview}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-indigo-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Open drawing annotator on this image"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Markup</span>
                  </button>
                </div>

                <div className="flex items-center space-x-2">
                  {/* Add to Report / Already Added */}
                  {isPreviewAttached ? (
                    <div className="px-3.5 py-1.5 bg-emerald-950/70 border border-emerald-500/50 text-emerald-300 rounded-xl text-xs font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Attached in Report ({currentImageCount}/4)</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleAddToReportFromPreview}
                      disabled={currentImageCount >= 4}
                      className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all shadow-lg shadow-indigo-950/50 cursor-pointer active:scale-95 disabled:opacity-40"
                      title={currentImageCount >= 4 ? "Report already has maximum 4 images" : "Add this snapshot into patient report"}
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                      <span>Add to Report ({currentImageCount}/4)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => { setPreviewCapture(null); setPreviewZoom(1.0); }}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

            </div>
          </div>
        );
      })()}

      {/* ---------------------------------------------------------------- */}
      {/* CLINICAL VIDEO PLAYBACK & WHATSAPP SHARING MODAL                 */}
      {/* ---------------------------------------------------------------- */}
      {activeVideoModal && (
        <div 
          className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setActiveVideoModal(null);
            }
          }}
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[96vh] flex flex-col shadow-2xl overflow-hidden text-slate-200">
            {/* Modal Header */}
            <div className="bg-slate-950 px-4 py-2.5 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center space-x-2.5">
                <div className="w-7 h-7 rounded-lg bg-rose-600/30 border border-rose-500/40 flex items-center justify-center text-rose-400">
                  <Film className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-rose-400">
                      Endoscopy Video Recording
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      ({formatDuration(activeVideoModal.durationSeconds)} • {formatFileSize(activeVideoModal.sizeBytes)})
                    </span>
                  </div>
                  <input
                    type="text"
                    value={activeVideoModal.title}
                    onChange={(e) => {
                      const newTitle = e.target.value;
                      setActiveVideoModal(prev => prev ? { ...prev, title: newTitle } : null);
                      setRecordedVideos(prev => prev.map(v => v.id === activeVideoModal.id ? { ...v, title: newTitle } : v));
                    }}
                    className="bg-transparent border-b border-transparent hover:border-slate-700 focus:border-rose-500 text-xs font-bold text-white outline-none px-0.5 py-0.5 transition-colors w-48 sm:w-72"
                    title="Click to rename video clip"
                    placeholder="Enter diagnosis or clip title..."
                  />
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setActiveVideoModal(null)}
                  className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg transition-all cursor-pointer"
                  title="Close Video Player (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Main Video Player Container */}
            <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden min-h-[300px] max-h-[62vh] select-none p-2">
              <video
                src={activeVideoModal.url}
                controls
                autoPlay
                playsInline
                className="max-h-[58vh] max-w-full rounded-lg shadow-2xl object-contain bg-black"
              />

              {/* Patient Badge */}
              <div className="absolute top-3 left-3 z-20 flex items-center gap-2 pointer-events-none">
                <span className="px-2.5 py-1 rounded-full bg-slate-950/85 border border-slate-700 text-slate-200 text-[10px] font-mono shadow-md backdrop-blur-sm">
                  {patientName ? `${patientName} (${patientRegNo || 'No Reg'})` : (patientRegNo || 'Endoscopy Patient')}
                </span>
                <span className="px-2 py-1 rounded-full bg-slate-950/85 border border-slate-700 text-slate-400 text-[10px] font-mono backdrop-blur-sm">
                  {new Date(activeVideoModal.timestamp).toLocaleTimeString()}
                </span>
              </div>
            </div>

            {/* Quick Anatomical Tag Row */}
            <div className="bg-slate-950 px-4 py-2 border-t border-slate-800/80 flex items-center space-x-1.5 overflow-x-auto scrollbar-thin scrollbar-thumb-slate-700">
              <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 flex-shrink-0" title="Diagnosis / Anatomical Tag">
                <Layers className="w-3 h-3 text-rose-400" />
                <span>Finding Tag:</span>
              </span>
              {getQuickTags().map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    const newTitle = `${tag} Clip`;
                    setActiveVideoModal(prev => prev ? { ...prev, title: newTitle } : null);
                    setRecordedVideos(prev => prev.map(v => v.id === activeVideoModal.id ? { ...v, title: newTitle } : v));
                  }}
                  className={`flex-shrink-0 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                    activeVideoModal.title.includes(tag)
                      ? 'bg-rose-600 text-white border-rose-400 shadow-sm'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>

            {/* Actions Footer */}
            <div className="bg-slate-900 px-4 py-3 border-t border-slate-800 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center space-x-2">
                {/* Delete Video */}
                <button
                  type="button"
                  onClick={() => handleDeleteVideo(activeVideoModal.id)}
                  className="px-2.5 py-1.5 bg-rose-950/60 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                  title="Delete this recording"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Delete</span>
                </button>

                {/* Download Video to Device / PC */}
                <button
                  type="button"
                  onClick={() => triggerLocalFileDownload(activeVideoModal.url, activeVideoModal.filename)}
                  className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                  title="Download Video file to computer or phone"
                >
                  <FileDown className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Download Video</span>
                </button>
              </div>

              <div className="flex items-center space-x-2">
                {/* Send / Share via WhatsApp Button */}
                <button
                  type="button"
                  onClick={() => shareVideoToWhatsApp(activeVideoModal)}
                  className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all shadow-lg shadow-emerald-950/50 cursor-pointer active:scale-95"
                  title="Send video directly via WhatsApp to patient or doctor"
                >
                  <MessageCircle className="w-4 h-4 text-white fill-white" />
                  <span>Send via WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveVideoModal(null)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
