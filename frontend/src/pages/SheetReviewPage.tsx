import { useState, useRef, useEffect } from 'react';
import { FileImage, CheckCircle2, AlertTriangle, X, RefreshCw, LayoutTemplate, FolderUp, Trash2, Camera, Zap } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import Card from '../components/common/Card';
import Button from '../components/common/Button';
import PageHeader from '../components/layout/PageHeader';
import CameraCaptureModal from '../components/common/CameraCaptureModal';
import type { TemplateVariant, ImageSource, TemplateSchema } from '../types/grading';
import {
  TEMPLATE_VARIANT_LABEL, saveLastUsedTemplate, PINNED_TEMPLATES, PINNED_TEMPLATE_40_ID, VJU_PRESET_SCHEMA,
  VJU_SBD4_PREVIEW_IMAGE, VJU_SBD8_PREVIEW_IMAGE, pinnedPreviewImage, sheetTemplate,
} from '../types/grading';
import { examsApi, customFormsApi, examPapersApi } from '../services/apiClient';
import type { CustomFormMeta } from '../services/apiClient';
import type { ExamOut } from '../types/exam';
import { buildSchemaFromDetail } from '../utils/templateSchema';
import TemplatePreviewThumb, { type TemplateAreaLike } from '../components/common/TemplatePreviewThumb';

// Minimal shape of the File System Access API's directory handle — not in
// the project's DOM lib target, and we only need `values()`/`getFile()`.
interface FileSystemFileHandleLike {
  kind: 'file';
  getFile: () => Promise<File>;
}
interface FileSystemDirectoryHandleLike {
  kind: 'directory';
  values: () => AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
}

const SBD_TYPES: { label: string; variant: TemplateVariant }[] = [
  { label: 'SBD 4 số', variant: 'sbd4' },
  { label: 'SBD 8 số', variant: 'sbd8' },
];

// PINNED_TEMPLATES now lives in types/grading.ts (shared with AnswerKeyPage's
// own template picker so both pages offer the exact same quick options).

// 2026-07-30: "Nguồn ảnh" removed — teachers didn't know which option to
// pick ("người dùng không biết đâu mà lần"). Always auto-detect now.
const FIXED_IMAGE_SOURCE: ImageSource = 'auto';

const SUPPORTED_EXTS = ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.tif', '.tiff', '.bmp', '.pdf'];
function isSupportedFile(f: File): boolean {
  const name = f.name.toLowerCase();
  return SUPPORTED_EXTS.some(ext => name.endsWith(ext));
}

export default function SheetReviewPage() {
  const navigate = useNavigate();
  const location = useLocation();
  // opened from a kỳ thi's page (ExamHubPage) → that kỳ thi is pre-selected
  const presetExamId = (location.state as { examId?: number } | null)?.examId ?? null;

  // ── Exam state ───────────────────────────────────────────────────────────
  const [exams,          setExams]          = useState<ExamOut[]>([]);
  const [examsLoading,   setExamsLoading]   = useState(true);
  const [examsError,     setExamsError]     = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);

  // ── Template mode: 'vju' | 'custom' ─────────────────────────────────────
  const [templateMode,   setTemplateMode]   = useState<'vju' | 'custom'>('vju');
  const [selectedSbd,    setSelectedSbd]    = useState(1); // 0=sbd4, 1=sbd8
  /** Non-null when a PINNED_TEMPLATES button is picked (from within the "vju" tab).
   *  2026-08-05: mặc định lúc mới vào trang chọn sẵn "Mẫu 40 câu TN + Đúng/Sai"
   *  (PINNED_TEMPLATE_40_ID) thay vì VJU SBD 8 số — theo yêu cầu, vì đây là mẫu
   *  phiếu được dùng thực tế nhiều nhất hiện nay. sessionStorage preselect (điều
   *  hướng từ trang Template) vẫn ghi đè giá trị này như cũ, xem useEffect bên dưới. */
  const [selectedPinnedCustomId, setSelectedPinnedCustomId] = useState<number | null>(PINNED_TEMPLATE_40_ID);

  // ── Custom templates ─────────────────────────────────────────────────────
  const [customForms,        setCustomForms]        = useState<CustomFormMeta[]>([]);
  const [customFormsLoading, setCustomFormsLoading] = useState(false);
  const [selectedCustomId,   setSelectedCustomId]   = useState<number | null>(null);
  /** Full schema fetched from GET /custom-forms/{id} — drives dynamic columns downstream */
  const [customTemplateSchema, setCustomTemplateSchema] = useState<TemplateSchema | null>(null);
  const [schemaLoading,      setSchemaLoading]      = useState(false);
  // "chọn mục nào GV cần nhìn được template đó là như thế nào" — sơ đồ vùng
  // đọc của mẫu đang chọn, cùng nguồn fetch với customTemplateSchema ở trên.
  const [previewAreas, setPreviewAreas] = useState<TemplateAreaLike[] | null>(null);
  const [previewPageW, setPreviewPageW] = useState<number | null>(null);
  const [previewPageH, setPreviewPageH] = useState<number | null>(null);

  // ── Other ─────────────────────────────────────────────────────────────────
  const [files,          setFiles]          = useState<File[]>([]);
  const [dragging,       setDragging]       = useState(false);
  const [dupWarning,     setDupWarning]     = useState<string | null>(null);
  const [selectedIdx,    setSelectedIdx]    = useState<Set<number>>(new Set());
  const [cameraOpen,     setCameraOpen]     = useState(false);
  const fileRef   = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  // webkitdirectory/directory aren't in React's DOM typings, so set them
  // imperatively once the folder-picker input is mounted.
  useEffect(() => {
    const el = folderRef.current;
    if (el) { el.setAttribute('webkitdirectory', ''); el.setAttribute('directory', ''); }
  }, []);

  const templateVariant: TemplateVariant = SBD_TYPES[selectedSbd].variant;
  const imageSource: ImageSource = FIXED_IMAGE_SOURCE;

  // A pinned template (picked from the "vju" tab) grades through the same
  // custom-template path as the "custom" tab — these two "effective" values
  // are what schema-fetching and submission actually use everywhere below.
  const effectiveTemplateMode: 'vju' | 'custom' =
    templateMode === 'custom' || selectedPinnedCustomId !== null ? 'custom' : 'vju';
  const effectiveCustomId: number | null =
    templateMode === 'custom' ? selectedCustomId : selectedPinnedCustomId;

  // ── Load exams from API ──────────────────────────────────────────────────
  const loadExams = async () => {
    setExamsLoading(true);
    setExamsError(false);
    try {
      const list = await examsApi.list();
      setExams(list);
      if (list.length > 0 && selectedExamId === null) {
        setSelectedExamId(list.some(e => e.id === presetExamId) ? presetExamId : list[0].id);
      }
    } catch {
      setExamsError(true);
    } finally {
      setExamsLoading(false);
    }
  };

  // 2026-10-05: a kỳ thi whose bộ đề trộn were mixed for a given sheet (Mẫu 40
  // câu, Phiếu Bộ GD or the teacher's own) preselects that sheet; the teacher can still change it.
  useEffect(() => {
    if (selectedExamId == null) return;
    let live = true;
    examPapersApi.examAnswerKey(selectedExamId)
      .then(k => {
        if (!live || k.versions.length === 0) return;
        const t = sheetTemplate(k.sheets, k.sheetNames);
        if (t.pinned) {
          setTemplateMode('vju');
          setSelectedPinnedCustomId(t.id);
        } else {             // the teacher's own sheet: on the "custom" tab
          setTemplateMode('custom');
          setSelectedCustomId(t.id);
          setSelectedPinnedCustomId(null);
        }
      })
      .catch(() => { /* no bộ đề: keep the current choice */ });
    return () => { live = false; };
  }, [selectedExamId]);

  // ── Load custom templates from API ───────────────────────────────────────
  // preselectId: if non-null, select this id after load (from sessionStorage nav).
  const loadCustomForms = async (preselectId: number | null = null) => {
    setCustomFormsLoading(true);
    try {
      const data = await customFormsApi.list();
      setCustomForms(data.forms as CustomFormMeta[]);
      if (preselectId !== null) {
        const found = data.forms.some(f => f.id === preselectId);
        setSelectedCustomId(found ? preselectId : (data.forms[0]?.id ?? null));
      } else if (data.forms.length > 0) {
        setSelectedCustomId(prev => prev ?? data.forms[0].id);
      }
    } catch { /* auth errors handled globally by apiClient */ }
    finally { setCustomFormsLoading(false); }
  };

  useEffect(() => {
    void loadExams();
    // Read sessionStorage BEFORE calling loadCustomForms to avoid stale-closure overwrite
    let preselectId: number | null = null;
    try {
      const raw = sessionStorage.getItem('vju_selected_template');
      if (raw) {
        const id = JSON.parse(raw) as number;
        if (id) {
          preselectId = id;
          setTemplateMode('custom');
          sessionStorage.removeItem('vju_selected_template');
        }
      }
    } catch { /* ignore */ }
    void loadCustomForms(preselectId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fetch full template schema whenever selected custom template changes ──
  useEffect(() => {
    if (effectiveTemplateMode !== 'custom' || effectiveCustomId === null) {
      setCustomTemplateSchema(null);
      setPreviewAreas(null); setPreviewPageW(null); setPreviewPageH(null);
      // Remember "VJU preset" as the last-used template too, so AnswerKeyPage
      // (opened directly, not via this upload flow) doesn't keep re-showing a
      // stale custom template's schema after the user switches back to VJU.
      if (effectiveTemplateMode !== 'custom') saveLastUsedTemplate({ mode: 'vju', id: null, name: null });
      return;
    }
    // 2026-07-28: this used to check sessionStorage first and reuse a cached
    // schema whenever the id matched, to save a request. That caused a
    // second, subtler staleness bug on top of the cross-template leak: once
    // *any* schema for this exact template id got cached, later backend
    // fixes to how the schema is built (e.g. adding blockLabel so answer
    // sections show the user's own block names instead of "Câu 1") never
    // took effect — the id still matched, so the stale cached shape kept
    // getting reused indefinitely, surviving even a backend restart. This
    // page is the authoritative place that runs right before grading starts,
    // so it always re-fetches fresh from the server instead of trusting any
    // cache; the sessionStorage write below exists only as a fallback for
    // AnswerKeyPage in case navigation state is unavailable.
    // Only the latest choice counts: the page starts on Mẫu 40 and may switch to
    // the teacher's own sheet while Mẫu 40 is still loading.
    let live = true;
    setSchemaLoading(true);
    setCustomTemplateSchema(null);
    customFormsApi.get(effectiveCustomId)
      .then(detail => {
        if (!live) return;
        const schema = buildSchemaFromDetail(detail);
        setCustomTemplateSchema(schema);
        setPreviewAreas((detail.areas as TemplateAreaLike[]) ?? null);
        setPreviewPageW(detail.page_width  ?? null);
        setPreviewPageH(detail.page_height ?? null);
        // Cache for AnswerKeyPage fallback — scoped to this template's id.
        try { sessionStorage.setItem('vju_template_schema', JSON.stringify({ id: effectiveCustomId, schema })); } catch { /* ignore */ }
        // Durable (localStorage) record of "last template used" — lets
        // AnswerKeyPage restore the right schema when opened directly from
        // the sidebar instead of always defaulting to VJU preset.
        saveLastUsedTemplate({ mode: 'custom', id: effectiveCustomId, name: detail.name ?? null });
      })
      .catch(() => { if (!live) return; setCustomTemplateSchema(null); setPreviewAreas(null); setPreviewPageW(null); setPreviewPageH(null); })
      .finally(() => { if (live) setSchemaLoading(false); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCustomId, effectiveTemplateMode]);

  // 2026-07-30: "khi t up trùng phiếu thì nó sẽ loại đi phiếu trùng và
  // warning" — dedupe by name+size (good-enough proxy for "same file",
  // cheap — no need to hash contents) against what's already in the list,
  // and against duplicates within the same drop/selection itself.
  const handleFiles = (newFiles: FileList | File[] | null, filterSupported = false) => {
    if (!newFiles) return;
    const all = Array.from(newFiles);
    const incoming = filterSupported ? all.filter(isSupportedFile) : all;
    const seen = new Set(files.map(f => `${f.name}::${f.size}`));
    const toAdd: File[] = [];
    let dupCount = 0;
    for (const f of incoming) {
      const key = `${f.name}::${f.size}`;
      if (seen.has(key)) { dupCount++; continue; }
      seen.add(key);
      toAdd.push(f);
    }
    if (toAdd.length > 0) setFiles(prev => [...prev, ...toAdd]);
    if (dupCount > 0) {
      setDupWarning(`Đã bỏ qua ${dupCount} file trùng (đã có trong danh sách).`);
    } else if (filterSupported && incoming.length !== all.length) {
      setDupWarning(`Đã bỏ qua ${all.length - incoming.length} file không đúng định dạng hỗ trợ.`);
    } else {
      setDupWarning(null);
    }
  };

  // 2026-07-30: "cái mà 'hoặc chọn cả thư mục' ấy, t có thấy chọn đc cả thư
  // mục đâu" — the plain <input webkitdirectory> native picker on macOS
  // Chrome looks *identical* to a normal "Open File" dialog (same sidebar,
  // same icon grid, "Open" button) — teachers didn't realize single-clicking
  // a folder to highlight it then pressing "Open" is how you pick it there,
  // and gave up. Chrome/Edge expose a purpose-built File System Access API
  // (`showDirectoryPicker`) whose dialog is unambiguous ("Select" a folder,
  // nothing else clickable) — use that when available, and only fall back to
  // the old webkitdirectory input for browsers that don't support it
  // (Safari/Firefox).
  const pickFolder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandleLike> }).showDirectoryPicker;
    if (!picker) { folderRef.current?.click(); return; }
    try {
      const dirHandle = await picker();
      const collected: File[] = [];
      const walk = async (handle: FileSystemDirectoryHandleLike) => {
        for await (const entry of handle.values()) {
          if (entry.kind === 'file') {
            collected.push(await entry.getFile());
          } else if (entry.kind === 'directory') {
            await walk(entry);
          }
        }
      };
      await walk(dirHandle);
      handleFiles(collected, true);
    } catch {
      // user cancelled the picker — nothing to do
    }
  };

  const removeFile = (idx: number) => {
    setFiles(prev => prev.filter((_, i) => i !== idx));
    setSelectedIdx(prev => { const next = new Set(prev); next.delete(idx); return next; });
  };

  const toggleSelected = (idx: number) => {
    setSelectedIdx(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelectedIdx(prev => (prev.size === files.length ? new Set() : new Set(files.map((_, i) => i))));
  };
  const removeSelected = () => {
    setFiles(prev => prev.filter((_, i) => !selectedIdx.has(i)));
    setSelectedIdx(new Set());
  };

  // Note: `customForms` (used for the "Custom template" tab dropdown) can be
  // scoped/filtered in ways that don't include a pinned template's id (e.g.
  // if the list endpoint filters by ownership differently than the by-id
  // fetch used above for the schema). So for the *id* we always trust
  // `effectiveCustomId` directly — it's either the user's own dropdown pick
  // (which by construction is in the list) or a hardcoded PINNED_TEMPLATES
  // id. `selectedCustomForm` below is only used for a nicer display name.
  const selectedCustomForm = customForms.find(f => f.id === effectiveCustomId) ?? null;
  const pinnedTemplateLabel = PINNED_TEMPLATES.find(pt => pt.id === effectiveCustomId)?.label ?? null;
  const effectiveCustomName = selectedCustomForm?.name ?? pinnedTemplateLabel;

  /** Navigate to AnswerKeyPage carrying File objects + selected exam + template in location.state. */
  const handleGoToAnswerKey = () => {
    if (files.length === 0) return;
    const exam = exams.find(e => e.id === selectedExamId) ?? null;
    navigate('/app/answer-key', {
      state: {
        mode: 'before-grading',
        files,
        templateVariant,
        imageSource,
        examId:   exam?.id   ?? null,
        examName: exam?.name ?? null,
        // custom template fields
        templateMode: effectiveTemplateMode,
        customTemplateId:   effectiveTemplateMode === 'custom' ? effectiveCustomId    : null,
        customTemplateName: effectiveTemplateMode === 'custom' ? effectiveCustomName  : null,
        templateSchema:     effectiveTemplateMode === 'custom' ? customTemplateSchema : null,
      },
    });
  };

  const currentExam = exams.find(e => e.id === selectedExamId) ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
      <PageHeader
        title="Upload & Chấm phiếu"
        subtitle="Chọn kỳ thi, upload ảnh phiếu rồi sang nhập đáp án để chấm"
        actions={
          <Button variant="outline" icon={<Zap size={15} />} onClick={() => navigate('/app/quick-grade')}>
            Chấm nhanh liên tục
          </Button>
        }
      />

      <div style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* Select exam */}
        <Card>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#C8102E', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
            Kỳ thi cần chấm
            {examsLoading && <span style={{ fontSize: 11, color: '#6B7280', fontWeight: 400 }}>Đang tải…</span>}
          </div>

          {examsError && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#991B1B', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={13} />
              Không tải được danh sách kỳ thi.
              <button onClick={loadExams} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#C8102E', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 3 }}>
                <RefreshCw size={12} /> Thử lại
              </button>
            </div>
          )}

          {!examsLoading && !examsError && exams.length === 0 && (
            <div style={{ background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#92400E', marginBottom: 10 }}>
              Chưa có kỳ thi nào.{' '}
              <button onClick={() => navigate('/app/exams')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#C8102E', fontFamily: 'inherit', fontSize: 12, fontWeight: 700, padding: 0 }}>
                Tạo kỳ thi →
              </button>
            </div>
          )}

          {exams.length > 0 && (
            <select
              value={selectedExamId ?? ''}
              onChange={e => setSelectedExamId(Number(e.target.value))}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 10, border: '1.5px solid #E5E7EB', fontSize: 14, fontFamily: 'inherit', outline: 'none', background: '#fff' }}
            >
              {exams.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.subject ? ` · ${e.subject}` : ''}
                </option>
              ))}
            </select>
          )}

          <div style={{ marginTop: 10, fontSize: 13, color: '#6B7280', display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              onClick={() => navigate('/app/exams')}
              style={{ flexShrink: 0, whiteSpace: 'nowrap', border: '1.5px solid #C8102E', borderRadius: 9999, padding: '5px 14px', color: '#C8102E', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600 }}>
              Tạo / sửa kỳ thi
            </button>
            {currentExam && (
              <span style={{ minWidth: 0, lineHeight: 1.4 }}>Đang chọn: <strong>{currentExam.name}</strong></span>
            )}
          </div>
        </Card>

        {/* Template mode selector */}
        <Card>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#C8102E', marginBottom: 12 }}>Chọn mẫu phiếu</div>

          {/* 2026-07-30: two-column layout — picker on the left, bigger live
             preview on the right, so the reference photo is actually legible
             instead of a 130px-tall thumbnail buried under the picker. */}
          <div style={{ display: 'flex', gap: 28, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            {/* Left: mode tabs + picker */}
            <div style={{ flex: '1 1 360px', minWidth: 300 }}>
              {/* Mode tabs */}
              <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                {([
                  { value: 'vju',    label: 'Mẫu phiếu VJU' },
                  { value: 'custom', label: 'Custom template' },
                ] as const).map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => setTemplateMode(opt.value)}
                    style={{
                      padding: '7px 16px', borderRadius: 9999, fontSize: 13, fontWeight: 600,
                      border: `1.5px solid ${templateMode === opt.value ? '#C8102E' : '#E5E7EB'}`,
                      background: templateMode === opt.value ? '#FEF2F2' : '#fff',
                      color: templateMode === opt.value ? '#C8102E' : '#374151',
                      cursor: 'pointer', fontFamily: 'inherit',
                      display: 'flex', alignItems: 'center', gap: 5,
                    }}
                  >
                    {opt.value === 'custom' && <LayoutTemplate size={13} />}
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* VJU mode — SBD selector */}
              {templateMode === 'vju' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13, color: '#6B7280', fontWeight: 600 }}>Loại SBD:</span>
                    {SBD_TYPES.map((s, i) => (
                      <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, fontWeight: selectedPinnedCustomId === null && i === selectedSbd ? 700 : 400, color: selectedPinnedCustomId === null && i === selectedSbd ? '#C8102E' : '#374151' }}>
                        <input
                          type="radio" name="sbd"
                          checked={selectedPinnedCustomId === null && i === selectedSbd}
                          onChange={() => { setSelectedSbd(i); setSelectedPinnedCustomId(null); }}
                          style={{ accentColor: '#C8102E' }}
                        />
                        {s.label}
                      </label>
                    ))}
                    {PINNED_TEMPLATES.map(pt => (
                      <label key={pt.id} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, fontWeight: selectedPinnedCustomId === pt.id ? 700 : 400, color: selectedPinnedCustomId === pt.id ? '#C8102E' : '#374151' }}>
                        <input
                          type="radio" name="sbd"
                          checked={selectedPinnedCustomId === pt.id}
                          onChange={() => setSelectedPinnedCustomId(pt.id)}
                          style={{ accentColor: '#C8102E' }}
                        />
                        {pt.label}
                      </label>
                    ))}
                  </div>
                  <div style={{ fontSize: 12, color: '#6B7280', background: '#F9FAFB', borderRadius: 8, padding: '5px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
                    <CheckCircle2 size={13} color="#10B981" />
                    <strong style={{ color: '#1E1E1E' }}>
                      {selectedPinnedCustomId === null ? TEMPLATE_VARIANT_LABEL[templateVariant] : (effectiveCustomName ?? '…')}
                    </strong>
                  </div>
                </div>
              )}

              {/* Custom template mode */}
              {templateMode === 'custom' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {customFormsLoading ? (
                    <div style={{ fontSize: 13, color: '#9CA3AF' }}>Đang tải custom template…</div>
                  ) : customForms.length === 0 ? (
                    <div style={{ background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#92400E' }}>
                      Chưa có custom template nào.{' '}
                      <button
                        onClick={() => navigate('/app/templates')}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#C8102E', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, padding: 0 }}
                      >
                        Vào Mẫu phiếu để tạo →
                      </button>
                    </div>
                  ) : (
                    <>
                      <select
                        value={selectedCustomId ?? ''}
                        onChange={e => setSelectedCustomId(Number(e.target.value))}
                        style={{ width: '100%', padding: '10px 14px', borderRadius: 10, border: '1.5px solid #E5E7EB', fontSize: 14, fontFamily: 'inherit', outline: 'none', background: '#fff' }}
                      >
                        {customForms.map(f => (
                          <option key={f.id} value={f.id}>
                            {f.name}{f.area_count > 0 ? ` — ${f.area_count} vùng OMR` : ''}
                          </option>
                        ))}
                      </select>
                      {selectedCustomForm && (
                        <div style={{ fontSize: 12, color: '#6B7280', background: '#F9FAFB', borderRadius: 8, padding: '5px 12px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <CheckCircle2 size={13} color="#10B981" />
                          Template: <strong style={{ color: '#1E1E1E' }}>{selectedCustomForm.name}</strong>
                          {selectedCustomForm.page_width && selectedCustomForm.page_height && (
                            <span style={{ color: '#9CA3AF' }}>· {selectedCustomForm.page_width}×{selectedCustomForm.page_height}</span>
                          )}
                          {schemaLoading && <span style={{ color: '#9CA3AF' }}>· Đang tải schema…</span>}
                          {!schemaLoading && customTemplateSchema && (
                            <span style={{ color: '#10B981' }}>
                              · {customTemplateSchema.infoFields.length} trường thông tin,{' '}
                              {customTemplateSchema.answerSections.reduce((n, s) => n + s.labels.length, 0)} câu trắc nghiệm
                            </span>
                          )}
                          {!schemaLoading && !customTemplateSchema && (
                            <span style={{ color: '#EF4444' }}>· Không tải được schema</span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      onClick={() => navigate('/app/templates')}
                      style={{ border: '1.5px solid #E5E7EB', borderRadius: 9999, padding: '4px 12px', fontSize: 11, fontWeight: 600, color: '#374151', background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}
                    >
                      Quản lý template →
                    </button>
                    <button
                      onClick={() => loadCustomForms()}
                      style={{ border: '1.5px solid #E5E7EB', borderRadius: 9999, padding: '4px 12px', fontSize: 11, fontWeight: 600, color: '#374151', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}
                    >
                      <RefreshCw size={11} /> Làm mới
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right: live preview — "chọn mục nào GV cần nhìn được template
               đó là như thế nào", now sized so a real reference photo is
               actually readable instead of a postage-stamp thumbnail. */}
            <div style={{ flex: '1 1 320px', minWidth: 260, maxWidth: 460 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#374151', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Xem trước mẫu đang chọn</div>
              <TemplatePreviewThumb
                loading={effectiveTemplateMode === 'custom' && schemaLoading}
                areas={effectiveTemplateMode === 'custom' ? previewAreas : null}
                pageWidth={previewPageW}
                pageHeight={previewPageH}
                schema={effectiveTemplateMode === 'custom' ? customTemplateSchema : VJU_PRESET_SCHEMA}
                imageUrl={
                  // "Mẫu 40" is a *pinned* preset but is implemented under the
                  // hood as a custom template (it has real `areas` geometry —
                  // that's why the schematic can be drawn at all), so
                  // selecting it flips effectiveTemplateMode to 'custom'. Must
                  // check its id BEFORE the generic custom-mode branch below,
                  // otherwise that branch always wins and this real photo
                  // never shows (dead code — was unreachable).
                  templateMode !== 'custom' && pinnedPreviewImage(selectedPinnedCustomId) ? pinnedPreviewImage(selectedPinnedCustomId)
                  : effectiveTemplateMode === 'custom' ? null
                  : templateVariant === 'sbd4' ? VJU_SBD4_PREVIEW_IMAGE
                  : VJU_SBD8_PREVIEW_IMAGE
                }
                height={460}
              />
            </div>
          </div>
        </Card>

        {/* Drop zone */}
        <div
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
          onClick={() => fileRef.current?.click()}
          style={{
            border: `2px dashed ${dragging ? '#C8102E' : '#FECACA'}`,
            borderRadius: 14, padding: '40px 24px', textAlign: 'center', cursor: 'pointer',
            background: dragging ? '#FFF5F5' : '#FFF9F9',
            transition: 'border-color 140ms, background 140ms',
          }}
        >
          <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.heic,.heif,.webp,.tif,.tiff,.bmp,.pdf" multiple style={{ display: 'none' }} onChange={e => handleFiles(e.target.files)} />
          {/* webkitdirectory isn't in React's DOM typings — set it via useEffect below */}
          <input
            ref={folderRef}
            type="file" multiple style={{ display: 'none' }}
            onChange={e => { handleFiles(e.target.files, true); e.target.value = ''; }}
          />
          <FileImage size={36} color={dragging ? '#C8102E' : '#FCA5A5'} style={{ margin: '0 auto 10px' }} />
          <p style={{ margin: '0 0 6px', fontWeight: 600, fontSize: 15, color: '#374151' }}>Kéo thả ảnh/PDF phiếu thi vào đây</p>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#9CA3AF' }}>Hỗ trợ JPG, PNG, HEIC/HEIF, WEBP, TIFF, BMP, PDF</p>
          <div style={{ display: 'inline-flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={e => { e.stopPropagation(); setCameraOpen(true); }}
              style={{ border: '1.5px solid #C8102E', borderRadius: 9999, padding: '6px 16px', fontSize: 12.5, fontWeight: 700, color: '#fff', background: '#C8102E', cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Camera size={13} /> Chụp ảnh bằng camera
            </button>
            <button
              type="button"
              onClick={e => { e.stopPropagation(); void pickFolder(); }}
              style={{ border: '1.5px solid #FECACA', borderRadius: 9999, padding: '6px 16px', fontSize: 12.5, fontWeight: 700, color: '#C8102E', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <FolderUp size={13} /> Hoặc chọn cả thư mục
            </button>
          </div>
        </div>

        {cameraOpen && (
          <CameraCaptureModal
            onCapture={file => handleFiles([file])}
            onClose={() => setCameraOpen(false)}
          />
        )}

        {dupWarning && (
          <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: '8px 14px', fontSize: 12.5, color: '#92400E', display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={13} style={{ flexShrink: 0 }} />
            {dupWarning}
            <button onClick={() => setDupWarning(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#92400E', display: 'flex', padding: 2 }}>
              <X size={13} />
            </button>
          </div>
        )}

        {/* File list */}
        {files.length > 0 && (
          <Card style={{ padding: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={files.length > 0 && selectedIdx.size === files.length}
                  ref={el => { if (el) el.indeterminate = selectedIdx.size > 0 && selectedIdx.size < files.length; }}
                  onChange={toggleSelectAll}
                  style={{ accentColor: '#C8102E', width: 14, height: 14 }}
                />
                {files.length} file đã chọn
              </label>
              {selectedIdx.size > 0 && (
                <button
                  onClick={removeSelected}
                  style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#C8102E', fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, padding: 4 }}
                >
                  <Trash2 size={13} /> Xóa {selectedIdx.size} file đã chọn
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {files.map((f, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, padding: '6px 8px', borderRadius: 8, background: selectedIdx.has(i) ? '#FFF5F5' : '#F9FAFB' }}>
                  <input
                    type="checkbox"
                    checked={selectedIdx.has(i)}
                    onChange={() => toggleSelected(i)}
                    style={{ accentColor: '#C8102E', width: 14, height: 14, flexShrink: 0, cursor: 'pointer' }}
                  />
                  <span style={{ flex: 1, color: '#374151', fontWeight: 500 }}>{f.name}</span>
                  <span style={{ color: '#9CA3AF', fontSize: 11 }}>{(f.size / 1024).toFixed(0)} KB</span>
                  <button onClick={e => { e.stopPropagation(); removeFile(i); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9CA3AF', padding: 2, display: 'flex', flexShrink: 0 }}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* CTA */}
        {files.length > 0 && (
          <div style={{ background: '#FFF9F9', border: '1px solid #FECACA', borderRadius: 12, padding: '16px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: '#1E1E1E', marginBottom: 4 }}>
                {files.length} phiếu sẵn sàng — bước tiếp theo: nhập đáp án
              </div>
              <div style={{ fontSize: 12, color: '#6B7280' }}>
                Template: <strong>{effectiveTemplateMode === 'custom' ? (effectiveCustomName ?? '…') : TEMPLATE_VARIANT_LABEL[templateVariant]}</strong>
                {currentExam ? <> · Kỳ thi: <strong>{currentExam.name}</strong></> : <span style={{ color: '#EF4444' }}> · Chưa chọn kỳ thi!</span>}
                {' '}· Bạn sẽ được chuyển sang trang Answer Key để xác nhận đáp án trước khi chấm.
              </div>
            </div>
            <Button
              size="lg"
              onClick={handleGoToAnswerKey}
              style={!selectedExamId ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
            >
              Chấm phiếu →
            </Button>
          </div>
        )}

        {files.length === 0 && (
          <div style={{ fontSize: 13, color: '#9CA3AF', textAlign: 'center', padding: '8px 0' }}>
            Chọn ít nhất 1 file để tiếp tục.
          </div>
        )}

      </div>
    </div>
  );
}
